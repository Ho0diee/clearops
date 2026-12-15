import { requireOwner } from '../_lib/intuitionOwnerSession.js';
import { getGoogleAccessToken } from '../_lib/googleSheets.js';
import {
  DEFAULT_WEEK_GOALS_DOC_ID,
  GoogleDocsAuthError,
  extractGoogleDocId,
  fetchGoogleDocTabs,
} from '../_lib/googleDocs.js';
import { parseWeekGoalsWithGemini, type ParsedWeekGoalPage } from '../parse-week-goals.js';

function buildCorsHeaders(request: Request): Headers {
  const origin = request.headers.get('origin') || '*';
  const headers = new Headers();
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  return headers;
}

function shouldSkipDocTab(tabTitle: string, text: string): boolean {
  if (!text || text.trim().length < 20) return true;
  // Ignore unformatted Week 1 tab (e.g. "Dec - Week 1" or "Week 1") per user preference
  if (/\bweek\s*1(\b|\s|$)/i.test(tabTitle.trim())) return true;
  const firstLine = text.trim().split(/\r?\n/)[0]?.trim() || '';
  if (/^week\s*1\b/i.test(firstLine)) return true;
  return false;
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
      knownTabHashes?: Record<string, string>;
      ignoredTabIds?: string[];
    };

    const docId = extractGoogleDocId(body.docUrl) || DEFAULT_WEEK_GOALS_DOC_ID;
    const knownHashes =
      body.knownTabHashes && typeof body.knownTabHashes === 'object'
        ? body.knownTabHashes
        : {};
    const ignored = new Set(
      Array.isArray(body.ignoredTabIds)
        ? body.ignoredTabIds.filter((v): v is string => typeof v === 'string')
        : []
    );

    const accessToken = await getGoogleAccessToken();
    const { documentTitle, tabs } = await fetchGoogleDocTabs(docId, accessToken);

    const results: Array<{
      tabId: string;
      tabTitle: string;
      textHash: string;
      unchanged: boolean;
      page?: ParsedWeekGoalPage;
    }> = [];

    for (const tab of tabs) {
      if (ignored.has(tab.tabId)) continue;
      if (shouldSkipDocTab(tab.title, tab.text)) continue;

      if (knownHashes[tab.tabId] && knownHashes[tab.tabId] === tab.textHash) {
        results.push({
          tabId: tab.tabId,
          tabTitle: tab.title,
          textHash: tab.textHash,
          unchanged: true,
        });
        continue;
      }

      const parsed = await parseWeekGoalsWithGemini(tab.text, tab.title);
      if (parsed.categories.length === 0) continue;

      results.push({
        tabId: tab.tabId,
        tabTitle: tab.title,
        textHash: tab.textHash,
        unchanged: false,
        page: parsed,
      });
    }

    return Response.json(
      { ok: true, docId, documentTitle, tabs: results },
      { status: 200, headers }
    );
  } catch (err) {
    if (err instanceof GoogleDocsAuthError) {
      return Response.json(
        {
          ok: false,
          needsAuth: true,
          error: err.message,
        },
        { status: 401, headers }
      );
    }
    const msg = err instanceof Error ? err.message : 'Failed to sync Google Doc.';
    const needsAuth = /not connected|refresh failed|invalid_grant|insufficient/i.test(msg);
    return Response.json(
      { ok: false, needsAuth, error: msg },
      { status: needsAuth ? 401 : 500, headers }
    );
  }
}
