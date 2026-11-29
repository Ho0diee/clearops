import React, { useMemo, useState } from 'react';
import { List, Timer } from 'lucide-react';
import { useTrackerStore } from './hooks/useTrackerStore';
import { useWakeLock } from './hooks/useWakeLock';
import { TrackPage } from './components/TrackPage';
import { TimelinePage } from './components/TimelinePage';
import { getLocalDateIso } from './utils/time';

type PageTab = 'track' | 'timeline';

export const App: React.FC = () => {
  const [page, setPage] = useState<PageTab>('track');
  const wakeLock = useWakeLock();

  const {
    state,
    startTimer,
    stopTimer,
    updateActiveFields,
    resetNegativeToIdle,
    updateEntry,
    deleteEntry,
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
          />
        ) : (
          <TimelinePage
            entries={state.entries}
            active={state.active}
            categories={state.categories}
            onUpdateEntry={updateEntry}
            onDeleteEntry={deleteEntry}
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
            <Timer size={16} />
            <span>Track</span>
          </button>
          <button
            type="button"
            className={`tt-tab ${page === 'timeline' ? 'is-active' : ''}`}
            onClick={() => setPage('timeline')}
          >
            <List size={16} />
            <span>Day Log</span>
            {todayCount > 0 && <span className="tt-tab-count">{todayCount}</span>}
          </button>
        </div>
      </nav>
    </div>
  );
};
