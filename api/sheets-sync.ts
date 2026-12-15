import { requireOwner } from './_lib/intuitionOwnerSession.js';
import {
  DEFAULT_CATEGORIES_SHEET_URL,
  DEFAULT_DATA_SHEET_ID,
  DEFAULT_DATA_SHEET_URL,
} from '../src/types/tracker.js';
import {
  extractSpreadsheetId,
  getGoogleAccessToken,
  loadGoogleAuthState,
  syncAdcgWorkedHoursToSheet,
  syncDayTabToGoogleSheet,
  type SheetGoalRow,
} from './_lib/googleSheets.js';

interface SheetRowInput {
  startTime: string;
  endTime: string;
  duration?: string;
  durationMs?: number;
  category: string;
  task: string;
  notes: string;
}

interface SheetGoalInput {
  text?: string;
  done?: boolean;
  repeat?: string;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = corsHeaders(request);
  try {
    const auth = await loadGoogleAuthState();
    return Response.json(
      {
        ok: true,
        connected: Boolean(auth.refreshToken),
        email: auth.connectedEmail,
        hasClientCreds: Boolean(auth.clientId && auth.clientSecret),
        dataSheetUrl: DEFAULT_DATA_SHEET_URL,
        categoriesSheetUrl: DEFAULT_CATEGORIES_SHEET_URL,
      },
      { status: 200, headers }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Status check failed',
      },
      { status: 500, headers }
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = corsHeaders(request);
  try {
    const body = (await request.json()) as {
      date?: string;
      entries?: SheetRowInput[];
      goals?: SheetGoalInput[];
      dataSheetUrl?: string;
    };

    const dateIso = (body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
      return Response.json(
        { ok: false, error: 'Valid YYYY-MM-DD date is required.' },
        { status: 400, headers }
      );
    }

    const auth = await loadGoogleAuthState();
    if (!auth.refreshToken) {
      return Response.json(
        {
          ok: false,
          needsAuth: true,
          error: 'Connect Google Sheets first to sync daily data.',
        },
        { status: 401, headers }
      );
    }

    const spreadsheetId =
      extractSpreadsheetId(body.dataSheetUrl || '') || DEFAULT_DATA_SHEET_ID;
    const accessToken = await getGoogleAccessToken(auth);

    const rows = Array.isArray(body.entries)
      ? body.entries.map((entry) => [
          String(entry.startTime || ''),
          String(entry.endTime || ''),
          String(entry.duration || ''),
          String(entry.category || ''),
          String(entry.task || ''),
          String(entry.notes || ''),
        ])
      : [];

    const goals: SheetGoalRow[] = Array.isArray(body.goals)
      ? body.goals
          .filter((g) => g && typeof g.text === 'string' && g.text.trim().length > 0)
          .map((g) => ({
            text: String(g.text || '').trim(),
            done: Boolean(g.done),
            repeat: String(g.repeat || ''),
          }))
      : [];

    const result = await syncDayTabToGoogleSheet({
      spreadsheetId,
      accessToken,
      dateIso,
      rows,
      goals,
    });

    // Also sync completed ADCG hours onto the ADCG Work Schedule "Worked Hours" tab
    let adcgSync: { synced: boolean; hours: number; cell?: string } | undefined;
    try {
      adcgSync = await syncAdcgWorkedHoursToSheet({
        accessToken,
        dateIso,
        entries: Array.isArray(body.entries) ? body.entries : [],
      });
    } catch {
      /* non-fatal: keep main daily log sync successful */
    }

    return Response.json(
      {
        ok: true,
        date: dateIso,
        createdTab: result.createdTab,
        rowCount: result.rowCount,
        goalCount: result.goalCount,
        adcgSync,
      },
      { status: 200, headers }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Google Sheet daily sync failed',
      },
      { status: 500, headers }
    );
  }
}
