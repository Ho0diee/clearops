import { requireOwner } from './_lib/intuitionOwnerSession.js';
import { DEFAULT_CATEGORIES_SHEET_URL } from '../src/types/tracker.js';
import {
  appendCategoryViaSheetsApi,
  cleanCategoryValues,
  extractGidFromUrl,
  extractSpreadsheetId,
  fetchCategoriesViaSheetsApi,
  getGoogleAccessToken,
  loadGoogleAuthState,
  renameCategoryViaSheetsApi,
} from './_lib/googleSheets.js';

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export function resolveGoogleSheetCsvUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host.includes('docs.google.com')) {
    return trimmed;
  }

  if (parsed.searchParams.get('output') === 'csv' || parsed.searchParams.get('format') === 'csv') {
    return trimmed;
  }

  const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) {
    return trimmed;
  }

  const sheetId = match[1];
  const gid = extractGidFromUrl(trimmed) || '0';

  return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}`;
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export function extractCategoriesFromCsv(csvText: string): string[] {
  const rows = parseCsvRows(csvText);
  const columnA = rows.map((r) => r.map((c) => c.trim()).find((c) => c.length > 0) || '');
  return cleanCategoryValues(columnA);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = corsHeaders(request);
  try {
    const reqUrl = new URL(request.url);
    const sheetUrl = (reqUrl.searchParams.get('sheetUrl') || DEFAULT_CATEGORIES_SHEET_URL).trim();
    const spreadsheetId = extractSpreadsheetId(sheetUrl);

    // 1. Prefer authenticated Google Sheets API if OAuth is connected (works on private sheets)
    try {
      const auth = await loadGoogleAuthState();
      if (auth.refreshToken && spreadsheetId) {
        const accessToken = await getGoogleAccessToken(auth);
        const categories = await fetchCategoriesViaSheetsApi({
          spreadsheetId,
          accessToken,
          gid: extractGidFromUrl(sheetUrl),
        });
        if (categories.length > 0) {
          return Response.json(
            { ok: true, categories, source: 'sheets-api' },
            { status: 200, headers }
          );
        }
      }
    } catch {
      // Fall through to CSV check or return auth error below
    }

    // 2. Fallback to public CSV export URL
    const csvUrl = resolveGoogleSheetCsvUrl(sheetUrl);
    if (!csvUrl) {
      return Response.json(
        { ok: false, error: 'Please enter a valid Google Sheet URL.' },
        { status: 400, headers }
      );
    }

    const upstream = await fetch(csvUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    });

    if (!upstream.ok) {
      return Response.json(
        {
          ok: false,
          needsAuth: true,
          error:
            'Connect Google Sheets once to pull categories from your private Intution Categories sheet.',
        },
        { status: 400, headers }
      );
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const body = await upstream.text();

    if (
      contentType.includes('text/html') ||
      /^\s*<!doctype\s+html/i.test(body) ||
      /accounts\.google\.com\/ServiceLogin/i.test(body)
    ) {
      return Response.json(
        {
          ok: false,
          needsAuth: true,
          error:
            'Connect Google Sheets once to pull categories from your private Intution Categories sheet.',
        },
        { status: 400, headers }
      );
    }

    const categories = extractCategoriesFromCsv(body);
    if (categories.length === 0) {
      return Response.json(
        {
          ok: false,
          error: 'No categories found in column A of that Google Sheet.',
        },
        { status: 400, headers }
      );
    }

    return Response.json(
      { ok: true, categories, csvUrl, source: 'csv' },
      { status: 200, headers }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load categories from Google Sheet',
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
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      category?: string;
      oldCategory?: string;
      newCategory?: string;
      sheetUrl?: string;
    };

    const sheetUrl = (body.sheetUrl || DEFAULT_CATEGORIES_SHEET_URL).trim();
    const spreadsheetId = extractSpreadsheetId(sheetUrl);
    if (!spreadsheetId) {
      return Response.json(
        { ok: false, error: 'Invalid Google Sheet URL for categories.' },
        { status: 400, headers }
      );
    }

    const auth = await loadGoogleAuthState();
    if (!auth.refreshToken) {
      return Response.json(
        {
          ok: false,
          needsAuth: true,
          error: 'Google Sheets is not connected yet.',
        },
        { status: 401, headers }
      );
    }

    const accessToken = await getGoogleAccessToken(auth);

    if (body.action === 'rename') {
      const oldCategory = typeof body.oldCategory === 'string' ? body.oldCategory.trim() : '';
      const newCategory = typeof body.newCategory === 'string' ? body.newCategory.trim() : '';
      if (!oldCategory || !newCategory) {
        return Response.json(
          { ok: false, error: 'Both oldCategory and newCategory are required.' },
          { status: 400, headers }
        );
      }
      const { categories } = await renameCategoryViaSheetsApi({
        spreadsheetId,
        accessToken,
        oldCategory,
        newCategory,
        gid: extractGidFromUrl(sheetUrl),
      });
      return Response.json({ ok: true, categories }, { status: 200, headers });
    }

    const category = typeof body.category === 'string' ? body.category.trim() : '';
    if (!category) {
      return Response.json(
        { ok: false, error: 'Category name cannot be empty.' },
        { status: 400, headers }
      );
    }
    if (category.length > 100) {
      return Response.json(
        { ok: false, error: 'Category name is too long.' },
        { status: 400, headers }
      );
    }

    const { categories, alreadyExists } = await appendCategoryViaSheetsApi({
      spreadsheetId,
      accessToken,
      category,
      gid: extractGidFromUrl(sheetUrl),
    });

    return Response.json(
      { ok: true, category, categories, alreadyExists },
      { status: 200, headers }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to add category to Google Sheet',
      },
      { status: 500, headers }
    );
  }
}
