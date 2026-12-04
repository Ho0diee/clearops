import React, { useEffect, useMemo, useState } from 'react';
import { List, Target, Timer } from 'lucide-react';
import { useTrackerStore } from './hooks/useTrackerStore';
import { useWakeLock } from './hooks/useWakeLock';
import { TrackPage } from './components/TrackPage';
import { TimelinePage } from './components/TimelinePage';
import { MorningNotesPage, type MorningDayOffset } from './components/MorningNotesPage';
import { getLocalDateIso } from './utils/time';
import { syncExistingPushSubscription } from './utils/pushClient';

type PageTab = 'track' | 'timeline' | 'morning';

function parseInitialRoute(): {
  tab: PageTab;
  day?: MorningDayOffset;
  date?: string;
} {
  if (typeof window === 'undefined') return { tab: 'track' };
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const dayParam = params.get('day');
    const dateParam = params.get('date');
    const tab: PageTab =
      tabParam === 'morning' || tabParam === 'goals'
        ? 'morning'
        : tabParam === 'timeline'
        ? 'timeline'
        : 'track';
    const day: MorningDayOffset | undefined =
      dayParam === 'yesterday' || dayParam === 'today' || dayParam === 'tomorrow'
        ? dayParam
        : undefined;
    const date =
      dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;
    return { tab, day, date };
  } catch {
    return { tab: 'track' };
  }
}

export const App: React.FC = () => {
  const initialRoute = useMemo(() => parseInitialRoute(), []);
  const [page, setPage] = useState<PageTab>(initialRoute.tab);
  const [morningInitialDay, setMorningInitialDay] = useState<MorningDayOffset | undefined>(
    initialRoute.day
  );
  const [morningInitialDate, setMorningInitialDate] = useState<string | undefined>(
    initialRoute.date
  );
  const wakeLock = useWakeLock();

  useEffect(() => {
    void syncExistingPushSubscription();
  }, []);

  useEffect(() => {
    const isDark = true;
    document.documentElement.classList.toggle('is-dark-screen', isDark);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#0f0f10' : '#faf9f5');
    }
  }, [page]);

  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    let timerA: number | null = null;
    let timerB: number | null = null;

    const syncKeyboardState = () => {
      const kbOpen = vv ? vv.height < window.innerHeight - 110 : false;
      root.classList.toggle('is-kb-open', kbOpen);
    };

    const handleFocusChange = () => {
      syncKeyboardState();
      if (timerA !== null) window.clearTimeout(timerA);
      if (timerB !== null) window.clearTimeout(timerB);
      timerA = window.setTimeout(syncKeyboardState, 70);
      timerB = window.setTimeout(syncKeyboardState, 260);
    };

    syncKeyboardState();
    vv?.addEventListener('resize', syncKeyboardState);
    vv?.addEventListener('scroll', syncKeyboardState);
    window.addEventListener('resize', syncKeyboardState);
    document.addEventListener('focusin', handleFocusChange);
    document.addEventListener('focusout', handleFocusChange);

    return () => {
      if (timerA !== null) window.clearTimeout(timerA);
      if (timerB !== null) window.clearTimeout(timerB);
      vv?.removeEventListener('resize', syncKeyboardState);
      vv?.removeEventListener('scroll', syncKeyboardState);
      window.removeEventListener('resize', syncKeyboardState);
      document.removeEventListener('focusin', handleFocusChange);
      document.removeEventListener('focusout', handleFocusChange);
      root.classList.remove('is-kb-open');
    };
  }, []);

  const {
    state,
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
  } = useTrackerStore();

  const todayCount = useMemo(() => {
    const today = getLocalDateIso();
    return (
      state.entries.filter((e) => e.date === today).length +
      (state.active.mode === 'running' ? 1 : 0)
    );
  }, [state.entries, state.active.mode]);

  const handleStart = (category: string, task: string, notes: string) => {
    void wakeLock.requestWakeLock();
    startTimer(category, task, notes);
  };

  return (
    <div className="tt-shell">
      <main className="tt-main">
        {page === 'track' ? (
          <TrackPage
            active={state.active}
            categories={state.categories}
            entries={state.entries}
            onStart={handleStart}
            onStop={stopTimer}
            onUpdateActiveFields={updateActiveFields}
            onResetToIdle={resetNegativeToIdle}
            onAdjustActiveBoundary={adjustActiveBoundary}
            onAddCategory={addCategory}
          />
        ) : page === 'timeline' ? (
          <TimelinePage
            entries={state.entries}
            active={state.active}
            categories={state.categories}
            onUpdateEntry={updateEntry}
            onDeleteEntry={deleteEntry}
            onRenameCategory={renameCategory}
            onRenameSubcategory={renameSubcategory}
          />
        ) : (
          <MorningNotesPage
            initialDay={morningInitialDay}
            initialDate={morningInitialDate}
            morningNotes={state.morningNotes}
            dayGoals={state.dayGoals}
            routines={state.routines}
            onChangeNote={setMorningNote}
            onAddDayGoals={addDayGoals}
            onToggleDayGoal={toggleDayGoal}
            onUpdateDayGoalText={updateDayGoalText}
            onDeleteDayGoal={deleteDayGoal}
            onUpsertRoutine={upsertRoutine}
            onToggleRoutineEnabled={toggleRoutineEnabled}
            onDeleteRoutine={deleteRoutine}
            onEnsureRoutinesForDate={ensureRoutinesForDate}
            onArchiveMissedDayGoal={archiveMissedDayGoal}
            onCarryForwardDayGoal={carryForwardDayGoal}
            onSetDayGoalRecurrence={setDayGoalRecurrence}
            onSetDayGoalNotification={setDayGoalNotification}
            onReorderDayGoals={reorderDayGoals}
            onReorderDayGoalsByIds={reorderDayGoalsByIds}
            onSetDayGoalGroup={setDayGoalGroup}
            onMoveDayGoal={moveDayGoal}
            onRenameDayGoalGroup={renameDayGoalGroup}
            goalGroupColors={state.goalGroupColors}
            onSetDayGoalGroupColor={setDayGoalGroupColor}
          />
        )}
      </main>

      <nav className="tt-bottom-nav" aria-label="Primary pages">
        <div className="tt-tabs">
          <button
            type="button"
            className={`tt-tab ${page === 'track' ? 'is-active' : ''}`}
            onClick={() => setPage('track')}
          >
            <Timer size={20} />
            <span>Track</span>
          </button>
          <button
            type="button"
            className={`tt-tab ${page === 'timeline' ? 'is-active' : ''}`}
            onClick={() => setPage('timeline')}
          >
            <List size={20} />
            <span>Day Log</span>
            {todayCount > 0 && <span className="tt-tab-count">{todayCount}</span>}
          </button>
          <button
            type="button"
            className={`tt-tab ${page === 'morning' ? 'is-active' : ''}`}
            onClick={() => {
              setMorningInitialDay(undefined);
              setMorningInitialDate(undefined);
              setPage('morning');
            }}
          >
            <Target size={20} />
            <span>Day Goals</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
