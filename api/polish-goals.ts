import { GoogleGenAI } from '@google/genai';
import { BlobNotFoundError, get, put } from '@vercel/blob';

const GEMINI_KEY_BLOB_PATH = 'timetrack/gemini-key-v1.json';

interface GeminiKeyStore {
  apiKey: string;
  updatedAtMs: number;
}

export interface PolishedGoalItem {
  text: string;
  group?: string;
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowedOrigin =
    /^https:\/\/([a-z0-9-]+\.)?(airbnb710\.com|vercel\.app)$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ? origin
      : 'https://airbnb710.com';

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Vary: 'Origin',
  };
}

async function readStoredApiKey(): Promise<string> {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return envKey;

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return '';
  }

  try {
    const res = await get(GEMINI_KEY_BLOB_PATH, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return '';
    }
    const parsed = (await new Response(res.stream).json()) as Partial<GeminiKeyStore>;
    return typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '';
  } catch (err) {
    if (err instanceof BlobNotFoundError) return '';
    const msg = err instanceof Error ? err.message : String(err);
    if (/not\s*found|404|ENOENT/i.test(msg)) return '';
    throw err;
  }
}

async function saveStoredApiKey(apiKey: string): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('BLOB_READ_WRITE_TOKEN is not configured');
  }
  const payload: GeminiKeyStore = {
    apiKey: apiKey.trim(),
    updatedAtMs: Date.now(),
  };
  await put(GEMINI_KEY_BLOB_PATH, JSON.stringify(payload), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

function normalizeGroupName(rawGroup: string): string | undefined {
  const trimmed = rawGroup.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'general' || lower === 'ungrouped' || lower === 'other' || lower === 'misc') {
    return undefined;
  }
  return trimmed;
}

export function parsePolishedGoals(rawText: string): PolishedGoalItem[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  if (!cleaned) return [];

  const items: PolishedGoalItem[] = [];
  let currentGroup: string | undefined;

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const groupMatch = line.match(/^\[([^\]]+)\]$/);
    if (groupMatch) {
      currentGroup = normalizeGroupName(groupMatch[1]);
      continue;
    }

    const stripped = line.replace(/^(?:[-*•]+|\d+[.)])\s*/, '').trim();
    if (!stripped) continue;

    items.push({
      text: stripped,
      ...(currentGroup ? { group: currentGroup } : {}),
    });
  }

  return items;
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function POST(request: Request): Promise<Response> {
  const headers = buildCorsHeaders(request);

  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      apiKey?: string;
      text?: string;
    };

    if (body?.action === 'save-key') {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (!apiKey) {
        return Response.json(
          { ok: false, error: 'Missing apiKey' },
          { status: 400, headers }
        );
      }
      await saveStoredApiKey(apiKey);
      return Response.json({ ok: true }, { status: 200, headers });
    }

    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return Response.json(
        { ok: false, error: 'Write some notes first before polishing.' },
        { status: 400, headers }
      );
    }

    const apiKey = await readStoredApiKey();
    if (!apiKey) {
      return Response.json(
        { ok: false, error: 'Gemini API key is not configured on the server.' },
        { status: 500, headers }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const prompt = [
      'Rewrite the following raw daily notes/goals into concise, straightforward checklist items, organized into short logical groups when 2+ items clearly belong together (or when the user specifies a group).',
      'Rules:',
      '- Fix typos, grammar, and wordy phrasing so each goal line is short, clear, and actionable.',
      '- Keep specific times formatted cleanly at the start when mentioned (example: "6:00 AM — Wake up & coffee").',
      '- When 2 or more items clearly fit together (e.g., [Morning Routine], [Money App], [School], [Errands]), put a short header line in square brackets like [Morning Routine] directly above those items.',
      '- Put any standalone items that do not belong in a multi-item group under [General].',
      '- Output ONLY the [Group] header lines and the checklist lines (one item per line), with NO bullet symbols, numbering, JSON, or extra commentary.',
      '',
      'Raw notes:',
      text,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        temperature: 0.2,
      },
    });

    const items = parsePolishedGoals(response.text || '');
    if (items.length === 0) {
      return Response.json(
        { ok: false, error: 'Could not extract any goal items from that note.' },
        { status: 422, headers }
      );
    }

    return Response.json(
      { ok: true, items, bullets: items.map((i) => i.text) },
      { status: 200, headers }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to polish notes',
      },
      { status: 500, headers }
    );
  }
}
