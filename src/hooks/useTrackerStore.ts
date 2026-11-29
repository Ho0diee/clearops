import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveSession, TimeEntry, TrackerState } from '../types/tracker.js';
import { getLocalDateIso } from '../utils/time.js';

const STORAGE_KEY = 'timetrack_state_v1';
const STARTER_CATEGORIES = ['Deep Work', 'School', 'Admin', 'Health', 'Break'];

function createDefaultState(): TrackerState {
  return {
    sheetUrl: '',
    categories: STARTER_CATEGORIES,
    lastCategoriesSyncMs: null,
    entries: [],
    active: { mode: 'idle' },
    updatedAtMs: 0,
  };
}

function loadLocalState(): TrackerState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<TrackerState>;
    const categories =
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : STARTER_CATEGORIES;
    return {
      sheetUrl: typeof parsed.sheetUrl === 'string' ? parsed.sheetUrl : '',
      categories: categories.length > 0 ? categories : STARTER_CATEGORIES,
      lastCategoriesSyncMs:
        typeof parsed.lastCategoriesSyncMs === 'number' ? parsed.lastCategoriesSyncMs : null,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      active:
        parsed.active && typeof parsed.active === 'object' && 'mode' in parsed.active
          ? (parsed.active as ActiveSession)
          : { mode: 'idle' },
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
    };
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
  notes: string;
  nowMs: number;
}): TimeEntry[] {
  const { startMs, endMs, category, notes, nowMs } = params;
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
  input: { category?: string; notes?: string; nowMs?: number }
): TrackerState {
  const nowMs = input.nowMs ?? Date.now();
  const fallbackCategory = prev.categories[0] || 'General';
  const chosenCategory =
    (input.category?.trim() ||
      (prev.active.mode === 'negative' ? prev.active.draftCategory : '') ||
      fallbackCategory).trim();
  const chosenNotes =
    input.notes !== undefined
      ? input.notes
      : prev.active.mode === 'negative'
      ? prev.active.draftNotes
      : '';

  // Key continuity guarantee: if starting from red negative typing mode,
  // anchor startMs to the exact millisecond the previous task stopped -> zero gaps!
  const startMs =
    prev.active.mode === 'negative' ? prev.active.stoppedAtMs : nowMs;

  return {
    ...prev,
    active: {
      mode: 'running',
      startedAtMs: startMs,
      category: chosenCategory,
      notes: chosenNotes,
    },
    updatedAtMs: nowMs,
  };
}

export function stopTimerTransition(
  prev: TrackerState,
  nowMs: number = Date.now()
): TrackerState {
  if (prev.active.mode !== 'running') {
    return prev;
  }

  const endMs = Math.max(nowMs, prev.active.startedAtMs + 1000);
  const newEntries = buildEntriesAcrossMidnight({
    startMs: prev.active.startedAtMs,
    endMs,
    category: prev.active.category,
    notes: prev.active.notes.trim(),
    nowMs,
  });

  return {
    ...prev,
    entries: [...prev.entries, ...newEntries],
    active: {
      mode: 'negative',
      stoppedAtMs: endMs,
      draftCategory: prev.active.category,
      draftNotes: '',
    },
    updatedAtMs: nowMs,
  };
}

export function useTrackerStore() {
  const [state, setState] = useState<TrackerState>(() => loadLocalState());
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;

  const pushTimerRef = useRef<number | null>(null);

  const pushToCloud = useCallback(async (snapshot: TrackerState) => {
    setSyncing(true);
    try {
      const resp = await fetch('/api/timelog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: snapshot }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; state?: TrackerState };
      if (
        data.ok &&
        data.state &&
        (data.state.updatedAtMs ?? 0) > stateRef.current.updatedAtMs
      ) {
        saveLocalState(data.state);
        setState(data.state);
      }
    } catch {
      // Offline / local dev without Vercel functions — localStorage still holds truth
    } finally {
      setSyncing(false);
    }
  }, []);

  const updateState = useCallback(
    (updater: (prev: TrackerState) => TrackerState, immediatePush = false) => {
      setState((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        saveLocalState(next);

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
        return next;
      });
    },
    [pushToCloud]
  );

  const refreshCategories = useCallback(
    async (overrideUrl?: string): Promise<{ ok: boolean; error?: string; count?: number }> => {
      const urlToLoad = (overrideUrl ?? stateRef.current.sheetUrl).trim();
      if (!urlToLoad) {
        return { ok: false, error: 'Paste a Google Sheet URL first.' };
      }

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
        };

        if (!resp.ok || !data.ok || !Array.isArray(data.categories) || data.categories.length === 0) {
          const msg = data.error || 'Could not load categories from Google Sheet.';
          setCategoriesError(msg);
          return { ok: false, error: msg };
        }

        const loaded = data.categories;
        const nowMs = Date.now();
        updateState((prev) => {
          let nextActive = prev.active;
          if (prev.active.mode === 'running' && !loaded.includes(prev.active.category)) {
            nextActive = { ...prev.active };
          } else if (
            prev.active.mode === 'negative' &&
            !loaded.includes(prev.active.draftCategory)
          ) {
            nextActive = { ...prev.active, draftCategory: loaded[0] };
          }
          return {
            ...prev,
            sheetUrl: urlToLoad,
            categories: loaded,
            lastCategoriesSyncMs: nowMs,
            active: nextActive,
            updatedAtMs: nowMs,
          };
        }, true);

        return { ok: true, count: loaded.length };
      } catch {
        const msg = 'Could not reach the Google Sheet endpoint.';
        setCategoriesError(msg);
        return { ok: false, error: msg };
      } finally {
        setCategoriesLoading(false);
      }
    },
    [updateState]
  );

  // Hydrate from Vercel Blob on mount, then auto-refresh Google Sheet categories if configured
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      try {
        const resp = await fetch('/api/timelog');
        if (resp.ok) {
          const data = (await resp.json()) as { ok?: boolean; state?: TrackerState | null };
          if (!cancelled && data.ok && data.state) {
            if ((data.state.updatedAtMs ?? 0) > stateRef.current.updatedAtMs) {
              saveLocalState(data.state);
              setState(data.state);
            } else if (
              stateRef.current.updatedAtMs > (data.state.updatedAtMs ?? 0)
            ) {
              void pushToCloud(stateRef.current);
            }
          }
        }
      } catch {
        /* local only */
      }

      if (!cancelled && stateRef.current.sheetUrl.trim()) {
        await refreshCategories(stateRef.current.sheetUrl);
      }
    };

    void boot();
    return () => {
      cancelled = true;
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
      }
    };
  }, [pushToCloud, refreshCategories]);

  const startTimer = useCallback(
    (category: string, notes: string) => {
      updateState((prev) => startTimerTransition(prev, { category, notes }), true);
    },
    [updateState]
  );

  const stopTimer = useCallback(() => {
    updateState((prev) => stopTimerTransition(prev, Date.now()), true);
  }, [updateState]);

  const updateActiveFields = useCallback(
    (patch: { category?: string; notes?: string }) => {
      const nowMs = Date.now();
      updateState((prev) => {
        if (prev.active.mode === 'running') {
          return {
            ...prev,
            active: {
              ...prev.active,
              category: patch.category ?? prev.active.category,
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
              draftNotes: patch.notes ?? prev.active.draftNotes,
            },
            updatedAtMs: nowMs,
          };
        }
        return prev;
      });
    },
    [updateState]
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

  const updateEntry = useCallback(
    (entryId: string, patch: { category?: string; notes?: string }) => {
      const nowMs = Date.now();
      updateState(
        (prev) => ({
          ...prev,
          entries: prev.entries.map((entry) =>
            entry.id === entryId
              ? {
                  ...entry,
                  category: patch.category !== undefined ? patch.category : entry.category,
                  notes: patch.notes !== undefined ? patch.notes : entry.notes,
                  updatedAtMs: nowMs,
                }
              : entry
          ),
          updatedAtMs: nowMs,
        }),
        true
      );
    },
    [updateState]
  );

  const deleteEntry = useCallback(
    (entryId: string) => {
      const nowMs = Date.now();
      updateState(
        (prev) => ({
          ...prev,
          entries: prev.entries.filter((entry) => entry.id !== entryId),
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
    syncing,
    startTimer,
    stopTimer,
    updateActiveFields,
    resetNegativeToIdle,
    updateEntry,
    deleteEntry,
    refreshCategories,
  };
}
