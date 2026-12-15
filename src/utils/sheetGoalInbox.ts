import type { TrackerState } from '../types/tracker.js';

export interface SheetInboxGoal {
  sourceId: string;
  text: string;
  group?: string;
}

export type DayGoalInput = string | { text: string; group?: string; sourceId?: string };

export function isGoalInboxDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function isGoalInboxId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id);
}

export function parseSheetGoalInbox(values: unknown, date: string): SheetInboxGoal[] {
  if (!isGoalInboxDate(date)) throw new Error('Invalid goal date.');
  const rows = Array.isArray(values) ? values : [];
  const cell = (v: unknown) => typeof v === 'string' ? v.trim() : '';
  const header = rows[0];
  if (!Array.isArray(header) || !['Date', 'Task', 'Group', 'ID'].every((name, i) => cell(header[i]) === name)) {
    throw new Error('Goal Inbox needs the headers Date, Task, Group, and ID.');
  }
  const goals: SheetInboxGoal[] = [];
  const ids = new Set<string>();
  for (const row of rows.slice(1)) {
    if (!Array.isArray(row) || cell(row[0]) !== date) continue;
    const text = cell(row[1]);
    const group = cell(row[2]);
    const sourceId = cell(row[3]);
    if (!text || text.length > 500 || group.length > 80 || !isGoalInboxId(sourceId) || ids.has(sourceId)) continue;
    ids.add(sourceId);
    goals.push({ sourceId, text, ...(group ? { group } : {}) });
  }
  return goals;
}

export function applySheetInboxGoals(
  state: TrackerState,
  date: string,
  goals: SheetInboxGoal[],
  nowMs: number
): { state: TrackerState; added: number } {
  if (!isGoalInboxDate(date)) return { state, added: 0 };
  const existing = state.dayGoals[date] || [];
  const existingIds = new Set(existing.map((goal) => goal.id));
  const seen = new Set(state.sheetInboxIds?.[date] || []);
  const added = [];
  for (const { sourceId, text, group } of goals) {
    const id = 'sheet-inbox:' + sourceId;
    if (!isGoalInboxId(sourceId) || !text.trim() || seen.has(sourceId) || existingIds.has(id)) continue;
    seen.add(sourceId);
    added.push({ id, text: text.trim(), done: false, ...(group ? { group } : {}), createdAtMs: nowMs + added.length });
  }
  if (added.length === 0) return { state, added: 0 };
  return {
    added: added.length,
    state: {
      ...state,
      dayGoals: { ...state.dayGoals, [date]: [...existing, ...added] },
      sheetInboxIds: { ...state.sheetInboxIds, [date]: [...seen] },
      updatedAtMs: Math.max(nowMs, state.updatedAtMs + 1),
    },
  };
}
