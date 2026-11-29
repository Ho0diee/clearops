import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Layers,
  List,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { getCategoryColor } from '../utils/categoryColors';
import {
  addDaysIso,
  computeDayGaps,
  formatDurationBrief,
  formatHms,
  formatShortDateHeader,
  formatShortTime,
  getLocalDateIso,
} from '../utils/time';
import { DayCalendarView } from './DayCalendarView';

interface TimelinePageProps {
  entries: TimeEntry[];
  active: ActiveSession;
  categories: string[];
  onUpdateEntry: (id: string, patch: { category?: string; task?: string; notes?: string }) => void;
  onDeleteEntry: (id: string) => void;
}

export const TimelinePage: React.FC<TimelinePageProps> = ({
  entries,
  active,
  categories,
  onUpdateEntry,
  onDeleteEntry,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateIso());
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [sortByCategory, setSortByCategory] = useState<boolean>(false);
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

  const wakeStartMs =
    dayEntries.length > 0
      ? dayEntries[0].startMs
      : isToday && active.mode === 'running'
      ? active.startedAtMs
      : null;

  const categoryListGroups = useMemo(() => {
    if (!sortByCategory) return [];
    const map = new Map<
      string,
      { category: string; items: TimeEntry[]; includesLive: boolean; totalMs: number }
    >();

    for (const e of dayEntries) {
      const dur = Math.max(0, e.endMs - e.startMs);
      const existing = map.get(e.category);
      if (!existing) {
        map.set(e.category, {
          category: e.category,
          items: [e],
          includesLive: false,
          totalMs: dur,
        });
      } else {
        existing.items.push(e);
        existing.totalMs += dur;
      }
    }

    if (isToday && active.mode === 'running') {
      const existing = map.get(active.category);
      if (!existing) {
        map.set(active.category, {
          category: active.category,
          items: [],
          includesLive: true,
          totalMs: runningMsToday,
        });
      } else {
        existing.includesLive = true;
        existing.totalMs += runningMsToday;
      }
    }

    const totalMs = Math.max(1, totalTrackedMs);
    return Array.from(map.values())
      .sort((a, b) => b.totalMs - a.totalMs)
      .map((g) => ({
        ...g,
        pct: Math.round((g.totalMs / totalMs) * 100),
      }));
  }, [sortByCategory, dayEntries, isToday, active, runningMsToday, totalTrackedMs]);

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

  const renderEntryCard = (entry: TimeEntry) => {
    const isCollapsed = Boolean(collapsedIds[entry.id]);
    const isEditing = editingId === entry.id;
    const durMs = Math.max(0, entry.endMs - entry.startMs);
    const theme = getCategoryColor(entry.category);
    const editOptions =
      editCategory && !categories.includes(editCategory)
        ? [editCategory, ...categories]
        : categories;

    return (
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
                <span
                  className="tt-category-chip"
                  style={{
                    background: theme.chipBg,
                    borderColor: theme.border,
                    color: theme.text,
                  }}
                >
                  {entry.category}
                </span>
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
    );
  };

  const renderLiveCard = () => {
    if (!(isToday && active.mode === 'running')) return null;
    const theme = getCategoryColor(active.category);
    return (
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
                <span
                  className="tt-category-chip"
                  style={{
                    background: theme.chipBg,
                    borderColor: theme.border,
                    color: theme.text,
                  }}
                >
                  {active.category}
                </span>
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
    );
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
            <span className="tt-date-title">{formatShortDateHeader(selectedDate)}</span>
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

        <div className="tt-log-controls">
          <div className="tt-view-seg" role="tablist" aria-label="Day Log view">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              className={`tt-view-btn ${viewMode === 'list' ? 'is-active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={14} />
              <span>List</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              className={`tt-view-btn ${viewMode === 'calendar' ? 'is-active' : ''}`}
              onClick={() => setViewMode('calendar')}
            >
              <CalendarDays size={14} />
              <span>Calendar</span>
            </button>
          </div>

          <button
            type="button"
            aria-pressed={sortByCategory}
            className={`tt-sort-toggle ${sortByCategory ? 'is-active' : ''}`}
            onClick={() => setSortByCategory((v) => !v)}
          >
            <Layers size={14} />
            <span>By Category</span>
          </button>
        </div>

        <div className="tt-summary-strip">
          <span>
            {wakeStartMs !== null ? `Up ${formatShortTime(wakeStartMs)} · ` : ''}
            {totalItemsCount} {totalItemsCount === 1 ? 'block' : 'blocks'} ·{' '}
            {formatDurationBrief(totalTrackedMs)} tracked
          </span>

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
        </div>
      </section>

      {viewMode === 'calendar' ? (
        <DayCalendarView
          entries={dayEntries}
          active={active}
          isToday={isToday}
          nowMs={nowMs}
          sortByCategory={sortByCategory}
          categories={categories}
          onUpdateEntry={onUpdateEntry}
          onDeleteEntry={onDeleteEntry}
        />
      ) : (
        <div className="tt-timeline-list">
          {dayEntries.length === 0 && !(isToday && active.mode !== 'idle') && (
            <div className="tt-card tt-empty-day">
              Nothing logged for {formatShortDateHeader(selectedDate)} yet.
            </div>
          )}

          {sortByCategory ? (
            categoryListGroups.map((group) => {
              const theme = getCategoryColor(group.category);
              return (
                <div key={group.category} className="tt-cat-group">
                  <div
                    className="tt-cat-group-header"
                    style={{
                      background: theme.bg,
                      borderColor: theme.border,
                      borderLeftColor: theme.accent,
                      color: theme.text,
                    }}
                  >
                    <span className="tt-cat-group-name">{group.category}</span>
                    <span className="tt-cat-group-stats">
                      {formatDurationBrief(group.totalMs)} · {group.pct}%
                    </span>
                  </div>
                  <div className="tt-cat-group-blocks">
                    {group.items.map((entry) => (
                      <React.Fragment key={entry.id}>{renderEntryCard(entry)}</React.Fragment>
                    ))}
                    {group.includesLive && renderLiveCard()}
                  </div>
                </div>
              );
            })
          ) : (
            <>
              {dayEntries.map((entry) => {
                const gapAfter = gapsByAfterEntryId[entry.id];
                return (
                  <React.Fragment key={entry.id}>
                    {renderEntryCard(entry)}
                    {gapAfter && (
                      <div className="tt-gap-divider">
                        <AlertTriangle size={13} />
                        <span>
                          Empty gap: {formatShortTime(gapAfter.startMs)} –{' '}
                          {formatShortTime(gapAfter.endMs)} (
                          {formatDurationBrief(gapAfter.durationMs)})
                        </span>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
              {renderLiveCard()}
            </>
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
      )}
    </div>
  );
};
