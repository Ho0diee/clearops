import { createHash, timingSafeEqual } from 'node:crypto';
import { DEFAULT_DATA_SHEET_ID } from '../src/types/tracker.js';
import { isGoalInboxDate, parseSheetGoalInbox } from '../src/utils/sheetGoalInbox.js';
import { getGoogleAccessToken, loadGoogleAuthState } from './_lib/googleSheets.js';

const headers = { 'Cache-Control': 'no-store', Vary: 'Authorization' };
const result = (body: unknown, status = 200) => Response.json(body, { status, headers });
const digest = (text: string) => createHash('sha256').update(text).digest();

// The app's stored Google grant is server-side. A caller must prove it is
// authorized before we use it to read private Sheet data. No caller-chosen sheet.
export function createGoalInboxHandler(deps: {
  readKey: () => string | undefined;
  readGoogleToken: () => Promise<string | null>;
  fetchValues: typeof fetch;
}) {
  return async function getGoalInbox(request: Request): Promise<Response> {
    const key = deps.readKey()?.trim();
    if (!key || key.length < 32) return result({ error: 'Goal Inbox is not enabled on this deployment.' }, 503);
    const provided = request.headers.get('authorization') || '';
    if (!timingSafeEqual(digest(provided), digest('Bearer ' + key))) {
      return result({ error: 'The Goal Inbox key was not accepted.' }, 401);
    }
    const date = new URL(request.url).searchParams.get('date') || '';
    if (!isGoalInboxDate(date)) return result({ error: 'Choose a valid date.' }, 400);

    try {
      const accessToken = await deps.readGoogleToken();
      if (!accessToken) return result({ error: 'Connect Google Sheets in Intuition first.' }, 409);
      const range = encodeURIComponent("'Goal Inbox'!A1:D1001");
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(DEFAULT_DATA_SHEET_ID)}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
      const response = await deps.fetchValues(url, {
        headers: { Authorization: 'Bearer ' + accessToken },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        return response.status === 400
          ? result({ error: 'Check that the Intuition spreadsheet has a Goal Inbox tab.' }, 422)
          : result({ error: 'Could not read the Goal Inbox from Google Sheets.' }, 502);
      }
      const data = (await response.json()) as { values?: unknown };
      try {
        return result({ goals: parseSheetGoalInbox(data.values, date) });
      } catch {
        return result({ error: 'Goal Inbox needs the headers Date, Task, Group, and ID.' }, 422);
      }
    } catch {
      return result({ error: 'Could not read the Goal Inbox from Google Sheets.' }, 502);
    }
  };
}

export const GET = createGoalInboxHandler({
  readKey: () => process.env.INTUITION_GOAL_INBOX_KEY,
  readGoogleToken: async () => {
    const auth = await loadGoogleAuthState();
    return auth.refreshToken ? await getGoogleAccessToken(auth) : null;
  },
  fetchValues: (...args) => fetch(...args),
});
