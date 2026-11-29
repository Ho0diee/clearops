import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { ActiveSession, SheetsAuthStatus, TimeEntry } from '../types/tracker';
import type { SheetSyncStatus } from '../hooks/useTrackerStore';
import {
  addDaysIso,
  computeDayGaps,
  formatDurationBrief,
  formatHms,
  formatShortDateHeader,
  formatShortTime,
  getLocalDateIso,
} from '../utils/time';

interface TimelinePageProps {
  entries: TimeEntry[];
  active: ActiveSession;
  categories: string[];
  sheetsAuth: SheetsAuthStatus;
  sheetSyncStatus: SheetSyncStatus;
  sheetSyncError: string | null;
  onUpdateEntry: (id: string, patch: { category?: string; task?: string; notes?: string }) => void;
  onDeleteEntry: (id: string) => void;
  onSyncDay: (dateIso: string) => Promise<unknown>;
}

export const TimelinePage: React.FC<TimelinePageProps> = ({
  entries,
  active,
  categories,
  sheetsAuth,
  sheetSyncStatus,
  sheetSyncError,
  onUpdateEntry,
  onDeleteEntry,
  onSyncDay,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateIso());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  // Notes start EXPANDED by default
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<string>('');
  const [editTask, setEditTask] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');

  const todayIso = getLocalDateIso(nowMs);
  const isToday = selectedDate === todayIso;

  useEffect(() => {
    if (!isToday || active.mode === 'idle') return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(id);
  }, [isToday, active.mode]);

  const dayEntries = useMemo(() => {
    return entries
      .filter((e) => e.date === selectedDate)
      .sort((a, b) => a.startMs - b.startMs);
  }, [entries, selectedDate]);

  const { gapCount, totalGapMs, gapsByAfterEntryId } = useMemo(
    () => computeDayGaps(dayEntries),
    [dayEntries]
  );

  const runningMsToday =
    isToday && active.mode === 'running'
      ? Math.max(0, nowMs - active.startedAtMs)
      : 0;

  const totalTrackedMs =
    dayEntries.reduce((sum, e) => sum + Math.max(0, e.endMs - e.startMs), 0) +
    runningMsToday;

  const totalItemsCount =
    dayEntries.length + (isToday && active.mode === 'running' ? 1 : 0);

  const toggleExpanded = (entryId: string) => {
    setCollapsedIds((prev) => ({
      ...prev,
      [entryId]: !prev[entryId],
    }));
  };

  const beginEdit = (entry: TimeEntry) => {
    setEditingId(entry.id);
    setEditCategory(entry.category);
    setEditTask(entry.task);
    setEditNotes(entry.notes);
    setCollapsedIds((prev) => ({ ...prev, [entry.id]: false }));
  };

  const saveEdit = (entryId: string) => {
    onUpdateEntry(entryId, {
      category: editCategory,
      task: editTask.trim(),
      notes: editNotes.trim(),
    });
    setEditingId(null);
  };

  return (
    <div className="tt-page">
      <section className="tt-card tt-date-nav-card">
        <div className="tt-date-nav">
          <button
            type="button"
            className="tt-nav-arrow"
            aria-label="Previous day"
            onClick={() => setSelectedDate((d) => addDaysIso(d, -1))}
          >
            <ChevronLeft size={18} />
          </button>

          <button
            type="button"
            className="tt-date-center-btn"
            onClick={() => setSelectedDate(getLocalDateIso())}
            title="Jump to today"
          >
            <span className="tt-date-title">
              {isToday ? `Today · ${formatShortDateHeader(selectedDate)}` : formatShortDateHeader(selectedDate)}
            </span>
          </button>

          <button
            type="button"
            className="tt-nav-arrow"
            aria-label="Next day"
            onClick={() => setSelectedDate((d) => addDaysIso(d, 1))}
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="tt-summary-strip">
          <span>
            {totalItemsCount} {totalItemsCount === 1 ? 'block' : 'blocks'} ·{' '}
            {formatDurationBrief(totalTrackedMs)} tracked
          </span>

          <div className="tt-summary-right">
            {dayEntries.length > 0 && (
              <span className={`tt-gap-badge ${gapCount === 0 ? 'is-clean' : 'is-warn'}`}>
                {gapCount === 0 ? (
                  <>
                    <Check size={13} />
                    <span>No empty spots</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={13} />
                    <span>
                      {gapCount} {gapCount === 1 ? 'gap' : 'gaps'} ({formatDurationBrief(totalGapMs)})
                    </span>
                  </>
                )}
              </span>
            )}

            {sheetsAuth.connected ? (
              <button
                type="button"
                className="tt-sync-pill"
                disabled={sheetSyncStatus === 'syncing'}
                onClick={() => void onSyncDay(selectedDate)}
                title={`Sync ${selectedDate} tab to Intution Data`}
              >
                <RefreshCw
                  size={12}
                  className={sheetSyncStatus === 'syncing' ? 'tt-spin' : ''}
                />
                <span>
                  {sheetSyncStatus === 'syncing'
                    ? 'Syncing…'
                    : sheetSyncStatus === 'synced'
                    ? 'Synced'
                    : 'Sync Sheet'}
                </span>
              </button>
            ) : (
              <a className="tt-sync-pill is-warn" href="/api/schoolwork/oauth?action=start">
                Connect Sheet
              </a>
            )}
          </div>
        </div>

        {sheetSyncError && sheetSyncStatus === 'error' && (
          <div className="tt-error-banner" role="alert">
            <span>{sheetSyncError}</span>
          </div>
        )}
      </section>

      <div className="tt-timeline-list">
        {dayEntries.length === 0 && !(isToday && active.mode !== 'idle') && (
          <div className="tt-card tt-empty-day">
            Nothing logged for {formatShortDateHeader(selectedDate)} yet.
          </div>
        )}

        {dayEntries.map((entry) => {
          const isCollapsed = Boolean(collapsedIds[entry.id]);
          const isEditing = editingId === entry.id;
          const durMs = Math.max(0, entry.endMs - entry.startMs);
          const gapAfter = gapsByAfterEntryId[entry.id];
          const editOptions =
            editCategory && !categories.includes(editCategory)
              ? [editCategory, ...categories]
              : categories;

          return (
            <React.Fragment key={entry.id}>
              <article className="tt-card tt-entry-card">
                <div className="tt-entry-top">
                  <button
                    type="button"
                    className="tt-entry-toggle"
                    onClick={() => toggleExpanded(entry.id)}
                    aria-expanded={!isCollapsed}
                  >
                    <div className="tt-entry-headline">
                      <span className="tt-entry-range">
                        {formatShortTime(entry.startMs)} – {formatShortTime(entry.endMs)}
                      </span>
                      <span className="tt-entry-dur">{formatDurationBrief(durMs)}</span>
                    </div>
                    <div className="tt-entry-category-row">
                      <div className="tt-entry-cat-task">
                        <span className="tt-category-chip">{entry.category}</span>
                        {entry.task && <span className="tt-task-title">{entry.task}</span>}
                      </div>
                      <span className="tt-chevron" aria-hidden="true">
                        {isCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                      </span>
                    </div>
                  </button>
                </div>

                {!isCollapsed && (
                  <div className="tt-entry-body">
                    {isEditing ? (
                      <div className="tt-edit-box">
                        <select
                          className="tt-select tt-select-sm"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                        >
                          {editOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          className="tt-input tt-select-sm"
                          value={editTask}
                          onChange={(e) => setEditTask(e.target.value)}
                          placeholder="Exact task…"
                        />
                        <textarea
                          className="tt-textarea tt-textarea-sm"
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Notes…"
                        />
                        <div className="tt-edit-actions">
                          <button
                            type="button"
                            className="tt-btn-sm tt-btn-save"
                            onClick={() => saveEdit(entry.id)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="tt-btn-sm tt-btn-ghost"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="tt-notes-row">
                        <p className={`tt-entry-notes ${entry.notes ? '' : 'is-empty'}`}>
                          {entry.notes || 'No notes recorded'}
                        </p>
                        <div className="tt-entry-actions">
                          <button
                            type="button"
                            className="tt-action-icon"
                            aria-label="Edit entry"
                            title="Edit"
                            onClick={() => beginEdit(entry)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="tt-action-icon is-danger"
                            aria-label="Delete entry"
                            title="Delete"
                            onClick={() => {
                              if (window.confirm('Delete this time entry?')) {
                                onDeleteEntry(entry.id);
                              }
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>

              {gapAfter && (
                <div className="tt-gap-divider">
                  <AlertTriangle size={13} />
                  <span>
                    Empty gap: {formatShortTime(gapAfter.startMs)} – {formatShortTime(gapAfter.endMs)} (
                    {formatDurationBrief(gapAfter.durationMs)})
                  </span>
                </div>
              )}
            </React.Fragment>
          );
        })}

        {isToday && active.mode === 'running' && (
          <article className="tt-card tt-entry-card is-live">
            <div className="tt-entry-top">
              <div className="tt-entry-toggle is-static">
                <div className="tt-entry-headline">
                  <span className="tt-entry-range">
                    {formatShortTime(active.startedAtMs)} – Now
                  </span>
                  <span className="tt-entry-dur is-live">
                    {formatDurationBrief(runningMsToday)}
                  </span>
                </div>
                <div className="tt-entry-category-row">
                  <div className="tt-entry-cat-task">
                    <span className="tt-category-chip is-live">{active.category}</span>
                    {active.task && <span className="tt-task-title">{active.task}</span>}
                  </div>
                  <span className="tt-live-tag">In progress</span>
                </div>
              </div>
            </div>
            <div className="tt-entry-body">
              <p className={`tt-entry-notes ${active.notes ? '' : 'is-empty'}`}>
                {active.notes || 'Currently tracking…'}
              </p>
            </div>
          </article>
        )}

        {isToday && active.mode === 'negative' && (
          <div className="tt-transition-row">
            <span>
              Typing next task since {formatShortTime(active.stoppedAtMs)} (-
              {formatHms(Math.max(0, nowMs - active.stoppedAtMs))})
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
