import { BlobNotFoundError, get } from '@vercel/blob';

const LEGACY_SYNC_BLOB_PATH = 'intuition/universal-workspace-v1.json';

function buildCorsHeaders(request: Request): Headers {
  const origin = request.headers.get('origin') || '*';
  const headers = new Headers();
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Cache-Control', 'no-store');
  return headers;
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const headers = buildCorsHeaders(request);
  try {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return Response.json({ ok: true, ideas: [], projects: [] }, { status: 200, headers });
    }
    const res = await get(LEGACY_SYNC_BLOB_PATH, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return Response.json({ ok: true, ideas: [], projects: [] }, { status: 200, headers });
    }
    const data = (await new Response(res.stream).json()) as {
      ideas?: unknown;
      projects?: unknown;
    };
    const ideas = Array.isArray(data?.ideas) ? data.ideas : [];
    const projects = Array.isArray(data?.projects)
      ? data.projects.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : [];
    return Response.json({ ok: true, ideas, projects }, { status: 200, headers });
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return Response.json({ ok: true, ideas: [], projects: [] }, { status: 200, headers });
    }
    return Response.json({ ok: true, ideas: [], projects: [] }, { status: 200, headers });
  }
}
