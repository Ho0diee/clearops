import { requireOwner } from '../_lib/intuitionOwnerSession.js';
import { getGoogleAccessToken } from '../_lib/googleSheets.js';
import {
  DEFAULT_WEEK_GOALS_DOC_ID,
  GoogleDocsAuthError,
  extractGoogleDocId,
  formatWeekGoalPageForDoc,
  writeWeekGoalPageToDocTab,
  type FormattableWeekGoalPage,
} from '../_lib/googleDocs.js';

function buildCorsHeaders(request: Request): Headers {
  const origin = request.headers.get('origin') || '*';
  const headers = new Headers();
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  return headers;
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function POST(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = buildCorsHeaders(request);
  try {
    const body = (await request.json().catch(() => ({}))) as {
      docUrl?: string;
      tabId?: string;
      page?: FormattableWeekGoalPage;
    };

    if (!body.page || !Array.isArray(body.page.categories)) {
      return Response.json(
        { ok: false, error: 'Missing week goal page payload.' },
        { status: 400, headers }
      );
    }

    const docId = extractGoogleDocId(body.docUrl) || DEFAULT_WEEK_GOALS_DOC_ID;
    const accessToken = await getGoogleAccessToken();
    const formattedText = formatWeekGoalPageForDoc(body.page);

    const written = await writeWeekGoalPageToDocTab({
      docId,
      tabId: body.tabId,
      tabTitle: body.page.title || 'Week Goals',
      formattedText,
      accessToken,
    });

    return Response.json(
      {
        ok: true,
        docId,
        tabId: written.tabId,
        textHash: written.textHash,
      },
      { status: 200, headers }
    );
  } catch (err) {
    if (err instanceof GoogleDocsAuthError) {
      return Response.json(
        { ok: false, needsAuth: true, error: err.message },
        { status: 401, headers }
      );
    }
    const msg = err instanceof Error ? err.message : 'Failed to push to Google Doc.';
    const needsAuth = /not connected|refresh failed|invalid_grant|insufficient/i.test(msg);
    return Response.json(
      { ok: false, needsAuth, error: msg },
      { status: needsAuth ? 401 : 500, headers }
    );
  }
}
