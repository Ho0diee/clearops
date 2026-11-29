const HEADER_WORDS = new Set(['category', 'categories', 'name', 'task category', 'task categories']);

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

  // Already a published CSV export URL
  if (parsed.searchParams.get('output') === 'csv' || parsed.searchParams.get('format') === 'csv') {
    return trimmed;
  }

  const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) {
    return trimmed;
  }

  const sheetId = match[1];
  let gid = parsed.searchParams.get('gid') || '0';
  if (!parsed.searchParams.has('gid') && parsed.hash) {
    const gidMatch = parsed.hash.match(/gid=(\d+)/);
    if (gidMatch) {
      gid = gidMatch[1];
    }
  }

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
  const categories: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const firstNonEmpty = rows[i].map((c) => c.trim()).find((c) => c.length > 0);
    if (!firstNonEmpty) continue;

    if (categories.length === 0 && HEADER_WORDS.has(firstNonEmpty.toLowerCase())) {
      continue;
    }

    const dedupKey = firstNonEmpty.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    categories.push(firstNonEmpty);
  }

  return categories;
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const headers = corsHeaders(request);
  try {
    const reqUrl = new URL(request.url);
    const sheetUrl = reqUrl.searchParams.get('sheetUrl') || '';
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
          error: `Could not read Google Sheet (HTTP ${upstream.status}). Make sure it is shared as "Anyone with the link can view".`,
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
          error:
            "Make sure your Google Sheet is shared as 'Anyone with the link can view' (or published as CSV).",
        },
        { status: 400, headers }
      );
    }

    const categories = extractCategoriesFromCsv(body);
    if (categories.length === 0) {
      return Response.json(
        {
          ok: false,
          error: 'No categories found in the first column of that Google Sheet.',
        },
        { status: 400, headers }
      );
    }

    return Response.json(
      { ok: true, categories, csvUrl },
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
