import React, { useMemo, useState } from 'react';
import { List, Sun, Table2, Timer } from 'lucide-react';
import { useTrackerStore } from './hooks/useTrackerStore';
import { useWakeLock } from './hooks/useWakeLock';
import { TrackPage } from './components/TrackPage';
import { TimelinePage } from './components/TimelinePage';
import { SheetModal } from './components/SheetModal';
import { getLocalDateIso } from './utils/time';

type PageTab = 'track' | 'timeline';

export const App: React.FC = () => {
  const [page, setPage] = useState<PageTab>('track');
  const [sheetModalOpen, setSheetModalOpen] = useState(false);

  const wakeLock = useWakeLock();
  const {
    state,
    categoriesLoading,
    categoriesError,
    startTimer,
    stopTimer,
    updateActiveFields,
    resetNegativeToIdle,
    updateEntry,
    deleteEntry,
    refreshCategories,
  } = useTrackerStore();

  const todayCount = useMemo(() => {
    const today = getLocalDateIso();
    return (
      state.entries.filter((e) => e.date === today).length +
      (state.active.mode === 'running' ? 1 : 0)
    );
  }, [state.entries, state.active.mode]);

  return (
    <div className="tt-shell">
      <header className="tt-topbar">
        <nav className="tt-tabs" aria-label="Primary pages">
          <button
            type="button"
            className={`tt-tab ${page === 'track' ? 'is-active' : ''}`}
            onClick={() => setPage('track')}
          >
            <Timer size={15} />
            <span>Track</span>
          </button>
          <button
            type="button"
            className={`tt-tab ${page === 'timeline' ? 'is-active' : ''}`}
            onClick={() => setPage('timeline')}
          >
            <List size={15} />
            <span>Day Log</span>
            {todayCount > 0 && <span className="tt-tab-count">{todayCount}</span>}
          </button>
        </nav>

        <div className="tt-topbar-right">
          {wakeLock.supported && (
            <button
              type="button"
              className={`tt-wake-pill ${wakeLock.active ? 'is-on' : 'is-off'}`}
              onClick={() => void wakeLock.requestWakeLock()}
              title={
                wakeLock.active
                  ? 'Screen wake lock active (stays on)'
                  : 'Tap to keep screen awake'
              }
            >
              <Sun size={13} />
              <span>{wakeLock.active ? 'Awake' : 'Sleep OK'}</span>
            </button>
          )}

          <button
            type="button"
            className="tt-sheet-btn"
            onClick={() => setSheetModalOpen(true)}
            title="Connect or refresh Google Sheet categories"
          >
            <Table2 size={14} />
            <span>Sheet</span>
          </button>
        </div>
      </header>

      <main className="tt-main">
        {page === 'track' ? (
          <TrackPage
            active={state.active}
            categories={state.categories}
            sheetUrl={state.sheetUrl}
            categoriesLoading={categoriesLoading}
            categoriesError={categoriesError}
            onStart={startTimer}
            onStop={stopTimer}
            onUpdateActiveFields={updateActiveFields}
            onResetToIdle={resetNegativeToIdle}
            onRefreshCategories={() => void refreshCategories()}
            onOpenSheetModal={() => setSheetModalOpen(true)}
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

      <SheetModal
        open={sheetModalOpen}
        initialUrl={state.sheetUrl}
        categories={state.categories}
        loading={categoriesLoading}
        error={categoriesError}
        lastSyncMs={state.lastCategoriesSyncMs}
        onClose={() => setSheetModalOpen(false)}
        onSaveAndSync={(url) => refreshCategories(url)}
      />
    </div>
  );
};
