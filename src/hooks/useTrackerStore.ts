import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CATEGORIES_SHEET_URL,
  DEFAULT_DATA_SHEET_URL,
  DEFAULT_MORNING_REMINDERS,
  INITIAL_CATEGORIES,
  type ActiveSession,
  type DayGoalItem,
  type GoalRecurrence,
  type MorningReminderSettings,
  type RoutineSchedule,
  type RoutineStep,
  type RoutineTemplate,
  type SheetsAuthStatus,
  type TimeEntry,
  type TrackerState,
} from '../types/tracker.js';
import {
  applyGoalRecurrenceToMap,
  backfillMissingSeriesGroups,
  makeGoalId,
} from '../utils/goalRecurrence.js';
import {
  makeRoutineDismissKey,
  makeRoutineId,
  makeRoutineStepId,
  materializeRoutinesIntoGoals,
  pruneDismissedRoutineSteps,
} from '../utils/routines.js';
import {
  computeLocalFireAtMs,
  formatDurationBrief,
  formatShortTime,
  getLocalDateIso,
  getNextSundayIso,
} from '../utils/time.js';

const STORAGE_KEY = 'timetrack_state_v1';
const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatGoalRepeatForSheet(rec: GoalRecurrence | undefined): string {
  if (!rec || rec.kind === 'none') return '';
  if (rec.kind === 'daily-until-sunday') return 'Every day -> Sun';
  return [...rec.days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_NAMES_SHORT[d] ?? '')
    .filter(Boolean)
    .join(', ');
}

export type SheetSyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'needs-auth';

function createDefaultState(): TrackerState {
  return {
    sheetUrl: DEFAULT_CATEGORIES_SHEET_URL,
    dataSheetUrl: DEFAULT_DATA_SHEET_URL,
    categories: INITIAL_CATEGORIES,
    lastCategoriesSyncMs: null,
    entries: [],
    active: { mode: 'idle' },
    morningNotes: {},
    dayGoals: {},
    goalGroupColors: {},
    routines: [],
    dismissedRoutineSteps: {},
    morningReminders: { ...DEFAULT_MORNING_REMINDERS },
    updatedAtMs: 0,
  };
}

function migrateTrackerState(raw: Partial<TrackerState> | null | undefined): TrackerState {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const categories =
    Array.isArray(raw.categories) && raw.categories.length > 0
      ? raw.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : INITIAL_CATEGORIES;

  const entries: TimeEntry[] = Array.isArray(raw.entries)
    ? raw.entries.map((e) => ({
        id: String(e.id || ''),
        date: String(e.date || getLocalDateIso(Number(e.startMs) || Date.now())),
        startMs: Number(e.startMs) || 0,
        endMs: Number(e.endMs) || 0,
        category: String(e.category || categories[0] || 'School'),
        task: typeof e.task === 'string' ? e.task : '',
        notes: typeof e.notes === 'string' ? e.notes : '',
        createdAtMs: Number(e.createdAtMs) || 0,
        updatedAtMs: Number(e.updatedAtMs) || 0,
      }))
    : [];

  let active: ActiveSession = { mode: 'idle' };
  const rawActive = raw.active as Partial<ActiveSession> | undefined;
  if (rawActive && typeof rawActive === 'object' && 'mode' in rawActive) {
    if (rawActive.mode === 'running') {
      const r = rawActive as Partial<Extract<ActiveSession, { mode: 'running' }>>;
      active = {
        mode: 'running',
        startedAtMs: Number(r.startedAtMs) || Date.now(),
        category: typeof r.category === 'string' ? r.category : categories[0] || 'School',
        task: typeof r.task === 'string' ? r.task : '',
        notes: typeof r.notes === 'string' ? r.notes : '',
      };
    } else if (rawActive.mode === 'negative') {
      const n = rawActive as Partial<Extract<ActiveSession, { mode: 'negative' }>>;
      active = {
        mode: 'negative',
        stoppedAtMs: Number(n.stoppedAtMs) || Date.now(),
        draftCategory:
          typeof n.draftCategory === 'string' ? n.draftCategory : categories[0] || 'School',
        draftTask: typeof n.draftTask === 'string' ? n.draftTask : '',
        draftNotes: typeof n.draftNotes === 'string' ? n.draftNotes : '',
      };
    }
  }

  const morningNotes: Record<string, string> = {};
  if (raw.morningNotes && typeof raw.morningNotes === 'object') {
    for (const [k, v] of Object.entries(raw.morningNotes)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'string') {
        morningNotes[k] = v;
      }
    }
  }

  const dayGoals: Record<string, DayGoalItem[]> = {};
  if (raw.dayGoals && typeof raw.dayGoals === 'object') {
    for (const [k, list] of Object.entries(raw.dayGoals)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(list)) {
        const cleaned = list
          .filter((item): item is DayGoalItem => Boolean(item && typeof item === 'object' && typeof item.text === 'string'))
          .map((item) => ({
            id: typeof item.id === 'string' && item.id ? item.id : makeGoalId(),
            text: item.text.trim(),
            done: Boolean(item.done),
            group:
              typeof item.group === 'string' && item.group.trim()
                ? item.group.trim()
                : undefined,
            seriesId: typeof item.seriesId === 'string' && item.seriesId ? item.seriesId : undefined,
            recurrence: item.recurrence,
            notifyAt:
              typeof item.notifyAt === 'string' && /^\d{2}:\d{2}$/.test(item.notifyAt)
                ? item.notifyAt
                : undefined,
            notifyToken:
              typeof item.notifyToken === 'string' && item.notifyToken
                ? item.notifyToken
                : undefined,
            archivedFromMissed: item.archivedFromMissed ? true : undefined,
            routineId:
              typeof item.routineId === 'string' && item.routineId
                ? item.routineId
                : undefined,
            routineStepId:
              typeof item.routineStepId === 'string' && item.routineStepId
                ? item.routineStepId
                : undefined,
            createdAtMs: typeof item.createdAtMs === 'number' ? item.createdAtMs : 0,
          }))
          .filter((item) => item.text.length > 0);
        if (cleaned.length > 0) {
          dayGoals[k] = cleaned;
        }
      }
    }
  }

  const goalGroupColors: Record<string, string> = {};
  if (raw.goalGroupColors && typeof raw.goalGroupColors === 'object') {
    for (const [k, v] of Object.entries(raw.goalGroupColors)) {
      const cleanKey = k.trim().toLowerCase();
      if (cleanKey && typeof v === 'string' && v.trim()) {
        goalGroupColors[cleanKey] = v.trim();
      }
    }
  }

  const routines: RoutineTemplate[] = Array.isArray(raw.routines)
    ? raw.routines
        .filter((r): r is RoutineTemplate => Boolean(r && typeof r === 'object' && typeof r.name === 'string'))
        .map((r) => {
          const cleanName = r.name.trim();
          const rawSched = r.schedule as Partial<RoutineSchedule> | undefined;
          const schedule: RoutineSchedule =
            rawSched?.kind === 'custom-days' && Array.isArray(rawSched.days)
              ? {
                  kind: 'custom-days',
                  days: Array.from(
                    new Set(
                      rawSched.days
                        .map(Number)
                        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
                    )
                  ).sort((a, b) => a - b),
                }
              : { kind: 'daily' };
          const steps: RoutineStep[] = Array.isArray(r.steps)
            ? r.steps
                .filter((s): s is RoutineStep => Boolean(s && typeof s === 'object' && typeof s.text === 'string'))
                .map((s) => ({
                  id: typeof s.id === 'string' && s.id ? s.id : makeRoutineStepId(),
                  text: s.text.trim(),
                  notifyAt:
                    typeof s.notifyAt === 'string' && /^\d{2}:\d{2}$/.test(s.notifyAt)
                      ? s.notifyAt
                      : undefined,
                }))
                .filter((s) => s.text.length > 0)
            : [];
          return {
            id: typeof r.id === 'string' && r.id ? r.id : makeRoutineId(),
            name: cleanName,
            schedule,
            steps,
            enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
            startDateIso:
              typeof r.startDateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.startDateIso)
                ? r.startDateIso
                : getLocalDateIso(),
            createdAtMs: typeof r.createdAtMs === 'number' ? r.createdAtMs : 0,
            updatedAtMs: typeof r.updatedAtMs === 'number' ? r.updatedAtMs : 0,
          };
        })
        .filter((r) => r.name.length > 0 && r.steps.length > 0)
    : [];

  const dismissedRoutineSteps: Record<string, string[]> = {};
  if (raw.dismissedRoutineSteps && typeof raw.dismissedRoutineSteps === 'object') {
    for (const [d, list] of Object.entries(raw.dismissedRoutineSteps)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Array.isArray(list)) {
        const cleaned = list.filter((k): k is string => typeof k === 'string' && k.length > 0);
        if (cleaned.length > 0) {
          dismissedRoutineSteps[d] = cleaned;
        }
      }
    }
  }

  const rawRem = raw.morningReminders;
  const morningReminders: MorningReminderSettings = {
    nightTime:
      typeof rawRem?.nightTime === 'string' && /^\d{2}:\d{2}$/.test(rawRem.nightTime)
        ? rawRem.nightTime
        : DEFAULT_MORNING_REMINDERS.nightTime,
    morningTime:
      typeof rawRem?.morningTime === 'string' && /^\d{2}:\d{2}$/.test(rawRem.morningTime)
        ? rawRem.morningTime
        : DEFAULT_MORNING_REMINDERS.morningTime,
    enabled:
      typeof rawRem?.enabled === 'boolean'
        ? rawRem.enabled
        : DEFAULT_MORNING_REMINDERS.enabled,
  };

  return {
    sheetUrl:
      typeof raw.sheetUrl === 'string' && raw.sheetUrl.trim()
        ? raw.sheetUrl.trim()
        : DEFAULT_CATEGORIES_SHEET_URL,
    dataSheetUrl:
      typeof raw.dataSheetUrl === 'string' && raw.dataSheetUrl.trim()
        ? raw.dataSheetUrl.trim()
        : DEFAULT_DATA_SHEET_URL,
    categories: categories.length > 0 ? categories : INITIAL_CATEGORIES,
    lastCategoriesSyncMs:
      typeof raw.lastCategoriesSyncMs === 'number' ? raw.lastCategoriesSyncMs : null,
    entries,
    active,
    morningNotes,
    dayGoals: backfillMissingSeriesGroups(dayGoals),
    goalGroupColors,
    routines,
    dismissedRoutineSteps,
    morningReminders,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : 0,
  };
}

function loadLocalState(): TrackerState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return migrateTrackerState(JSON.parse(raw) as Partial<TrackerState>);
  } catch {
    return createDefaultState();
  }
}

function saveLocalState(state: TrackerState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota issues */
  }
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `te_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `te_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function buildEntriesAcrossMidnight(params: {
  startMs: number;
  endMs: number;
  category: string;
  task: string;
  notes: string;
  nowMs: number;
}): TimeEntry[] {
  const { startMs, endMs, category, task, notes, nowMs } = params;
  if (endMs <= startMs) return [];

  const result: TimeEntry[] = [];
  let cursor = startMs;

  while (cursor < endMs) {
    const cursorDate = new Date(cursor);
    const nextMidnight = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();

    const segEnd = Math.min(endMs, nextMidnight);
    result.push({
      id: makeId(),
      date: getLocalDateIso(cursor),
      startMs: cursor,
      endMs: segEnd,
      category,
      task,
      notes,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    cursor = segEnd;
  }

  return result;
}

export function startTimerTransition(
  prev: TrackerState,
  input: { category?: string; task?: string; notes?: string; nowMs?: number }
): TrackerState {
  const nowMs = input.nowMs ?? Date.now();
  const fallbackCategory = prev.categories[0] || 'School';
  const chosenCategory = (
    input.category?.trim() ||
    (prev.active.mode === 'negative' ? prev.active.draftCategory : '') ||
    fallbackCategory
  ).trim();
  const chosenTask =
    input.task !== undefined
      ? input.task
      : prev.active.mode === 'negative'
      ? prev.active.draftTask
      : '';
  const chosenNotes =
    input.notes !== undefined
      ? input.notes
      : prev.active.mode === 'negative'
      ? prev.active.draftNotes
      : '';

  // Anchor startMs to stoppedAtMs when coming from red negative transition mode -> zero gaps!
  const startMs = prev.active.mode === 'negative' ? prev.active.stoppedAtMs : nowMs;

  return {
    ...prev,
    active: {
      mode: 'running',
      startedAtMs: startMs,
      category: chosenCategory,
      task: chosenTask,
      notes: chosenNotes,
    },
    updatedAtMs: nowMs,
  };
}

export function stopTimerTransition(
  prev: TrackerState,
  nowMs: number = Date.now()
): { nextState: TrackerState; addedEntries: TimeEntry[] } {
  if (prev.active.mode !== 'running') {
    return { nextState: prev, addedEntries: [] };
  }

  const endMs = Math.max(nowMs, prev.active.startedAtMs + 1000);
  const addedEntries = buildEntriesAcrossMidnight({
    startMs: prev.active.startedAtMs,
    endMs,
    category: prev.active.category,
    task: prev.active.task.trim(),
    notes: prev.active.notes.trim(),
    nowMs,
  });

  return {
    nextState: {
      ...prev,
      entries: [...prev.entries, ...addedEntries],
      active: {
        mode: 'negative',
        stoppedAtMs: endMs,
        draftCategory: prev.active.category,
        draftTask: '',
        draftNotes: '',
      },
      updatedAtMs: nowMs,
    },
    addedEntries,
  };
}

export function adjustActiveBoundaryTransition(
  prev: TrackerState,
  input: {
    newBoundaryMs: number;
    adjustPreviousEntryId?: string | null;
    nowMs?: number;
  }
): { nextState: TrackerState; affectedDates: string[] } {
  if (prev.active.mode === 'idle') {
    return { nextState: prev, affectedDates: [] };
  }

  const nowMs = input.nowMs ?? Date.now();
  const clampedBoundaryMs = Math.min(Math.round(input.newBoundaryMs), nowMs);
  const affectedDates = new Set<string>([
    getLocalDateIso(nowMs),
    getLocalDateIso(clampedBoundaryMs),
  ]);

  let nextEntries = prev.entries;
  if (input.adjustPreviousEntryId) {
    const prevIdx = prev.entries.findIndex((e) => e.id === input.adjustPreviousEntryId);
    if (prevIdx !== -1) {
      const target = prev.entries[prevIdx];
      if (clampedBoundaryMs <= target.startMs + 1000) {
        return { nextState: prev, affectedDates: [] };
      }
      affectedDates.add(target.date);
      const startIso = getLocalDateIso(target.startMs);
      const endIso = getLocalDateIso(clampedBoundaryMs - 1);
      if (startIso === endIso) {
        nextEntries = prev.entries.map((entry) =>
          entry.id === target.id
            ? {
                ...entry,
                endMs: clampedBoundaryMs,
                updatedAtMs: nowMs,
              }
            : entry
        );
      } else {
        const splitEntries = buildEntriesAcrossMidnight({
          startMs: target.startMs,
          endMs: clampedBoundaryMs,
          category: target.category,
          task: target.task,
          notes: target.notes,
          nowMs,
        });
        for (const seg of splitEntries) {
          affectedDates.add(seg.date);
        }
        nextEntries = [
          ...prev.entries.slice(0, prevIdx),
          ...splitEntries,
          ...prev.entries.slice(prevIdx + 1),
        ];
      }
    }
  }

  const nextActive: ActiveSession =
    prev.active.mode === 'running'
      ? {
          ...prev.active,
          startedAtMs: clampedBoundaryMs,
        }
      : {
          ...prev.active,
          stoppedAtMs: clampedBoundaryMs,
        };

  return {
    nextState: {
      ...prev,
      entries: nextEntries,
      active: nextActive,
      updatedAtMs: nowMs,
    },
    affectedDates: Array.from(affectedDates),
  };
}

interface ScheduleGoalItemPayload {
  dateIso: string;
  goalId: string;
  notifyAt: string;
  notifyToken: string;
  fireAtMs: number;
}

async function scheduleGoalNotificationsOnServer(
  items: ScheduleGoalItemPayload[]
): Promise<void> {
  const now = Date.now();
  const futureItems = items.filter((item) => item.fireAtMs > now - 30_000);
  if (futureItems.length === 0) return;
  try {
    await fetch('/api/push/schedule-goal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: futureItems }),
    });
  } catch {
    /* ignore offline scheduling fallback */
  }
}

export function useTrackerStore() {
  const [state, setState] = useState<TrackerState>(() => loadLocalState());
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [sheetsAuth, setSheetsAuth] = useState<SheetsAuthStatus>({
    connected: false,
    email: null,
    hasClientCreds: true,
  });
  const [sheetSyncStatus, setSheetSyncStatus] = useState<SheetSyncStatus>('idle');
  const [sheetSyncError, setSheetSyncError] = useState<string | null>(null);
  const [lastDataSyncMs, setLastDataSyncMs] = useState<number | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const authRef = useRef(sheetsAuth);
  authRef.current = sheetsAuth;
  const lastCatFetchMsRef = useRef(0);
  const lastCloudPullMsRef = useRef(0);
  const pushTimerRef = useRef<number | null>(null);
  const sheetSyncTimersRef = useRef<Record<string, number>>({});

  const pushToCloud = useCallback(async (snapshot: TrackerState) => {
    try {
      const resp = await fetch('/api/timelog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: snapshot }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; state?: Partial<TrackerState> };
      if (
        data.ok &&
        data.state &&
        (data.state.updatedAtMs ?? 0) > stateRef.current.updatedAtMs
      ) {
        const migrated = migrateTrackerState(data.state);
        stateRef.current = migrated;
        saveLocalState(migrated);
        setState(migrated);
      }
    } catch {
      // Offline / local dev fallback
    }
  }, []);

  const pullFromCloud = useCallback(async () => {
    lastCloudPullMsRef.current = Date.now();
    try {
      const resp = await fetch('/api/timelog', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; state?: Partial<TrackerState> | null };
      if (data.ok && data.state) {
        const migratedRemote = migrateTrackerState(data.state);
        if (migratedRemote.updatedAtMs > stateRef.current.updatedAtMs) {
          stateRef.current = migratedRemote;
          saveLocalState(migratedRemote);
          setState(migratedRemote);
        }
      }
    } catch {
      /* offline */
    }
  }, []);

  const updateState = useCallback(
    (updater: (prev: TrackerState) => TrackerState, immediatePush = false) => {
      const prev = stateRef.current;
      const next = updater(prev);
      if (next === prev) return;
      stateRef.current = next;
      saveLocalState(next);
      setState(next);

      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      if (immediatePush) {
        void pushToCloud(next);
      } else {
        pushTimerRef.current = window.setTimeout(() => {
          pushTimerRef.current = null;
          void pushToCloud(stateRef.current);
        }, 800);
      }
    },
    [pushToCloud]
  );

  const refreshCategories = useCallback(
    async (
      overrideUrl?: string,
      opts?: { silentAuthError?: boolean }
    ): Promise<{ ok: boolean; error?: string; count?: number; needsAuth?: boolean }> => {
      const urlToLoad = (
        overrideUrl ??
        stateRef.current.sheetUrl ??
        DEFAULT_CATEGORIES_SHEET_URL
      ).trim();
      if (!urlToLoad) {
        return { ok: false, error: 'Paste a Google Sheet URL first.' };
      }

      lastCatFetchMsRef.current = Date.now();
      setCategoriesLoading(true);
      setCategoriesError(null);
      try {
        const resp = await fetch(
          `/api/categories?sheetUrl=${encodeURIComponent(urlToLoad)}`
        );
        const data = (await resp.json()) as {
          ok?: boolean;
          categories?: string[];
          error?: string;
          needsAuth?: boolean;
        };

        if (
          !resp.ok ||
          !data.ok ||
          !Array.isArray(data.categories) ||
          data.categories.length === 0
        ) {
          const msg = data.error || 'Could not load categories from Google Sheet.';
          if (!(opts?.silentAuthError && data.needsAuth)) {
            setCategoriesError(msg);
          }
          return { ok: false, error: msg, needsAuth: data.needsAuth };
        }

        const loaded = data.categories;
        const nowMs = Date.now();
        const prev = stateRef.current;
        const sameCats =
          prev.sheetUrl === urlToLoad &&
          loaded.length === prev.categories.length &&
          loaded.every((c, i) => c === prev.categories[i]);

        if (sameCats) {
          const syncedOnly: TrackerState = {
            ...prev,
            lastCategoriesSyncMs: nowMs,
          };
          stateRef.current = syncedOnly;
          saveLocalState(syncedOnly);
          setState(syncedOnly);
        } else {
          let nextActive = prev.active;
          if (
            prev.active.mode === 'negative' &&
            !loaded.includes(prev.active.draftCategory)
          ) {
            nextActive = { ...prev.active, draftCategory: loaded[0] };
          }
          const updated: TrackerState = {
            ...prev,
            sheetUrl: urlToLoad,
            categories: loaded,
            lastCategoriesSyncMs: nowMs,
            active: nextActive,
          };
          stateRef.current = updated;
          saveLocalState(updated);
          setState(updated);
          if (!opts?.silentAuthError) {
            await pullFromCloud();
            const fresh = stateRef.current;
            const withCats: TrackerState = {
              ...fresh,
              sheetUrl: urlToLoad,
              categories: loaded,
              lastCategoriesSyncMs: nowMs,
              updatedAtMs: Math.max(nowMs, (fresh.updatedAtMs || 0) + 1),
            };
            stateRef.current = withCats;
            saveLocalState(withCats);
            setState(withCats);
            void pushToCloud(withCats);
          }
        }

        return { ok: true, count: loaded.length };
      } catch {
        const msg = 'Could not reach the Google Sheet categories endpoint.';
        if (!opts?.silentAuthError) {
          setCategoriesError(msg);
        }
        return { ok: false, error: msg };
      } finally {
        setCategoriesLoading(false);
      }
    },
    [pullFromCloud, pushToCloud]
  );

  const syncDateToDataSheet = useCallback(
    async (
      dateIso: string,
      entriesOverride?: TimeEntry[],
      dataSheetUrlOverride?: string,
      stateOverride?: TrackerState
    ): Promise<{ ok: boolean; error?: string; createdTab?: boolean; rowCount?: number }> => {
      const snap = stateOverride ?? stateRef.current;
      const allEntries = entriesOverride ?? snap.entries;
      const dayEntries = allEntries
        .filter((e) => e.date === dateIso)
        .sort((a, b) => a.startMs - b.startMs);

      const rows = dayEntries.map((e) => ({
        startTime: formatShortTime(e.startMs),
        endTime: formatShortTime(e.endMs),
        duration: formatDurationBrief(Math.max(0, e.endMs - e.startMs)),
        category: e.category,
        task: e.task || '',
        notes: e.notes || '',
      }));

      const todayIso = getLocalDateIso();
      if (dateIso === todayIso && snap.active.mode === 'running') {
        rows.push({
          startTime: formatShortTime(snap.active.startedAtMs),
          endTime: 'Live',
          duration: 'In progress',
          category: snap.active.category,
          task: snap.active.task || '',
          notes: snap.active.notes || '',
        });
      }

      const goals = (snap.dayGoals[dateIso] || []).map((g) => ({
        text: g.group ? `[${g.group}] ${g.text}` : g.text,
        done: g.done,
        repeat: formatGoalRepeatForSheet(g.recurrence),
      }));

      setSheetSyncStatus('syncing');
      setSheetSyncError(null);
      try {
        const resp = await fetch('/api/sheets-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: dateIso,
            entries: rows,
            goals,
            dataSheetUrl: (
              dataSheetUrlOverride ??
              snap.dataSheetUrl ??
              DEFAULT_DATA_SHEET_URL
            ).trim(),
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          needsAuth?: boolean;
          error?: string;
          createdTab?: boolean;
          rowCount?: number;
        };

        if (!resp.ok || !data.ok) {
          if (data.needsAuth) {
            setSheetSyncStatus('needs-auth');
            setSheetsAuth((prev) => ({ ...prev, connected: false }));
          } else {
            setSheetSyncStatus('error');
          }
          const msg = data.error || 'Google Sheet sync failed.';
          setSheetSyncError(msg);
          return { ok: false, error: msg };
        }

        setSheetSyncStatus('synced');
        setLastDataSyncMs(Date.now());
        return {
          ok: true,
          createdTab: data.createdTab,
          rowCount: data.rowCount,
        };
      } catch {
        const msg = 'Could not reach /api/sheets-sync.';
        setSheetSyncStatus('error');
        setSheetSyncError(msg);
        return { ok: false, error: msg };
      }
    },
    []
  );

  const scheduleSheetSync = useCallback(
    (dateIso: string, delayMs = 0) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      if (!authRef.current.connected) return;
      const existingTimer = sheetSyncTimersRef.current[dateIso];
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        delete sheetSyncTimersRef.current[dateIso];
      }
      if (delayMs <= 0) {
        void syncDateToDataSheet(dateIso);
        return;
      }
      sheetSyncTimersRef.current[dateIso] = window.setTimeout(() => {
        delete sheetSyncTimersRef.current[dateIso];
        void syncDateToDataSheet(dateIso);
      }, delayMs);
    },
    [syncDateToDataSheet]
  );

  // Boot: check URL OAuth flags, load remote timelog, check Google Sheets auth status,
  // pull latest categories consistently, and sync today (or all pending dates if just connected).
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      let justConnected = false;
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        if (url.searchParams.get('sheetsConnected') === '1') {
          justConnected = true;
          url.searchParams.delete('sheetsConnected');
          window.history.replaceState({}, '', url.pathname + url.search);
        }
        const errParam = url.searchParams.get('sheetsError');
        if (errParam) {
          setSheetSyncStatus('error');
          setSheetSyncError(`Google sign-in failed: ${errParam}`);
          url.searchParams.delete('sheetsError');
          window.history.replaceState({}, '', url.pathname + url.search);
        }
      }

      // 1. Hydrate cloud timelog
      try {
        const resp = await fetch('/api/timelog');
        if (resp.ok) {
          const data = (await resp.json()) as { ok?: boolean; state?: Partial<TrackerState> | null };
          if (!cancelled && data.ok && data.state) {
            const migratedRemote = migrateTrackerState(data.state);
            if (migratedRemote.updatedAtMs > stateRef.current.updatedAtMs) {
              stateRef.current = migratedRemote;
              saveLocalState(migratedRemote);
              setState(migratedRemote);
            } else if (stateRef.current.updatedAtMs > migratedRemote.updatedAtMs) {
              void pushToCloud(stateRef.current);
            }
          }
        }
      } catch {
        /* local only */
      }

      if (cancelled) return;

      // 2. Check Google Sheets OAuth status
      let isConnected = false;
      try {
        const authResp = await fetch('/api/sheets-sync');
        if (authResp.ok) {
          const authData = (await authResp.json()) as {
            ok?: boolean;
            connected?: boolean;
            email?: string | null;
            hasClientCreds?: boolean;
          };
          if (!cancelled && authData.ok) {
            isConnected = Boolean(authData.connected);
            authRef.current = {
              connected: isConnected,
              email: authData.email ?? null,
              hasClientCreds: authData.hasClientCreds ?? true,
            };
            setSheetsAuth(authRef.current);
            if (!isConnected) {
              setSheetSyncStatus('needs-auth');
            }
          }
        }
      } catch {
        /* offline */
      }

      if (cancelled) return;

      // 3. Consistently pull categories from Intution Categories (silently)
      await refreshCategories(stateRef.current.sheetUrl, {
        silentAuthError: true,
      });

      // 3b. Auto-materialize active ongoing routines through next Sunday
      if (!cancelled) {
        const cur = stateRef.current;
        if (cur.routines.length > 0) {
          const nowMs = Date.now();
          const todayIso = getLocalDateIso(nowMs);
          const toIso = getNextSundayIso(todayIso);
          const prunedDismissed = pruneDismissedRoutineSteps(cur.dismissedRoutineSteps, todayIso);
          const mat = materializeRoutinesIntoGoals({
            dayGoals: cur.dayGoals,
            routines: cur.routines,
            dismissedRoutineSteps: prunedDismissed,
            fromDateIso: todayIso,
            toDateIso: toIso,
            nowMs,
          });
          if (mat.changed) {
            const nextState: TrackerState = {
              ...cur,
              dayGoals: mat.dayGoals,
              dismissedRoutineSteps: prunedDismissed,
              updatedAtMs: Math.max(nowMs, (cur.updatedAtMs || 0) + 1),
            };
            stateRef.current = nextState;
            saveLocalState(nextState);
            setState(nextState);
            const pushP = pushToCloud(nextState);
            const toSchedule: ScheduleGoalItemPayload[] = [];
            for (const d of mat.affectedDates) {
              for (const g of mat.dayGoals[d] || []) {
                if (g.routineId && g.notifyAt && g.notifyToken && !g.done) {
                  toSchedule.push({
                    dateIso: d,
                    goalId: g.id,
                    notifyAt: g.notifyAt,
                    notifyToken: g.notifyToken,
                    fireAtMs: computeLocalFireAtMs(d, g.notifyAt),
                  });
                }
              }
            }
            if (toSchedule.length > 0) {
              void pushP.then(() => scheduleGoalNotificationsOnServer(toSchedule));
            }
          }
        }
      }

      // 4. Sync today's data (and backfill all dates with entries/goals if just connected)
      const snap = stateRef.current;
      const today = getLocalDateIso();
      if (!cancelled && isConnected) {
        if (justConnected) {
          const allDates = new Set<string>([
            ...snap.entries.map((e) => e.date),
            ...Object.keys(snap.dayGoals),
          ]);
          if (snap.active.mode === 'running') {
            allDates.add(today);
          }
          for (const d of Array.from(allDates).sort()) {
            if (cancelled) break;
            await syncDateToDataSheet(d, snap.entries, snap.dataSheetUrl, snap);
          }
        } else if (
          snap.entries.some((e) => e.date === today) ||
          (snap.dayGoals[today]?.length ?? 0) > 0 ||
          snap.active.mode === 'running'
        ) {
          await syncDateToDataSheet(today, snap.entries, snap.dataSheetUrl, snap);
        }
      }
    };

    void boot();
    return () => {
      cancelled = true;
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
      }
      for (const id of Object.values(sheetSyncTimersRef.current)) {
        window.clearTimeout(id);
      }
      sheetSyncTimersRef.current = {};
    };
  }, [pushToCloud, refreshCategories, syncDateToDataSheet]);

  // Re-pull cloud state and categories on tab focus / visibility restore
  useEffect(() => {
    const quietRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastCloudPullMsRef.current >= 5_000) {
        void pullFromCloud();
      }
      if (!authRef.current.connected) return;
      if (Date.now() - lastCatFetchMsRef.current < 60_000) return;
      void refreshCategories(stateRef.current.sheetUrl, { silentAuthError: true });
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pullFromCloud();
        if (authRef.current.connected) {
          void refreshCategories(stateRef.current.sheetUrl, { silentAuthError: true });
        }
      }
    }, 120_000);

    document.addEventListener('visibilitychange', quietRefresh);
    window.addEventListener('focus', quietRefresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', quietRefresh);
      window.removeEventListener('focus', quietRefresh);
    };
  }, [pullFromCloud, refreshCategories]);

  const startTimer = useCallback(
    (category: string, task: string, notes: string) => {
      updateState(
        (prev) => startTimerTransition(prev, { category, task, notes }),
        true
      );
      scheduleSheetSync(getLocalDateIso(), 0);
    },
    [scheduleSheetSync, updateState]
  );

  const stopTimer = useCallback(() => {
    const nowMs = Date.now();
    const { nextState, addedEntries } = stopTimerTransition(stateRef.current, nowMs);
    if (nextState === stateRef.current) return;

    stateRef.current = nextState;
    saveLocalState(nextState);
    setState(nextState);
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    void pushToCloud(nextState);

    if (authRef.current.connected) {
      const affectedDates = new Set<string>(addedEntries.map((e) => e.date));
      affectedDates.add(getLocalDateIso(nowMs));
      for (const d of affectedDates) {
        scheduleSheetSync(d, 0);
      }
    }
  }, [pushToCloud, scheduleSheetSync]);

  const updateActiveFields = useCallback(
    (patch: { category?: string; task?: string; notes?: string }) => {
      const nowMs = Date.now();
      let wasRunning = false;
      updateState((prev) => {
        if (prev.active.mode === 'running') {
          wasRunning = true;
          return {
            ...prev,
            active: {
              ...prev.active,
              category: patch.category ?? prev.active.category,
              task: patch.task ?? prev.active.task,
              notes: patch.notes ?? prev.active.notes,
            },
            updatedAtMs: nowMs,
          };
        }
        if (prev.active.mode === 'negative') {
          return {
            ...prev,
            active: {
              ...prev.active,
              draftCategory: patch.category ?? prev.active.draftCategory,
              draftTask: patch.task ?? prev.active.draftTask,
              draftNotes: patch.notes ?? prev.active.draftNotes,
            },
            updatedAtMs: nowMs,
          };
        }
        return prev;
      });
      if (wasRunning) {
        scheduleSheetSync(getLocalDateIso(nowMs), 350);
      }
    },
    [scheduleSheetSync, updateState]
  );

  const resetNegativeToIdle = useCallback(() => {
    updateState((prev) => {
      if (prev.active.mode !== 'negative') return prev;
      return {
        ...prev,
        active: { mode: 'idle' },
        updatedAtMs: Date.now(),
      };
    }, true);
  }, [updateState]);

  const adjustActiveBoundary = useCallback(
    (newBoundaryMs: number, adjustPreviousEntryId?: string | null) => {
      const nowMs = Date.now();
      const { nextState, affectedDates } = adjustActiveBoundaryTransition(
        stateRef.current,
        {
          newBoundaryMs,
          adjustPreviousEntryId,
          nowMs,
        }
      );
      if (nextState === stateRef.current) return;

      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of affectedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const updateEntry = useCallback(
    (
      entryId: string,
      patch: {
        category?: string;
        task?: string;
        notes?: string;
        startMs?: number;
        endMs?: number;
      }
    ) => {
      const nowMs = Date.now();
      const target = stateRef.current.entries.find((e) => e.id === entryId);
      if (!target) return;

      const nextStartMs =
        patch.startMs !== undefined ? Math.round(patch.startMs) : target.startMs;
      const nextEndMs =
        patch.endMs !== undefined ? Math.round(patch.endMs) : target.endMs;
      if (nextEndMs <= nextStartMs) return;

      const nextDate = getLocalDateIso(nextStartMs);
      const nextEntries = stateRef.current.entries.map((entry) =>
        entry.id === entryId
          ? {
              ...entry,
              date: nextDate,
              startMs: nextStartMs,
              endMs: nextEndMs,
              category: patch.category !== undefined ? patch.category : entry.category,
              task: patch.task !== undefined ? patch.task : entry.task,
              notes: patch.notes !== undefined ? patch.notes : entry.notes,
              updatedAtMs: nowMs,
            }
          : entry
      );
      const nextState: TrackerState = {
        ...stateRef.current,
        entries: nextEntries,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      void pushToCloud(nextState);

      const affectedDates = new Set<string>([target.date, nextDate]);
      for (const d of affectedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const deleteEntry = useCallback(
    (entryId: string) => {
      const nowMs = Date.now();
      const target = stateRef.current.entries.find((e) => e.id === entryId);
      const nextEntries = stateRef.current.entries.filter((entry) => entry.id !== entryId);
      const nextState: TrackerState = {
        ...stateRef.current,
        entries: nextEntries,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      void pushToCloud(nextState);

      if (target) {
        scheduleSheetSync(target.date, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const setMorningNote = useCallback(
    (dateIso: string, text: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const nowMs = Date.now();
      updateState((prev) => ({
        ...prev,
        morningNotes: {
          ...prev.morningNotes,
          [dateIso]: text,
        },
        updatedAtMs: nowMs,
      }));
    },
    [updateState]
  );

  const addDayGoals = useCallback(
    (
      dateIso: string,
      inputs: Array<string | { text: string; group?: string }>
    ) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const cleaned = inputs
        .map((item) =>
          typeof item === 'string'
            ? { text: item.trim(), group: undefined }
            : {
                text: String(item.text || '').trim(),
                group:
                  typeof item.group === 'string' && item.group.trim()
                    ? item.group.trim()
                    : undefined,
              }
        )
        .filter((item) => item.text.length > 0);
      if (cleaned.length === 0) return;
      const nowMs = Date.now();
      updateState(
        (prev) => {
          const existing = prev.dayGoals[dateIso] || [];
          const added: DayGoalItem[] = cleaned.map((item, idx) => ({
            id: makeGoalId(),
            text: item.text,
            done: false,
            ...(item.group ? { group: item.group } : {}),
            createdAtMs: nowMs + idx,
          }));
          return {
            ...prev,
            dayGoals: {
              ...prev.dayGoals,
              [dateIso]: [...existing, ...added],
            },
            updatedAtMs: nowMs,
          };
        },
        true
      );
      scheduleSheetSync(dateIso, 0);
    },
    [scheduleSheetSync, updateState]
  );

  const toggleDayGoal = useCallback(
    (dateIso: string, goalId: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const nowMs = Date.now();
      updateState(
        (prev) => {
          const list = prev.dayGoals[dateIso] || [];
          return {
            ...prev,
            dayGoals: {
              ...prev.dayGoals,
              [dateIso]: list.map((g) =>
                g.id === goalId ? { ...g, done: !g.done } : g
              ),
            },
            updatedAtMs: nowMs,
          };
        },
        true
      );
      scheduleSheetSync(dateIso, 0);
    },
    [scheduleSheetSync, updateState]
  );

  const updateDayGoalText = useCallback(
    (dateIso: string, goalId: string, text: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      const nowMs = Date.now();
      updateState(
        (prev) => {
          const list = prev.dayGoals[dateIso] || [];
          return {
            ...prev,
            dayGoals: {
              ...prev.dayGoals,
              [dateIso]: list.map((g) =>
                g.id === goalId ? { ...g, text: trimmed } : g
              ),
            },
            updatedAtMs: nowMs,
          };
        },
        true
      );
      scheduleSheetSync(dateIso, 0);
    },
    [scheduleSheetSync, updateState]
  );

  const deleteDayGoal = useCallback(
    (dateIso: string, goalId: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const nowMs = Date.now();
      updateState(
        (prev) => {
          const existingList = prev.dayGoals[dateIso] || [];
          const removedGoal = existingList.find((g) => g.id === goalId);
          const filtered = existingList.filter((g) => g.id !== goalId);
          const nextMap = { ...prev.dayGoals };
          if (filtered.length > 0) {
            nextMap[dateIso] = filtered;
          } else {
            delete nextMap[dateIso];
          }
          let nextDismissed = prev.dismissedRoutineSteps;
          if (removedGoal?.routineId && removedGoal.routineStepId) {
            const key = makeRoutineDismissKey(
              removedGoal.routineId,
              removedGoal.routineStepId
            );
            const prevKeys = prev.dismissedRoutineSteps[dateIso] || [];
            if (!prevKeys.includes(key)) {
              nextDismissed = {
                ...prev.dismissedRoutineSteps,
                [dateIso]: [...prevKeys, key],
              };
            }
          }
          return {
            ...prev,
            dayGoals: nextMap,
            dismissedRoutineSteps: nextDismissed,
            updatedAtMs: nowMs,
          };
        },
        true
      );
      scheduleSheetSync(dateIso, 0);
    },
    [scheduleSheetSync, updateState]
  );

  const reconcileRoutinesAndPersist = useCallback(
    (
      nextRoutines: RoutineTemplate[],
      opts?: {
        baseDayGoals?: Record<string, DayGoalItem[]>;
        baseDismissed?: Record<string, string[]>;
        fromDateIso?: string;
        toDateIso?: string;
      }
    ) => {
      const nowMs = Date.now();
      const todayIso = getLocalDateIso(nowMs);
      const fromDateIso = opts?.fromDateIso ?? todayIso;
      const toDateIso = opts?.toDateIso ?? getNextSundayIso(todayIso);
      const prev = stateRef.current;
      const prunedDismissed = pruneDismissedRoutineSteps(
        opts?.baseDismissed ?? prev.dismissedRoutineSteps,
        todayIso
      );

      const mat = materializeRoutinesIntoGoals({
        dayGoals: opts?.baseDayGoals ?? prev.dayGoals,
        routines: nextRoutines,
        dismissedRoutineSteps: prunedDismissed,
        fromDateIso,
        toDateIso,
        nowMs,
      });

      const nextState: TrackerState = {
        ...prev,
        routines: nextRoutines,
        dayGoals: mat.dayGoals,
        dismissedRoutineSteps: prunedDismissed,
        updatedAtMs: Math.max(nowMs, (prev.updatedAtMs || 0) + 1),
      };

      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      const pushPromise = pushToCloud(nextState);

      const toSchedule: ScheduleGoalItemPayload[] = [];
      for (const d of mat.affectedDates) {
        scheduleSheetSync(d, 0);
        for (const g of mat.dayGoals[d] || []) {
          if (g.routineId && g.notifyAt && g.notifyToken && !g.done) {
            toSchedule.push({
              dateIso: d,
              goalId: g.id,
              notifyAt: g.notifyAt,
              notifyToken: g.notifyToken,
              fireAtMs: computeLocalFireAtMs(d, g.notifyAt),
            });
          }
        }
      }
      if (toSchedule.length > 0) {
        void pushPromise.then(() => scheduleGoalNotificationsOnServer(toSchedule));
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const upsertRoutine = useCallback(
    (input: {
      id?: string;
      name: string;
      schedule: RoutineSchedule;
      steps: Array<{ id?: string; text: string; notifyAt?: string }>;
      enabled?: boolean;
      linkExistingDateIso?: string;
    }) => {
      const cleanName = input.name.trim();
      const cleanedSteps: RoutineStep[] = input.steps
        .map((s) => ({
          id: s.id && s.id.trim() ? s.id.trim() : makeRoutineStepId(),
          text: s.text.trim(),
          notifyAt:
            s.notifyAt && /^\d{2}:\d{2}$/.test(s.notifyAt) ? s.notifyAt : undefined,
        }))
        .filter((s) => s.text.length > 0);
      if (!cleanName || cleanedSteps.length === 0) return;

      const schedule: RoutineSchedule =
        input.schedule.kind === 'custom-days'
          ? {
              kind: 'custom-days',
              days: Array.from(
                new Set(
                  input.schedule.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
                )
              ).sort((a, b) => a - b),
            }
          : { kind: 'daily' };
      if (schedule.kind === 'custom-days' && schedule.days.length === 0) return;

      const nowMs = Date.now();
      const todayIso = getLocalDateIso(nowMs);
      const prev = stateRef.current;
      const existing = input.id ? prev.routines.find((r) => r.id === input.id) : undefined;
      const routineId = existing?.id || makeRoutineId();

      const nextRoutine: RoutineTemplate = {
        id: routineId,
        name: cleanName,
        schedule,
        steps: cleanedSteps,
        enabled: input.enabled ?? existing?.enabled ?? true,
        startDateIso: existing?.startDateIso || todayIso,
        createdAtMs: existing?.createdAtMs || nowMs,
        updatedAtMs: nowMs,
      };

      const nextRoutines = existing
        ? prev.routines.map((r) => (r.id === routineId ? nextRoutine : r))
        : [...prev.routines, nextRoutine];

      // If converting an existing folder on a date into a routine, link those goals in-place to avoid duplicates
      let baseDayGoals = prev.dayGoals;
      const linkDate = input.linkExistingDateIso;
      if (linkDate && prev.dayGoals[linkDate]) {
        const lowerName = cleanName.toLowerCase();
        const usedStepIds = new Set<string>();
        let linkedAny = false;
        const mappedList = prev.dayGoals[linkDate].map((g) => {
          if (g.routineId || (g.group || '').trim().toLowerCase() !== lowerName) {
            return g;
          }
          const matchedStep = cleanedSteps.find(
            (s) =>
              !usedStepIds.has(s.id) &&
              s.text.toLowerCase() === g.text.trim().toLowerCase()
          );
          if (!matchedStep) return g;
          usedStepIds.add(matchedStep.id);
          linkedAny = true;
          return {
            ...g,
            routineId,
            routineStepId: matchedStep.id,
          };
        });
        if (linkedAny) {
          baseDayGoals = {
            ...prev.dayGoals,
            [linkDate]: mappedList,
          };
        }
      }

      reconcileRoutinesAndPersist(nextRoutines, { baseDayGoals });
    },
    [reconcileRoutinesAndPersist]
  );

  const toggleRoutineEnabled = useCallback(
    (routineId: string) => {
      const prev = stateRef.current;
      if (!prev.routines.some((r) => r.id === routineId)) return;
      const nowMs = Date.now();
      const nextRoutines = prev.routines.map((r) =>
        r.id === routineId ? { ...r, enabled: !r.enabled, updatedAtMs: nowMs } : r
      );
      reconcileRoutinesAndPersist(nextRoutines);
    },
    [reconcileRoutinesAndPersist]
  );

  const deleteRoutine = useCallback(
    (routineId: string) => {
      const prev = stateRef.current;
      if (!prev.routines.some((r) => r.id === routineId)) return;
      const nextRoutines = prev.routines.filter((r) => r.id !== routineId);
      reconcileRoutinesAndPersist(nextRoutines);
    },
    [reconcileRoutinesAndPersist]
  );

  const ensureRoutinesForDate = useCallback(
    (dateIso: string) => {
      const prev = stateRef.current;
      if (prev.routines.length === 0) return;
      const todayIso = getLocalDateIso();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || dateIso < todayIso) return;
      const toIso = getNextSundayIso(dateIso > todayIso ? dateIso : todayIso);
      const mat = materializeRoutinesIntoGoals({
        dayGoals: prev.dayGoals,
        routines: prev.routines,
        dismissedRoutineSteps: prev.dismissedRoutineSteps,
        fromDateIso: todayIso,
        toDateIso: toIso,
        nowMs: Date.now(),
      });
      if (mat.changed) {
        reconcileRoutinesAndPersist(prev.routines, {
          fromDateIso: todayIso,
          toDateIso: toIso,
        });
      }
    },
    [reconcileRoutinesAndPersist]
  );

  const archiveMissedDayGoal = useCallback(
    (sourceDateIso: string, goalId: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDateIso)) return;
      const nowMs = Date.now();
      updateState(
        (prev) => {
          const list = prev.dayGoals[sourceDateIso] || [];
          if (!list.some((g) => g.id === goalId)) return prev;
          return {
            ...prev,
            dayGoals: {
              ...prev.dayGoals,
              [sourceDateIso]: list.map((g) =>
                g.id === goalId ? { ...g, archivedFromMissed: true } : g
              ),
            },
            updatedAtMs: nowMs,
          };
        },
        true
      );
    },
    [updateState]
  );

  const carryForwardDayGoal = useCallback(
    (sourceDateIso: string, goalId: string, targetDateIso: string) => {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(sourceDateIso) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(targetDateIso)
      ) {
        return;
      }
      const nowMs = Date.now();
      let carried = false;
      updateState(
        (prev) => {
          const sourceList = prev.dayGoals[sourceDateIso] || [];
          const sourceGoal = sourceList.find((g) => g.id === goalId);
          if (!sourceGoal) return prev;
          carried = true;

          const updatedSource = sourceList.map((g) =>
            g.id === goalId ? { ...g, archivedFromMissed: true } : g
          );
          const existingTarget = prev.dayGoals[targetDateIso] || [];
          const newGoal: DayGoalItem = {
            id: makeGoalId(),
            text: sourceGoal.text,
            done: false,
            ...(sourceGoal.group ? { group: sourceGoal.group } : {}),
            createdAtMs: nowMs,
          };

          return {
            ...prev,
            dayGoals: {
              ...prev.dayGoals,
              [sourceDateIso]: updatedSource,
              [targetDateIso]:
                sourceDateIso === targetDateIso
                  ? [...updatedSource, newGoal]
                  : [...existingTarget, newGoal],
            },
            updatedAtMs: nowMs,
          };
        },
        true
      );
      if (carried) {
        scheduleSheetSync(targetDateIso, 0);
      }
    },
    [scheduleSheetSync, updateState]
  );

  const setDayGoalRecurrence = useCallback(
    (dateIso: string, goalId: string, recurrence: GoalRecurrence) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const prevGoals = stateRef.current.dayGoals;
      const nowMs = Date.now();
      const todayIso = getLocalDateIso(nowMs);
      const sourceGoal = (prevGoals[dateIso] || []).find((g) => g.id === goalId);
      const nextGoals = applyGoalRecurrenceToMap(
        prevGoals,
        dateIso,
        goalId,
        recurrence,
        nowMs,
        todayIso
      );
      const nextState: TrackerState = {
        ...stateRef.current,
        dayGoals: nextGoals,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      const pushPromise = pushToCloud(nextState);

      if (sourceGoal?.notifyAt && sourceGoal.notifyToken) {
        const updatedGoal = (nextGoals[dateIso] || []).find((g) => g.id === goalId);
        const seriesId = updatedGoal?.seriesId;
        const toSchedule: ScheduleGoalItemPayload[] = [];
        for (const [d, list] of Object.entries(nextGoals)) {
          if (d < todayIso && d !== dateIso) continue;
          for (const item of list) {
            const matches =
              (d === dateIso && item.id === goalId) ||
              Boolean(seriesId && item.seriesId === seriesId);
            if (matches && item.notifyAt && item.notifyToken) {
              toSchedule.push({
                dateIso: d,
                goalId: item.id,
                notifyAt: item.notifyAt,
                notifyToken: item.notifyToken,
                fireAtMs: computeLocalFireAtMs(d, item.notifyAt),
              });
            }
          }
        }
        if (toSchedule.length > 0) {
          void pushPromise.then(() => scheduleGoalNotificationsOnServer(toSchedule));
        }
      } else {
        void pushPromise;
      }

      const allDateKeys = new Set([
        ...Object.keys(prevGoals),
        ...Object.keys(nextGoals),
      ]);
      for (const d of allDateKeys) {
        if (d === dateIso || prevGoals[d] !== nextGoals[d]) {
          scheduleSheetSync(d, 0);
        }
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const renameCategory = useCallback(
    (oldCategory: string, newCategory: string) => {
      const oldTrim = oldCategory.trim();
      const newTrim = newCategory.trim();
      if (!oldTrim || !newTrim || oldTrim === newTrim) return;

      const oldLower = oldTrim.toLowerCase();
      const nowMs = Date.now();
      const prev = stateRef.current;
      const affectedDates = new Set<string>();

      const seenCats = new Set<string>();
      const nextCategories: string[] = [];
      for (const c of prev.categories) {
        const mapped = c.trim().toLowerCase() === oldLower ? newTrim : c.trim();
        const key = mapped.toLowerCase();
        if (mapped && !seenCats.has(key)) {
          seenCats.add(key);
          nextCategories.push(mapped);
        }
      }
      if (!seenCats.has(newTrim.toLowerCase())) {
        nextCategories.push(newTrim);
      }

      const nextEntries = prev.entries.map((entry) => {
        if (entry.category.trim().toLowerCase() !== oldLower) return entry;
        affectedDates.add(entry.date);
        return {
          ...entry,
          category: newTrim,
          updatedAtMs: nowMs,
        };
      });

      let nextActive = prev.active;
      if (
        prev.active.mode === 'running' &&
        prev.active.category.trim().toLowerCase() === oldLower
      ) {
        nextActive = { ...prev.active, category: newTrim };
        affectedDates.add(getLocalDateIso(nowMs));
      } else if (
        prev.active.mode === 'negative' &&
        prev.active.draftCategory.trim().toLowerCase() === oldLower
      ) {
        nextActive = { ...prev.active, draftCategory: newTrim };
      }

      const nextState: TrackerState = {
        ...prev,
        categories: nextCategories,
        entries: nextEntries,
        active: nextActive,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of affectedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const renameSubcategory = useCallback(
    (category: string, oldSubcategory: string, newSubcategory: string) => {
      const catLower = category.trim().toLowerCase();
      const oldSubTrim = oldSubcategory.trim() || 'General';
      const oldSubLower = oldSubTrim.toLowerCase();
      const newSubTrim = newSubcategory.trim();
      if (!catLower || !newSubTrim || oldSubTrim === newSubTrim) return;

      const nowMs = Date.now();
      const prev = stateRef.current;
      const affectedDates = new Set<string>();

      const nextEntries = prev.entries.map((entry) => {
        if (entry.category.trim().toLowerCase() !== catLower) return entry;
        const entrySubLower = (entry.task.trim() || 'General').toLowerCase();
        if (entrySubLower !== oldSubLower) return entry;
        affectedDates.add(entry.date);
        return {
          ...entry,
          task: newSubTrim,
          updatedAtMs: nowMs,
        };
      });

      let nextActive = prev.active;
      if (
        prev.active.mode === 'running' &&
        prev.active.category.trim().toLowerCase() === catLower &&
        (prev.active.task.trim() || 'General').toLowerCase() === oldSubLower
      ) {
        nextActive = { ...prev.active, task: newSubTrim };
        affectedDates.add(getLocalDateIso(nowMs));
      } else if (
        prev.active.mode === 'negative' &&
        prev.active.draftCategory.trim().toLowerCase() === catLower &&
        (prev.active.draftTask.trim() || 'General').toLowerCase() === oldSubLower
      ) {
        nextActive = { ...prev.active, draftTask: newSubTrim };
      }

      const nextState: TrackerState = {
        ...prev,
        entries: nextEntries,
        active: nextActive,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of affectedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const reorderDayGoals = useCallback(
    (dateIso: string, fromIndex: number, toIndex: number) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      if (fromIndex === toIndex) return;
      const prev = stateRef.current;
      const list = prev.dayGoals[dateIso];
      if (!list || list.length < 2) return;
      if (
        fromIndex < 0 ||
        fromIndex >= list.length ||
        toIndex < 0 ||
        toIndex >= list.length
      ) {
        return;
      }

      const nextList = [...list];
      const [moved] = nextList.splice(fromIndex, 1);
      nextList.splice(toIndex, 0, moved);

      const nowMs = Date.now();
      const nextState: TrackerState = {
        ...prev,
        dayGoals: {
          ...prev.dayGoals,
          [dateIso]: nextList,
        },
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);
      scheduleSheetSync(dateIso, 0);
    },
    [pushToCloud, scheduleSheetSync]
  );

  const reorderDayGoalsByIds = useCallback(
    (dateIso: string, orderedIds: string[]) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const prev = stateRef.current;
      const list = prev.dayGoals[dateIso];
      if (!list || list.length < 2 || orderedIds.length === 0) return;

      const byId = new Map<string, DayGoalItem>();
      for (const item of list) {
        byId.set(item.id, item);
      }

      const nextList: DayGoalItem[] = [];
      const seen = new Set<string>();
      for (const id of orderedIds) {
        const found = byId.get(id);
        if (found && !seen.has(id)) {
          seen.add(id);
          nextList.push(found);
        }
      }
      for (const item of list) {
        if (!seen.has(item.id)) {
          nextList.push(item);
        }
      }

      if (nextList.length === list.length && nextList.every((g, i) => g.id === list[i].id)) {
        return;
      }

      const nowMs = Date.now();
      const nextState: TrackerState = {
        ...prev,
        dayGoals: {
          ...prev.dayGoals,
          [dateIso]: nextList,
        },
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);
      scheduleSheetSync(dateIso, 0);
    },
    [pushToCloud, scheduleSheetSync]
  );

  const setDayGoalGroup = useCallback(
    (dateIso: string, goalId: string, group: string | undefined) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const cleanGroup = typeof group === 'string' && group.trim() ? group.trim() : undefined;
      const prev = stateRef.current;
      const sourceList = prev.dayGoals[dateIso] || [];
      const target = sourceList.find((g) => g.id === goalId);
      if (!target) return;

      const targetSeriesId = target.seriesId;
      const todayIso = getLocalDateIso();
      const touchedDates = new Set<string>([dateIso]);
      const nextDayGoals: Record<string, DayGoalItem[]> = {};

      for (const [d, list] of Object.entries(prev.dayGoals)) {
        if (d === dateIso) {
          nextDayGoals[d] = list.map((g) => {
            if (g.id !== goalId) return g;
            const copy = { ...g };
            if (cleanGroup) {
              copy.group = cleanGroup;
            } else {
              delete copy.group;
            }
            return copy;
          });
        } else if (targetSeriesId && d >= todayIso) {
          let changed = false;
          nextDayGoals[d] = list.map((g) => {
            if (g.seriesId !== targetSeriesId) return g;
            changed = true;
            const copy = { ...g };
            if (cleanGroup) {
              copy.group = cleanGroup;
            } else {
              delete copy.group;
            }
            return copy;
          });
          if (changed) touchedDates.add(d);
        } else {
          nextDayGoals[d] = list;
        }
      }

      const nowMs = Date.now();
      const nextState: TrackerState = {
        ...prev,
        dayGoals: nextDayGoals,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of touchedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const moveDayGoal = useCallback(
    (
      dateIso: string,
      goalId: string,
      orderedIds: string[],
      group: string | undefined
    ) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const cleanGroup =
        typeof group === 'string' && group.trim() ? group.trim() : undefined;
      const prev = stateRef.current;
      const sourceList = prev.dayGoals[dateIso] || [];
      const target = sourceList.find((g) => g.id === goalId);
      if (!target) return;

      const prevGroup = target.group?.trim() || undefined;
      const groupChanged = prevGroup !== cleanGroup;

      const byId = new Map<string, DayGoalItem>();
      for (const item of sourceList) {
        if (item.id === goalId) {
          const copy = { ...item };
          if (cleanGroup) {
            copy.group = cleanGroup;
          } else {
            delete copy.group;
          }
          byId.set(item.id, copy);
        } else {
          byId.set(item.id, item);
        }
      }

      const nextList: DayGoalItem[] = [];
      const seen = new Set<string>();
      for (const id of orderedIds) {
        const found = byId.get(id);
        if (found && !seen.has(id)) {
          seen.add(id);
          nextList.push(found);
        }
      }
      for (const item of sourceList) {
        if (!seen.has(item.id)) {
          const found = byId.get(item.id);
          if (found) nextList.push(found);
        }
      }

      const orderChanged =
        nextList.length !== sourceList.length ||
        nextList.some((g, i) => g.id !== sourceList[i]?.id);

      if (!groupChanged && !orderChanged) return;

      const targetSeriesId = target.seriesId;
      const todayIso = getLocalDateIso();
      const touchedDates = new Set<string>([dateIso]);
      const nextDayGoals: Record<string, DayGoalItem[]> = {};

      for (const [d, list] of Object.entries(prev.dayGoals)) {
        if (d === dateIso) {
          nextDayGoals[d] = nextList;
        } else if (groupChanged && targetSeriesId && d >= todayIso) {
          let changed = false;
          nextDayGoals[d] = list.map((g) => {
            if (g.seriesId !== targetSeriesId) return g;
            changed = true;
            const copy = { ...g };
            if (cleanGroup) {
              copy.group = cleanGroup;
            } else {
              delete copy.group;
            }
            return copy;
          });
          if (changed) touchedDates.add(d);
        } else {
          nextDayGoals[d] = list;
        }
      }

      const nowMs = Date.now();
      const nextState: TrackerState = {
        ...prev,
        dayGoals: nextDayGoals,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of touchedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const renameDayGoalGroup = useCallback(
    (dateIso: string, oldGroup: string, newGroup: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const oldTrim = oldGroup.trim();
      const newTrim = newGroup.trim();
      if (!oldTrim || !newTrim || oldTrim === newTrim) return;

      const oldLower = oldTrim.toLowerCase();
      const newLower = newTrim.toLowerCase();
      const prev = stateRef.current;
      const sourceList = prev.dayGoals[dateIso] || [];
      const seriesIdsInGroup = new Set<string>();
      for (const g of sourceList) {
        if (g.group && g.group.trim().toLowerCase() === oldLower && g.seriesId) {
          seriesIdsInGroup.add(g.seriesId);
        }
      }

      const todayIso = getLocalDateIso();
      const touchedDates = new Set<string>();
      const nextDayGoals: Record<string, DayGoalItem[]> = {};

      for (const [d, list] of Object.entries(prev.dayGoals)) {
        if (d === dateIso) {
          let changed = false;
          nextDayGoals[d] = list.map((g) => {
            if (g.group && g.group.trim().toLowerCase() === oldLower) {
              changed = true;
              return { ...g, group: newTrim };
            }
            return g;
          });
          if (changed) touchedDates.add(d);
        } else if (d >= todayIso) {
          let changed = false;
          nextDayGoals[d] = list.map((g) => {
            const matchesGroup = g.group && g.group.trim().toLowerCase() === oldLower;
            const matchesSeries = Boolean(g.seriesId && seriesIdsInGroup.has(g.seriesId));
            if (matchesGroup || matchesSeries) {
              changed = true;
              return { ...g, group: newTrim };
            }
            return g;
          });
          if (changed) touchedDates.add(d);
        } else {
          nextDayGoals[d] = list;
        }
      }

      const nextColors = { ...prev.goalGroupColors };
      if (nextColors[oldLower] && oldLower !== newLower) {
        nextColors[newLower] = nextColors[oldLower];
        delete nextColors[oldLower];
      }

      const nowMs = Date.now();
      const nextState: TrackerState = {
        ...prev,
        dayGoals: nextDayGoals,
        goalGroupColors: nextColors,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(nextState);

      for (const d of touchedDates) {
        scheduleSheetSync(d, 0);
      }
    },
    [pushToCloud, scheduleSheetSync]
  );

  const setDayGoalNotification = useCallback(
    async (dateIso: string, goalId: string, notifyAt: string | undefined) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
      const cleanNotifyAt =
        typeof notifyAt === 'string' && /^\d{2}:\d{2}$/.test(notifyAt.trim())
          ? notifyAt.trim()
          : undefined;
      if (notifyAt !== undefined && !cleanNotifyAt) return;

      const prev = stateRef.current;
      const sourceList = prev.dayGoals[dateIso] || [];
      const target = sourceList.find((g) => g.id === goalId);
      if (!target) return;

      const notifyToken = cleanNotifyAt
        ? typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `nt_${crypto.randomUUID().slice(0, 10)}`
          : `nt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
        : undefined;

      const targetSeriesId = target.seriesId;
      const nowMs = Date.now();
      const todayIso = getLocalDateIso(nowMs);
      const scheduledPayloads: ScheduleGoalItemPayload[] = [];
      const nextDayGoals: Record<string, DayGoalItem[]> = {};

      for (const [d, list] of Object.entries(prev.dayGoals)) {
        const isEditable = d === dateIso || (Boolean(targetSeriesId) && d >= todayIso);
        if (!isEditable) {
          nextDayGoals[d] = list;
          continue;
        }
        nextDayGoals[d] = list.map((g) => {
          const matches =
            (d === dateIso && g.id === goalId) ||
            Boolean(targetSeriesId && g.seriesId === targetSeriesId);
          if (!matches) return g;
          const copy = { ...g };
          if (cleanNotifyAt && notifyToken) {
            copy.notifyAt = cleanNotifyAt;
            copy.notifyToken = notifyToken;
            scheduledPayloads.push({
              dateIso: d,
              goalId: g.id,
              notifyAt: cleanNotifyAt,
              notifyToken,
              fireAtMs: computeLocalFireAtMs(d, cleanNotifyAt),
            });
          } else {
            delete copy.notifyAt;
            delete copy.notifyToken;
          }
          return copy;
        });
      }

      const nextState: TrackerState = {
        ...prev,
        dayGoals: nextDayGoals,
        updatedAtMs: nowMs,
      };
      stateRef.current = nextState;
      saveLocalState(nextState);
      setState(nextState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }

      await pushToCloud(nextState);
      if (scheduledPayloads.length > 0) {
        await scheduleGoalNotificationsOnServer(scheduledPayloads);
      }
    },
    [pushToCloud]
  );

  const setDayGoalGroupColor = useCallback(
    (groupName: string, colorId: string) => {
      const key = groupName.trim().toLowerCase();
      const cleanColor = colorId.trim();
      if (!key || !cleanColor) return;
      const nowMs = Date.now();
      updateState(
        (prev) => ({
          ...prev,
          goalGroupColors: {
            ...prev.goalGroupColors,
            [key]: cleanColor,
          },
          updatedAtMs: nowMs,
        }),
        true
      );
    },
    [updateState]
  );

  const updateMorningReminders = useCallback(
    (patch: Partial<MorningReminderSettings>) => {
      const nowMs = Date.now();
      updateState(
        (prev) => ({
          ...prev,
          morningReminders: {
            ...prev.morningReminders,
            ...patch,
          },
          updatedAtMs: nowMs,
        }),
        true
      );
    },
    [updateState]
  );

  const addCategory = useCallback(
    async (
      rawName: string
    ): Promise<{
      ok: boolean;
      category?: string;
      syncedToSheet?: boolean;
      error?: string;
    }> => {
      const trimmed = rawName.trim();
      if (!trimmed) {
        return { ok: false, error: 'Enter a category name.' };
      }

      const prev = stateRef.current;
      const existingMatch = prev.categories.find(
        (c) => c.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (existingMatch) {
        return { ok: true, category: existingMatch, syncedToSheet: true };
      }

      const nowMs = Date.now();
      const optimisticState: TrackerState = {
        ...prev,
        categories: [...prev.categories, trimmed],
        updatedAtMs: Math.max(nowMs, (prev.updatedAtMs || 0) + 1),
      };
      stateRef.current = optimisticState;
      saveLocalState(optimisticState);
      setState(optimisticState);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      void pushToCloud(optimisticState);

      try {
        const resp = await fetch('/api/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: trimmed,
            sheetUrl: (prev.sheetUrl || DEFAULT_CATEGORIES_SHEET_URL).trim(),
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          categories?: string[];
          error?: string;
        };
        if (!resp.ok || !data.ok) {
          return {
            ok: true,
            category: trimmed,
            syncedToSheet: false,
            error: data.error || 'Saved locally, but could not update Google Sheet.',
          };
        }

        if (Array.isArray(data.categories) && data.categories.length > 0) {
          const fresh = stateRef.current;
          const syncedNow = Date.now();
          const reconciled: TrackerState = {
            ...fresh,
            categories: data.categories,
            lastCategoriesSyncMs: syncedNow,
            updatedAtMs: Math.max(syncedNow, (fresh.updatedAtMs || 0) + 1),
          };
          stateRef.current = reconciled;
          saveLocalState(reconciled);
          setState(reconciled);
          void pushToCloud(reconciled);
        }

        return { ok: true, category: trimmed, syncedToSheet: true };
      } catch {
        return {
          ok: true,
          category: trimmed,
          syncedToSheet: false,
          error: 'Saved locally, but could not reach Google Sheets.',
        };
      }
    },
    [pushToCloud]
  );

  const updateSheetUrls = useCallback(
    (urls: { sheetUrl?: string; dataSheetUrl?: string }) => {
      const nowMs = Date.now();
      updateState(
        (prev) => ({
          ...prev,
          sheetUrl:
            urls.sheetUrl !== undefined
              ? urls.sheetUrl.trim() || DEFAULT_CATEGORIES_SHEET_URL
              : prev.sheetUrl,
          dataSheetUrl:
            urls.dataSheetUrl !== undefined
              ? urls.dataSheetUrl.trim() || DEFAULT_DATA_SHEET_URL
              : prev.dataSheetUrl,
          updatedAtMs: nowMs,
        }),
        true
      );
    },
    [updateState]
  );

  return {
    state,
    categoriesLoading,
    categoriesError,
    sheetsAuth,
    sheetSyncStatus,
    sheetSyncError,
    lastDataSyncMs,
    startTimer,
    stopTimer,
    updateActiveFields,
    resetNegativeToIdle,
    adjustActiveBoundary,
    updateEntry,
    deleteEntry,
    setMorningNote,
    addDayGoals,
    toggleDayGoal,
    updateDayGoalText,
    deleteDayGoal,
    upsertRoutine,
    toggleRoutineEnabled,
    deleteRoutine,
    ensureRoutinesForDate,
    archiveMissedDayGoal,
    carryForwardDayGoal,
    setDayGoalRecurrence,
    setDayGoalNotification,
    reorderDayGoals,
    reorderDayGoalsByIds,
    setDayGoalGroup,
    moveDayGoal,
    renameDayGoalGroup,
    setDayGoalGroupColor,
    renameCategory,
    renameSubcategory,
    addCategory,
    updateMorningReminders,
    refreshCategories,
    syncDateToDataSheet,
    updateSheetUrls,
  };
}
