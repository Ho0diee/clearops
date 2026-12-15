import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGoalInboxHandler } from '../api/sheet-goal-inbox.js';
import { isGoalInboxDate, parseSheetGoalInbox, applySheetInboxGoals } from '../src/utils/sheetGoalInbox.js';
import { DEFAULT_DATA_SHEET_URL, DEFAULT_CATEGORIES_SHEET_URL, DEFAULT_MORNING_REMINDERS, type TimeEntry, type ActiveSession, type TrackerState } from '../src/types/tracker.js';

const ownerCookie = '__Host-intuition-owner=owner-fixture';
const date = '2026-12-15';
// A Sheets API-shaped response, with RAW connector-written text dates.
const values = [
  ['Date', 'Task', 'Group', 'ID'],
  [date, 'Verify resources', 'ADCG', 'resources-a'],
  [date, 'Verify resources', 'ADCG', 'resources-b'],
  [date, 'Duplicate source row', '', 'resources-a'],
  ['2026-12-16', 'Tomorrow only', '', 'tomorrow'],
  [date, 'No stable ID'],
  [date, '', '', 'no-task'],
];

test('selects the literal calendar date and rejects malformed dates and headers', () => {
  assert.equal(new Date('2026-12-15T20:30:00-05:00').toISOString().slice(0, 10), '2026-12-16');
  assert.deepEqual(parseSheetGoalInbox(values, date).map(g => g.sourceId), ['resources-a', 'resources-b']);
  assert.deepEqual(parseSheetGoalInbox(values, '2026-12-16').map(g => g.sourceId), ['tomorrow']);
  assert.equal(isGoalInboxDate('2026-02-29'), false);
  assert.throws(() => parseSheetGoalInbox([['Schedule']], date), /headers/);
});

test('imports one time per ID, preserves distinct same-title tasks, and leaves time and other days alone', () => {
  const timeEntry: TimeEntry = { id: 'work-1', date, startMs: 100, endMs: 200, category: 'ADCG', task: 'Existing work', notes: '', createdAtMs: 100, updatedAtMs: 200 };
  const active: ActiveSession = { mode: 'running', startedAtMs: 200, category: 'ADCG', task: '', notes: '' };
  const olderDate = [{ id: 'other-day', text: 'Existing tomorrow', done: false, createdAtMs: 5 }];
  const existing = { id: 'existing', text: 'Existing goal', done: true, createdAtMs: 7 };
  const state: TrackerState = {
    sheetUrl: DEFAULT_CATEGORIES_SHEET_URL, dataSheetUrl: DEFAULT_DATA_SHEET_URL,
    categories: ['ADCG'], lastCategoriesSyncMs: null, entries: [timeEntry], active,
    morningNotes: {}, dayGoals: { [date]: [existing], '2026-12-16': olderDate },
    goalGroupColors: {}, categoryColors: {}, morningReminders: DEFAULT_MORNING_REMINDERS,
    updatedAtMs: 50,
  };
  const goals = parseSheetGoalInbox(values, date);
  const first = applySheetInboxGoals(state, date, goals, 60);
  assert.equal(first.added, 2);
  assert.equal(first.state.entries, state.entries);
  assert.equal(first.state.active, state.active);
  assert.equal(first.state.dayGoals['2026-12-16'], olderDate);
  assert.equal(first.state.dayGoals[date][0], existing);
  const second = applySheetInboxGoals(first.state, date, goals, 100);
  assert.equal(second.added, 0);
  assert.equal(second.state, first.state);
  const afterDelete = { ...first.state, dayGoals: { ...first.state.dayGoals, [date]: [existing] } };
  assert.equal(applySheetInboxGoals(afterDelete, date, goals, 101).added, 0);
});

test('protects the private sheet and only reads the fixed tab after authorization', async () => {
  const calls: URL[] = [];
  let tokenReads = 0;
  const get = createGoalInboxHandler({
    authorize: (request) => request.headers.get('cookie') === ownerCookie
      ? null : Response.json({ needsAuth: true }, { status: 401 }),
    readGoogleToken: async () => { tokenReads++; return 'fixture-google-token'; },
    fetchValues: async (input, init) => {
      calls.push(new URL(String(input)));
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-google-token');
      return Response.json({ values });
    },
  });
  const url = 'https://fixture.invalid/api/sheet-goal-inbox?date=2026-12-15&spreadsheetId=untrusted';
  assert.equal((await get(new Request(url))).status, 401);
  assert.equal((await get(new Request(url.replace(date, '2026-02-30'), {
    headers: { Cookie: ownerCookie },
  }))).status, 400);
  assert.equal(tokenReads, 0);
  const response = await get(new Request(url, { headers: { Cookie: ownerCookie } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(calls.length, 1);
  assert.match(decodeURIComponent(calls[0].pathname), /\/values\/'Goal Inbox'!A1:D1001$/);
  assert.ok(!calls[0].href.includes('untrusted'));
  assert.deepEqual((await response.json()).goals.map((g: { sourceId: string }) => g.sourceId), ['resources-a', 'resources-b']);
});
