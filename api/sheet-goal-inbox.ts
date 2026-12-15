import { DEFAULT_DATA_SHEET_ID } from '../src/types/tracker.js';
import { isGoalInboxDate, parseSheetGoalInbox } from '../src/utils/sheetGoalInbox.js';
import { getGoogleAccessToken, loadGoogleAuthState } from './_lib/googleSheets.js';
import { getOwnerConfig, ownerJson, ownerModeEnabled, requireOwner } from './_lib/intuitionOwnerSession.js';

export function createGoalInboxHandler(deps: {
  authorize: (request: Request) => Response | null;
  readGoogleToken: () => Promise<string | null>;
  fetchValues: typeof fetch;
}) {
  return async function getGoalInbox(request: Request): Promise<Response> {
    const authorization = deps.authorize(request);
    if (authorization) return authorization;
    const date = new URL(request.url).searchParams.get('date') || '';
    if (!isGoalInboxDate(date)) return ownerJson({ error: 'Choose a valid date.' }, 400);

    const reconnect = () => ownerJson({ needsAuth: true, error: 'Reconnect Google Sheets to resume automatic import.' }, 409);
    let accessToken: string | null;
    try {
      accessToken = await deps.readGoogleToken();
    } catch {
      return reconnect();
    }
    if (!accessToken) return reconnect();
    try {
      const range = encodeURIComponent("'Goal Inbox'!A1:D1001");
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(DEFAULT_DATA_SHEET_ID)}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
      const response = await deps.fetchValues(url, {
        headers: { Authorization: 'Bearer ' + accessToken },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 401 || response.status === 403) return reconnect();
      if (!response.ok) {
        return response.status === 400
          ? ownerJson({ error: 'Check that the Intuition spreadsheet has a Goal Inbox tab.' }, 422)
          : ownerJson({ error: 'Could not read the Goal Inbox from Google Sheets. Intuition will retry.' }, 502);
      }
      const data = (await response.json()) as { values?: unknown };
      try {
        return ownerJson({ goals: parseSheetGoalInbox(data.values, date) });
      } catch {
        return ownerJson({ error: 'Goal Inbox needs the headers Date, Task, Group, and ID.' }, 422);
      }
    } catch {
      return ownerJson({ error: 'Could not read the Goal Inbox from Google Sheets. Intuition will retry.' }, 502);
    }
  };
}

export const GET = createGoalInboxHandler({
  authorize: (request) => ownerModeEnabled()
    ? requireOwner(request)
    : ownerJson({ error: 'Automatic Goal Inbox import is not enabled on this deployment.' }, 503),
  readGoogleToken: async () => {
    const config = getOwnerConfig();
    const auth = await loadGoogleAuthState();
    return config && auth.refreshToken && auth.connectedEmail?.toLowerCase() === config.email
      ? await getGoogleAccessToken(auth) : null;
  },
  fetchValues: (...args) => fetch(...args),
});
