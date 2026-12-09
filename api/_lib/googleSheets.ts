import { BlobNotFoundError, get, put } from '@vercel/blob';

const GOOGLE_AUTH_BLOB_PATH = 'timetrack/google-auth-v1.json';
const FALLBACK_CONFIG_BLOB_PATH = 'intuition/schoolwork-automation-v1.json';

const HEADER_WORDS = new Set([
  'category',
  'categories',
  'name',
  'task category',
  'task categories',
]);

export interface StoredGoogleAuth {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  connectedEmail?: string;
  updatedAtMs: number;
}

export interface ResolvedGoogleAuth {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  connectedEmail: string | null;
}

async function readPrivateJson<T>(pathname: string): Promise<T | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return null;
  }

  try {
    const res = await get(pathname, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return null;
    }
    const parsed = (await new Response(res.stream).json()) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return null;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/not\s*found|404|ENOENT/i.test(msg)) {
      return null;
    }
    throw err;
  }
}

export function extractSpreadsheetId(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    return trimmed;
  }

  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

export function extractGidFromUrl(rawInput: string): string | null {
  try {
    const u = new URL(rawInput.trim());
    const q = u.searchParams.get('gid');
    if (q) return q;
    if (u.hash) {
      const m = u.hash.match(/gid=(\d+)/);
      if (m) return m[1];
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function loadGoogleAuthState(): Promise<ResolvedGoogleAuth> {
  let clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  let clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  let refreshToken = '';
  let connectedEmail: string | null = null;

  const authBlob = await readPrivateJson<StoredGoogleAuth>(GOOGLE_AUTH_BLOB_PATH);
  if (authBlob?.clientId?.trim()) {
    clientId = authBlob.clientId.trim();
  }
  if (authBlob?.clientSecret?.trim()) {
    clientSecret = authBlob.clientSecret.trim();
  }
  if (authBlob?.refreshToken) {
    refreshToken = authBlob.refreshToken.trim();
  }
  if (authBlob?.connectedEmail) {
    connectedEmail = authBlob.connectedEmail.trim() || null;
  }

  // Read-only fallback check if OAuth client creds aren't in env vars
  if (!clientId || !clientSecret) {
    const legacy = await readPrivateJson<{
      googleClientId?: string;
      googleClientSecret?: string;
    }>(FALLBACK_CONFIG_BLOB_PATH);
    if (!clientId && legacy?.googleClientId) {
      clientId = legacy.googleClientId.trim();
    }
    if (!clientSecret && legacy?.googleClientSecret) {
      clientSecret = legacy.googleClientSecret.trim();
    }
  }

  return {
    clientId,
    clientSecret,
    refreshToken,
    connectedEmail,
  };
}

export async function saveGoogleAuthState(patch: {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  connectedEmail?: string | null;
}): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('BLOB_READ_WRITE_TOKEN is not configured on this deployment.');
  }

  const existing = (await readPrivateJson<StoredGoogleAuth>(GOOGLE_AUTH_BLOB_PATH)) ?? {
    updatedAtMs: 0,
  };

  const next: StoredGoogleAuth = {
    clientId: patch.clientId?.trim() || existing.clientId,
    clientSecret: patch.clientSecret?.trim() || existing.clientSecret,
    refreshToken: patch.refreshToken?.trim() || existing.refreshToken,
    connectedEmail:
      patch.connectedEmail !== undefined
        ? patch.connectedEmail || undefined
        : existing.connectedEmail,
    updatedAtMs: Date.now(),
  };

  await put(GOOGLE_AUTH_BLOB_PATH, JSON.stringify(next), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

export async function getGoogleAccessToken(auth?: ResolvedGoogleAuth): Promise<string> {
  const resolved = auth ?? (await loadGoogleAuthState());
  if (!resolved.clientId || !resolved.clientSecret) {
    throw new Error('Google OAuth client credentials are not configured on Vercel.');
  }
  if (!resolved.refreshToken) {
    throw new Error('Google Sheets is not connected yet.');
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: resolved.clientId,
      client_secret: resolved.clientSecret,
      refresh_token: resolved.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    error_description?: string;
    error?: string;
  };

  if (!resp.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        `Google OAuth token refresh failed (HTTP ${resp.status})`
    );
  }

  return data.access_token;
}

export function cleanCategoryValues(rawValues: string[]): string[] {
  const categories: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawValues) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;

    if (categories.length === 0 && HEADER_WORDS.has(trimmed.toLowerCase())) {
      continue;
    }

    const dedupKey = trimmed.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    categories.push(trimmed);
  }

  return categories;
}

function escapeA1SheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function resolveCategoryRange(params: {
  spreadsheetId: string;
  accessToken: string;
  gid?: string | null;
}): Promise<string> {
  const { spreadsheetId, accessToken, gid } = params;
  if (!gid || gid === '0') {
    return 'A:A';
  }
  const metaResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets.properties(sheetId,title)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (metaResp.ok) {
    const meta = (await metaResp.json()) as {
      sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    };
    const matched = (meta.sheets || []).find(
      (s) => String(s.properties?.sheetId ?? '') === String(gid)
    );
    if (matched?.properties?.title) {
      return `${escapeA1SheetTitle(matched.properties.title)}!A:A`;
    }
  }
  return 'A:A';
}

export async function fetchCategoriesViaSheetsApi(params: {
  spreadsheetId: string;
  accessToken: string;
  gid?: string | null;
}): Promise<string[]> {
  const { spreadsheetId, accessToken, gid } = params;
  const range = await resolveCategoryRange({ spreadsheetId, accessToken, gid });

  const valuesResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!valuesResp.ok) {
    const text = await valuesResp.text();
    throw new Error(`Google Sheets API ${valuesResp.status}: ${text.slice(0, 220)}`);
  }

  const data = (await valuesResp.json()) as { values?: unknown[][] };
  const rawColumnA = (data.values || []).map((row) =>
    Array.isArray(row) && row.length > 0 ? String(row[0] ?? '') : ''
  );

  return cleanCategoryValues(rawColumnA);
}

export async function appendCategoryViaSheetsApi(params: {
  spreadsheetId: string;
  accessToken: string;
  category: string;
  gid?: string | null;
}): Promise<{ categories: string[]; alreadyExists: boolean }> {
  const { spreadsheetId, accessToken, gid } = params;
  const trimmed = params.category.trim();
  if (!trimmed) {
    throw new Error('Category name cannot be empty.');
  }

  const range = await resolveCategoryRange({ spreadsheetId, accessToken, gid });
  const existing = await fetchCategoriesViaSheetsApi({ spreadsheetId, accessToken, gid });
  const existingMatch = existing.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  if (existingMatch) {
    return { categories: existing, alreadyExists: true };
  }

  const appendResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [[trimmed]],
      }),
    }
  );

  if (!appendResp.ok) {
    const text = await appendResp.text();
    throw new Error(`Google Sheets append failed (${appendResp.status}): ${text.slice(0, 220)}`);
  }

  return {
    categories: [...existing, trimmed],
    alreadyExists: false,
  };
}

export async function renameCategoryViaSheetsApi(params: {
  spreadsheetId: string;
  accessToken: string;
  oldCategory: string;
  newCategory: string;
  gid?: string | null;
}): Promise<{ categories: string[] }> {
  const { spreadsheetId, accessToken, gid } = params;
  const oldTrim = params.oldCategory.trim();
  const newTrim = params.newCategory.trim();
  if (!oldTrim || !newTrim) {
    throw new Error('Category names cannot be empty.');
  }

  const range = await resolveCategoryRange({ spreadsheetId, accessToken, gid });
  const getResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!getResp.ok) {
    throw new Error(`Google Sheets read failed (${getResp.status})`);
  }
  const getJson = (await getResp.json()) as { values?: string[][] };
  const rows = Array.isArray(getJson.values) ? getJson.values : [];
  const oldLower = oldTrim.toLowerCase();
  const newLower = newTrim.toLowerCase();

  let replaced = false;
  let alreadyHasNew = false;
  const nextRows = rows.map((row) => {
    const val = (row[0] || '').trim();
    if (val.toLowerCase() === newLower) alreadyHasNew = true;
    if (val.toLowerCase() === oldLower) {
      replaced = true;
      return [newTrim, ...row.slice(1)];
    }
    return row;
  });

  if (!replaced && !alreadyHasNew) {
    nextRows.push([newTrim]);
  }

  const putResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: nextRows,
      }),
    }
  );
  if (!putResp.ok) {
    const text = await putResp.text();
    throw new Error(`Google Sheets rename failed (${putResp.status}): ${text.slice(0, 220)}`);
  }

  const columnA = nextRows.map((r) => (r[0] || '').trim());
  return { categories: cleanCategoryValues(columnA) };
}

export const ADCG_SCHEDULE_SHEET_ID = '1QFkBP3981qxSyRvYXMIzGhlwx1cu0sZlPD4xYtzcwOg';
const ADCG_WORKED_TAB = 'Worked Hours';
const ADCG_WORKED_SHEET_ID = 1399936394;

interface AdcgWeekSlot {
  startDateIso: string; // Monday of that week
  timeRow: number;
  hoursRow: number;
}

const ADCG_SPRINT_WEEKS: AdcgWeekSlot[] = [
  { startDateIso: '2026-12-07', timeRow: 10, hoursRow: 11 },
  { startDateIso: '2026-12-14', timeRow: 14, hoursRow: 15 },
  { startDateIso: '2026-12-21', timeRow: 18, hoursRow: 19 },
  { startDateIso: '2026-12-28', timeRow: 22, hoursRow: 23 },
  { startDateIso: '2027-01-04', timeRow: 26, hoursRow: 27 },
];

const ADCG_DAY_COLS = ['B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export function resolveAdcgWorkedCells(dateIso: string): {
  col: string;
  colIndex: number;
  timeRowIndex: number;
  timeCell: string;
  hoursCell: string;
  emptyLabel: string;
} | null {
  const m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const targetUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  for (const wk of ADCG_SPRINT_WEEKS) {
    const [wy, wm, wd] = wk.startDateIso.split('-').map(Number);
    const weekStartUtc = Date.UTC(wy, wm - 1, wd);
    const diffDays = Math.round((targetUtc - weekStartUtc) / 86_400_000);
    if (diffDays >= 0 && diffDays <= 6) {
      const col = ADCG_DAY_COLS[diffDays];
      const emptyLabel =
        dateIso === '2026-12-25'
          ? 'Holiday OFF'
          : diffDays === 6 && dateIso !== '2027-01-10'
          ? 'Scheduled OFF'
          : '—';
      return {
        col,
        colIndex: diffDays + 1, // B=1 .. H=7
        timeRowIndex: wk.timeRow - 1, // 0-based row index
        timeCell: `'${ADCG_WORKED_TAB}'!${col}${wk.timeRow}`,
        hoursCell: `'${ADCG_WORKED_TAB}'!${col}${wk.hoursRow}`,
        emptyLabel,
      };
    }
  }
  return null;
}

function parseDurationHoursFallback(durationStr?: string): number {
  if (!durationStr) return 0;
  let hours = 0;
  const hMatch = durationStr.match(/(\d+(?:\.\d+)?)\s*h/i);
  const mMatch = durationStr.match(/(\d+(?:\.\d+)?)\s*m/i);
  if (hMatch) hours += Number(hMatch[1]) || 0;
  if (mMatch) hours += (Number(mMatch[1]) || 0) / 60;
  return hours;
}

export async function syncAdcgWorkedHoursToSheet(params: {
  accessToken: string;
  dateIso: string;
  entries: Array<{
    startTime: string;
    endTime: string;
    duration?: string;
    durationMs?: number;
    category: string;
    task?: string;
    notes?: string;
  }>;
}): Promise<{ synced: boolean; hours: number; cell?: string }> {
  const target = resolveAdcgWorkedCells(params.dateIso);
  if (!target) {
    return { synced: false, hours: 0 };
  }

  // Only count completed ADCG / Alan Day entries (exclude live "In progress" row)
  const adcgEntries = params.entries.filter((e) => {
    const cat = e.category.trim().toLowerCase();
    const isAdcg = cat === 'adcg' || cat === 'alan day' || cat.startsWith('alan day ');
    return isAdcg && e.endTime.trim().toLowerCase() !== 'live';
  });

  let totalHours = 0;
  const ranges: string[] = [];
  const noteBlocks: string[] = [];

  for (const e of adcgEntries) {
    if (typeof e.durationMs === 'number' && Number.isFinite(e.durationMs) && e.durationMs > 0) {
      totalHours += e.durationMs / 3_600_000;
    } else {
      totalHours += parseDurationHoursFallback(e.duration);
    }
    const s = e.startTime.trim();
    const end = e.endTime.trim();
    const rangeLabel = s && end ? `${s} – ${end}` : '';
    if (rangeLabel) {
      ranges.push(rangeLabel);
    }

    const durLabel = (e.duration || '').trim();
    const task = (e.task || '').trim();
    const notes = (e.notes || '').trim();
    const lines: string[] = [];
    if (rangeLabel) {
      lines.push(durLabel ? `${rangeLabel} (${durLabel})` : rangeLabel);
    }
    if (task) lines.push(`Task: ${task}`);
    if (notes) lines.push(notes);
    if (lines.length > 0) {
      noteBlocks.push(lines.join('\n'));
    }
  }

  const roundedHours = Math.round(totalHours * 100) / 100;
  const timeText = ranges.length > 0 ? ranges.join('\n') : target.emptyLabel;
  const cellNote = noteBlocks.join('\n\n');

  const resp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      ADCG_SCHEDULE_SHEET_ID
    )}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: target.timeCell, values: [[timeText]] },
          { range: target.hoursCell, values: [[roundedHours]] },
        ],
      }),
    }
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`ADCG Worked Hours sync failed (${resp.status}): ${errText.slice(0, 200)}`);
  }

  // Attach (or clear) the Google Sheets cell note on that day's time cell
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      ADCG_SCHEDULE_SHEET_ID
    )}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            updateCells: {
              range: {
                sheetId: ADCG_WORKED_SHEET_ID,
                startRowIndex: target.timeRowIndex,
                endRowIndex: target.timeRowIndex + 1,
                startColumnIndex: target.colIndex,
                endColumnIndex: target.colIndex + 1,
              },
              rows: [{ values: [{ note: cellNote }] }],
              fields: 'note',
            },
          },
        ],
      }),
    }
  );

  return { synced: true, hours: roundedHours, cell: target.hoursCell };
}

export interface SheetGoalRow {
  text: string;
  done: boolean;
  repeat: string;
}

export function buildDaySheetMatrix(
  entryRows: string[][],
  goalRows: SheetGoalRow[] = [],
): string[][] {
  const header = [
    'Start Time',
    'End Time',
    'Duration',
    'Category',
    'Subcategory',
    'Notes',
    '',
    'Day Goal',
    'Done',
    'Repeat',
  ];

  const maxLen = Math.max(entryRows.length, goalRows.length);
  const matrix: string[][] = [header];

  for (let i = 0; i < maxLen; i += 1) {
    const entry = entryRows[i];
    const goal = goalRows[i];
    const left = entry
      ? [
          String(entry[0] ?? ''),
          String(entry[1] ?? ''),
          String(entry[2] ?? ''),
          String(entry[3] ?? ''),
          String(entry[4] ?? ''),
          String(entry[5] ?? ''),
        ]
      : ['', '', '', '', '', ''];
    const right = goal
      ? [String(goal.text ?? ''), goal.done ? 'Yes' : 'No', String(goal.repeat ?? '')]
      : ['', '', ''];
    matrix.push([...left, '', ...right]);
  }

  return matrix;
}

export async function syncDayTabToGoogleSheet(params: {
  spreadsheetId: string;
  accessToken: string;
  dateIso: string;
  rows: string[][];
  goals?: SheetGoalRow[];
}): Promise<{ createdTab: boolean; rowCount: number; goalCount: number }> {
  const { spreadsheetId, accessToken, dateIso, rows, goals = [] } = params;

  const metaResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets.properties(sheetId,title)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!metaResp.ok) {
    const text = await metaResp.text();
    throw new Error(`Google Sheets read failed (${metaResp.status}): ${text.slice(0, 220)}`);
  }

  const meta = (await metaResp.json()) as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };
  const existingSheets = meta.sheets || [];
  let createdTab = false;
  const existingTab = existingSheets.find((s) => s.properties?.title === dateIso);

  if (!existingTab) {
    const createResp = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: dateIso,
                  index: 0,
                  gridProperties: { frozenRowCount: 1 },
                },
              },
            },
          ],
        }),
      }
    );

    if (!createResp.ok) {
      const errText = await createResp.text();
      if (!/already exists/i.test(errText)) {
        throw new Error(`Could not create sheet tab "${dateIso}": ${errText.slice(0, 200)}`);
      }
    } else {
      createdTab = true;
      const createData = (await createResp.json()) as {
        replies?: Array<{ addSheet?: { properties?: { sheetId?: number } } }>;
      };
      const newSheetId = createData.replies?.[0]?.addSheet?.properties?.sheetId;
      if (typeof newSheetId === 'number') {
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: [
                {
                  repeatCell: {
                    range: {
                      sheetId: newSheetId,
                      startRowIndex: 0,
                      endRowIndex: 1,
                      startColumnIndex: 0,
                      endColumnIndex: 10,
                    },
                    cell: {
                      userEnteredFormat: {
                        textFormat: { bold: true },
                      },
                    },
                    fields: 'userEnteredFormat.textFormat.bold',
                  },
                },
              ],
            }),
          }
        ).catch(() => {});
      }
    }
  }

  const quotedRange = `${escapeA1SheetTitle(dateIso)}!A:J`;
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(quotedRange)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    }
  );

  const values = buildDaySheetMatrix(rows, goals);
  const writeRange = `${escapeA1SheetTitle(dateIso)}!A1:J${values.length}`;

  const writeResp = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values,
      }),
    }
  );

  if (!writeResp.ok) {
    const errText = await writeResp.text();
    throw new Error(`Could not write rows to "${dateIso}": ${errText.slice(0, 220)}`);
  }

  return {
    createdTab,
    rowCount: rows.length,
    goalCount: goals.length,
  };
}
