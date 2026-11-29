import { GoogleGenAI } from '@google/genai';
import { BlobNotFoundError, get, put } from '@vercel/blob';

const GEMINI_KEY_BLOB_PATH = 'timetrack/gemini-key-v1.json';

interface GeminiKeyStore {
  apiKey: string;
  updatedAtMs: number;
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

function parseBulletsResponse(rawText: string): string[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as { bullets?: unknown } | unknown[];
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { bullets?: unknown }).bullets)
      ? (parsed as { bullets: unknown[] }).bullets
      : null;

    if (list) {
      return list
        .map((item) => String(item ?? '').replace(/^[-*•]\s*/, '').trim())
        .filter(Boolean);
    }
  } catch {
    /* fallback to line splitting */
  }

  return cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);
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
      'Turn the following raw daily goals/notes into clean, concise, straightforward checklist items.',
      'Rules:',
      '- Split distinct tasks, routines, or goals into separate items.',
      '- Fix spelling/typos and remove filler words, keeping the meaning direct and action-oriented.',
      '- Preserve specific times when mentioned (e.g., "6:00 AM — Coffee & wake up").',
      '- Return JSON in the exact shape {"bullets": ["item 1", "item 2"]} with no leading bullet symbols.',
      '',
      'Raw notes:',
      text,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.2,
      },
    });

    const bullets = parseBulletsResponse(response.text || '');
    if (bullets.length === 0) {
      return Response.json(
        { ok: false, error: 'Could not extract any goal items from that note.' },
        { status: 422, headers }
      );
    }

    return Response.json({ ok: true, bullets }, { status: 200, headers });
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
