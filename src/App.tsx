import React, { useEffect, useMemo, useState } from 'react';
import { Flag, Lightbulb, List, Target, Timer } from 'lucide-react';
import { useTrackerStore } from './hooks/useTrackerStore';
import { useWakeLock } from './hooks/useWakeLock';
import { TrackPage } from './components/TrackPage';
import { TimelinePage } from './components/TimelinePage';
import { MorningNotesPage, type MorningDayOffset } from './components/MorningNotesPage';
import { WeekGoalsPage } from './components/WeekGoalsPage';
import { IdeasHubView } from './features/ideas';
import { IdeasStoreProvider } from './store/ideasAdapter';
import { getLocalDateIso } from './utils/time';
import { syncExistingPushSubscription } from './utils/pushClient';

type PageTab = 'track' | 'timeline' | 'morning' | 'week' | 'ideas';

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
      tabParam === 'ideas'
        ? 'ideas'
        : tabParam === 'week'
        ? 'week'
        : tabParam === 'morning' || tabParam === 'goals'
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
    let closeTimer: number | null = null;
    let centerTimer: number | null = null;
    let maxHeight = Math.max(window.innerHeight, vv?.height ?? 0);

    const isEditableElement = (el: Element | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return true;
      if (tag === 'INPUT') {
        const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
      }
      return false;
    };

    const getCurrentHeight = () => {
      const currentH = Math.min(window.innerHeight, vv?.height ?? window.innerHeight);
      if (window.innerHeight > maxHeight) maxHeight = window.innerHeight;
      if (vv && vv.height > maxHeight) maxHeight = vv.height;
      return currentH;
    };

    const isKeyboardVisiblyOpen = () => {
      const currentH = getCurrentHeight();
      return maxHeight > 0 && currentH < maxHeight - 110;
    };

    const isViewportFullyRestored = () => {
      const currentH = getCurrentHeight();
      return maxHeight <= 0 || currentH >= maxHeight - 10;
    };

    const syncKeyboardState = () => {
      if (isKeyboardVisiblyOpen()) {
        if (closeTimer !== null) {
          window.clearTimeout(closeTimer);
          closeTimer = null;
        }
        root.classList.add('is-kb-open');
        return;
      }

      if (!root.classList.contains('is-kb-open')) {
        return;
      }

      // Keep bottom bar hidden until the iOS keyboard slide-down has completely finished
      // so the bar never renders mid-height and snaps down.
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      const delay = isViewportFullyRestored() ? 150 : 280;
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        if (!isKeyboardVisiblyOpen()) {
          root.classList.remove('is-kb-open');
        }
      }, delay);
    };

    const centerFocusedInput = () => {
      if (!isKeyboardVisiblyOpen()) return;
      const active = document.activeElement;
      if (!isEditableElement(active)) return;
      const scroller = active.closest('.tt-main') as HTMLElement | null;
      if (!scroller) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      const targetTop = Math.max(
        0,
        scroller.scrollTop +
          (rect.top - scrollerRect.top) -
          Math.max(24, (scrollerRect.height - Math.min(rect.height, scrollerRect.height * 0.5)) / 2)
      );
      scroller.scrollTo({ top: targetTop, behavior: 'smooth' });
    };

    const handleFocusIn = () => {
      syncKeyboardState();
      if (centerTimer !== null) window.clearTimeout(centerTimer);
      centerTimer = window.setTimeout(() => {
        centerTimer = null;
        syncKeyboardState();
        centerFocusedInput();
      }, 240);
    };

    const handleFocusOut = () => {
      if (centerTimer !== null) {
        window.clearTimeout(centerTimer);
        centerTimer = null;
      }
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        syncKeyboardState();
      }, 220);
    };

    const handleOrientation = () => {
      maxHeight = Math.max(window.innerHeight, vv?.height ?? 0);
      syncKeyboardState();
    };

    syncKeyboardState();
    vv?.addEventListener('resize', syncKeyboardState);
    window.addEventListener('resize', syncKeyboardState);
    window.addEventListener('orientationchange', handleOrientation);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      if (centerTimer !== null) window.clearTimeout(centerTimer);
      vv?.removeEventListener('resize', syncKeyboardState);
      window.removeEventListener('resize', syncKeyboardState);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      root.classList.remove('is-kb-open');
    };
  }, []);

  const {
    state,
    weekDocSyncStatus,
    weekDocSyncError,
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
    ensureForeverGoalsForDate,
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
    upsertWeekGoalPage,
    toggleWeekGoalItem,
    addWeekGoalItem,
    updateWeekGoalItem,
    deleteWeekGoalItem,
    addWeekGoalCategory,
    syncWeekGoalsFromDoc,
    pushWeekGoalPageToDoc,
    deleteWeekGoalPage,
    renameWeekGoalPage,
    setWeekGoalPageArchived,
    updateIdeasData,
    renameCategory,
    renameSubcategory,
    setCategoryColor,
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
            categoryColors={state.categoryColors}
            onUpdateEntry={updateEntry}
            onDeleteEntry={deleteEntry}
            onRenameCategory={renameCategory}
            onRenameSubcategory={renameSubcategory}
            onSetCategoryColor={setCategoryColor}
          />
        ) : page === 'ideas' ? (
          <div className="notes-page-wrap">
            <IdeasStoreProvider
              ideas={state.ideas ?? []}
              projects={state.ideaProjects ?? []}
              onUpdateIdeasData={updateIdeasData}
              onAddToDayGoals={(dateIso, title) => addDayGoals(dateIso, [title])}
            >
              <IdeasHubView />
            </IdeasStoreProvider>
          </div>
        ) : page === 'week' ? (
          <WeekGoalsPage
            pages={state.weekGoals ?? []}
            docSyncStatus={weekDocSyncStatus}
            docSyncError={weekDocSyncError}
            onUpsertPage={upsertWeekGoalPage}
            onToggleItem={toggleWeekGoalItem}
            onAddItem={addWeekGoalItem}
            onUpdateItem={updateWeekGoalItem}
            onDeleteItem={deleteWeekGoalItem}
            onAddCategory={addWeekGoalCategory}
            onSyncFromDoc={syncWeekGoalsFromDoc}
            onPushToDoc={pushWeekGoalPageToDoc}
            onDeletePage={deleteWeekGoalPage}
            onRenamePage={renameWeekGoalPage}
            onSetArchived={setWeekGoalPageArchived}
            onAddToDay={(dateIso, title) => addDayGoals(dateIso, [title])}
          />
        ) : (
          <MorningNotesPage
            initialDay={morningInitialDay}
            initialDate={morningInitialDate}
            morningNotes={state.morningNotes}
            dayGoals={state.dayGoals}
            onChangeNote={setMorningNote}
            onAddDayGoals={addDayGoals}
            onToggleDayGoal={toggleDayGoal}
            onUpdateDayGoalText={updateDayGoalText}
            onDeleteDayGoal={deleteDayGoal}
            onEnsureForeverGoalsForDate={ensureForeverGoalsForDate}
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
          <button
            type="button"
            className={`tt-tab ${page === 'week' ? 'is-active' : ''}`}
            onClick={() => setPage('week')}
          >
            <Flag size={20} />
            <span>Week</span>
          </button>
          <button
            type="button"
            className={`tt-tab ${page === 'ideas' ? 'is-active' : ''}`}
            onClick={() => setPage('ideas')}
          >
            <Lightbulb size={20} />
            <span>Ideas</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
