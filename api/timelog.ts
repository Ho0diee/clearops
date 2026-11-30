import { BlobNotFoundError, get, put } from '@vercel/blob';
import type { TrackerState } from '../src/types/tracker.js';
import { backfillMissingSeriesGroups } from '../src/utils/goalRecurrence.js';

const BLOB_PATH = 'timetrack/state-v1.json';

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

async function readRemoteState(): Promise<TrackerState | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return null;
  }

  try {
    const res = await get(BLOB_PATH, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return null;
    }
    const data = (await new Response(res.stream).json()) as TrackerState;
    return data && typeof data === 'object' ? data : null;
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

async function writeRemoteState(state: TrackerState): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return;
  }
  await put(BLOB_PATH, JSON.stringify(state), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const headers = corsHeaders(request);
  try {
    const state = await readRemoteState();
    return Response.json({ ok: true, state }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load time tracker state',
      },
      { status: 500, headers }
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const headers = corsHeaders(request);
  try {
    const body = (await request.json()) as { state?: TrackerState };
    const incoming = body?.state;
    if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.entries)) {
      return Response.json(
        { ok: false, error: 'Missing valid state payload' },
        { status: 400, headers }
      );
    }

    if (incoming.dayGoals && typeof incoming.dayGoals === 'object') {
      incoming.dayGoals = backfillMissingSeriesGroups(incoming.dayGoals);
    }

    const existing = await readRemoteState();
    const winning =
      existing && (existing.updatedAtMs ?? 0) > (incoming.updatedAtMs ?? 0)
        ? existing
        : incoming;

    if (winning === incoming) {
      await writeRemoteState(winning);
    }

    return Response.json({ ok: true, state: winning }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save time tracker state',
      },
      { status: 500, headers }
    );
  }
}
