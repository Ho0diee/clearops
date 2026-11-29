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
    sheetsAuth,
    sheetSyncStatus,
    sheetSyncError,
    lastDataSyncMs,
    startTimer,
    stopTimer,
    updateActiveFields,
    resetNegativeToIdle,
    updateEntry,
    deleteEntry,
    refreshCategories,
    syncDateToDataSheet,
    updateSheetUrls,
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
            className={`tt-sheet-btn ${sheetsAuth.connected ? 'is-connected' : 'is-pending'}`}
            onClick={() => setSheetModalOpen(true)}
            title="Google Sheets sync status & links"
          >
            <Table2 size={14} />
            <span>{sheetsAuth.connected ? 'Sheets ✓' : 'Sheets'}</span>
          </button>
        </div>
      </header>

      <main className="tt-main">
        {page === 'track' ? (
          <TrackPage
            active={state.active}
            categories={state.categories}
            sheetsAuth={sheetsAuth}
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
            sheetsAuth={sheetsAuth}
            sheetSyncStatus={sheetSyncStatus}
            sheetSyncError={sheetSyncError}
            onUpdateEntry={updateEntry}
            onDeleteEntry={deleteEntry}
            onSyncDay={(dateIso) => syncDateToDataSheet(dateIso)}
          />
        )}
      </main>

      <SheetModal
        open={sheetModalOpen}
        categoriesSheetUrl={state.sheetUrl}
        dataSheetUrl={state.dataSheetUrl}
        categories={state.categories}
        sheetsAuth={sheetsAuth}
        loading={categoriesLoading}
        syncingData={sheetSyncStatus === 'syncing'}
        error={categoriesError}
        lastCategoriesSyncMs={state.lastCategoriesSyncMs}
        lastDataSyncMs={lastDataSyncMs}
        onClose={() => setSheetModalOpen(false)}
        onSaveUrls={updateSheetUrls}
        onRefreshCategories={(url) => refreshCategories(url)}
        onSyncTodayToSheet={(dateIso, overrideDataUrl) =>
          syncDateToDataSheet(dateIso, undefined, overrideDataUrl)
        }
      />
    </div>
  );
};
