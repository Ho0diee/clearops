import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Layers,
  List,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { AutoGrowInput } from './AutoGrowInput';
import { ActiveSession, TimeEntry } from '../types/tracker';
import {
  CATEGORY_COLOR_PALETTE,
  getCategoryColor,
  getSubcategoryColor,
} from '../utils/categoryColors';
import {
  addDaysIso,
  computeDayGaps,
  computeLocalFireAtMs,
  formatDurationBrief,
  formatHms,
  formatShortDateHeader,
  formatShortTime,
  formatTimeInputValue,
  getLocalDateIso,
} from '../utils/time';

interface TimelinePageProps {
  entries: TimeEntry[];
  active: ActiveSession;
  categories: string[];
  categoryColors: Record<string, string>;
  onUpdateEntry: (
    id: string,
    patch: {
      category?: string;
      task?: string;
      notes?: string;
      startMs?: number;
      endMs?: number;
      adjustPrevEntryId?: string | null;
      adjustNextEntryId?: string | null;
      adjustLiveStart?: boolean;
    },
  ) => void;
  onDeleteEntry: (id: string) => void;
  onRenameCategory: (oldCategory: string, newCategory: string) => void;
  onRenameSubcategory: (
    category: string,
    oldSubcategory: string,
    newSubcategory: string,
  ) => void;
  onSetCategoryColor: (categoryName: string, colorId: string) => void;
}

type DayLogViewMode = 'by-time' | 'by-category';

interface SubcategorySessionItem {
  id: string;
  entry: TimeEntry | null;
  startMs: number;
  endMs: number;
  durationMs: number;
  notes: string;
  isLive: boolean;
}

interface SubcategoryGroup {
  key: string;
  taskLabel: string;
  totalMs: number;
  items: SubcategorySessionItem[];
}

interface CategoryGroup {
  category: string;
  totalMs: number;
  sessionCount: number;
  subcategories: SubcategoryGroup[];
}

export function TimelinePage({
  entries,
  active,
  categories,
  categoryColors,
  onUpdateEntry,
  onDeleteEntry,
  onRenameCategory,
  onRenameSubcategory,
  onSetCategoryColor,
}: TimelinePageProps) {
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateIso());
  const [viewMode, setViewMode] = useState<DayLogViewMode>('by-category');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedSubcategories, setExpandedSubcategories] = useState<Set<string>>(
    () => new Set(),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState('');
  const [editTask, setEditTask] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [linkPrevNeighbor, setLinkPrevNeighbor] = useState(true);
  const [linkNextNeighbor, setLinkNextNeighbor] = useState(true);
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);
  const [renamingSubcategory, setRenamingSubcategory] = useState<{
    category: string;
    taskLabel: string;
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const todayIso = getLocalDateIso(nowMs);
  const isToday = selectedDate === todayIso;

  const dayEntries = useMemo(
    () =>
      entries
        .filter((e) => e.date === selectedDate)
        .sort((a, b) => a.startMs - b.startMs),
    [entries, selectedDate],
  );

  const showLiveToday =
    isToday && active.mode === 'running' && active.startedAtMs <= nowMs;
  const showNegativeToday =
    isToday && active.mode === 'negative' && active.stoppedAtMs <= nowMs;

  const liveDurationMs =
    showLiveToday && active.mode === 'running'
      ? Math.max(0, nowMs - active.startedAtMs)
      : 0;

  const completedTotalMs = useMemo(
    () => dayEntries.reduce((sum, e) => sum + Math.max(0, e.endMs - e.startMs), 0),
    [dayEntries],
  );

  const totalTrackedMs = completedTotalMs + liveDurationMs;

  const gapReport = useMemo(() => {
    const list: TimeEntry[] = [...dayEntries];
    if (showLiveToday && active.mode === 'running') {
      list.push({
        id: '__live__',
        date: selectedDate,
        startMs: active.startedAtMs,
        endMs: nowMs,
        category: active.category,
        task: active.task,
        notes: active.notes,
        createdAtMs: active.startedAtMs,
        updatedAtMs: nowMs,
      });
    }
    return computeDayGaps(list);
  }, [dayEntries, showLiveToday, active, nowMs, selectedDate]);

  const categoryGroups = useMemo<CategoryGroup[]>(() => {
    const catMap = new Map<
      string,
      {
        totalMs: number;
        sessionCount: number;
        subMap: Map<string, SubcategoryGroup>;
      }
    >();

    const addItem = (
      rawCat: string,
      rawTask: string,
      item: SubcategorySessionItem,
    ) => {
      const cat = rawCat.trim() || 'Uncategorized';
      const taskLabel = rawTask.trim() || 'General';
      const subKey = taskLabel.toLowerCase();

      let catBucket = catMap.get(cat);
      if (!catBucket) {
        catBucket = { totalMs: 0, sessionCount: 0, subMap: new Map() };
        catMap.set(cat, catBucket);
      }
      catBucket.totalMs += item.durationMs;
      catBucket.sessionCount += 1;

      let subBucket = catBucket.subMap.get(subKey);
      if (!subBucket) {
        subBucket = { key: subKey, taskLabel, totalMs: 0, items: [] };
        catBucket.subMap.set(subKey, subBucket);
      }
      subBucket.totalMs += item.durationMs;
      subBucket.items.push(item);
    };

    for (const entry of dayEntries) {
      addItem(entry.category, entry.task, {
        id: entry.id,
        entry,
        startMs: entry.startMs,
        endMs: entry.endMs,
        durationMs: Math.max(0, entry.endMs - entry.startMs),
        notes: entry.notes,
        isLive: false,
      });
    }

    if (showLiveToday && active.mode === 'running') {
      addItem(active.category, active.task, {
        id: '__live__',
        entry: null,
        startMs: active.startedAtMs,
        endMs: nowMs,
        durationMs: liveDurationMs,
        notes: active.notes,
        isLive: true,
      });
    }

    return Array.from(catMap.entries())
      .map(([category, bucket]) => ({
        category,
        totalMs: bucket.totalMs,
        sessionCount: bucket.sessionCount,
        subcategories: Array.from(bucket.subMap.values())
          .map((sub) => ({
            ...sub,
            items: [...sub.items].sort((a, b) => a.startMs - b.startMs),
          }))
          .sort((a, b) => b.totalMs - a.totalMs),
      }))
      .sort((a, b) => b.totalMs - a.totalMs);
  }, [dayEntries, showLiveToday, active, nowMs, liveDurationMs]);

  const maxCategoryMs = useMemo(
    () => categoryGroups.reduce((m, g) => Math.max(m, g.totalMs), 1),
    [categoryGroups],
  );

  const toggleExpand = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleCategoryExpand = (cat: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const startRenameCategory = (category: string) => {
    setRenamingSubcategory(null);
    setRenamingCategory(category);
    setRenameDraft(category);
  };

  const submitRenameCategory = (oldCategory: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== oldCategory) {
      onRenameCategory(oldCategory, trimmed);
    }
    setRenamingCategory(null);
  };

  const startRenameSubcategory = (category: string, taskLabel: string) => {
    setRenamingCategory(null);
    setRenamingSubcategory({ category, taskLabel });
    setRenameDraft(taskLabel === 'General' ? '' : taskLabel);
  };

  const submitRenameSubcategory = (category: string, oldSubcategory: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== oldSubcategory) {
      onRenameSubcategory(category, oldSubcategory, trimmed);
    }
    setRenamingSubcategory(null);
  };

  const cancelRename = () => {
    setRenamingCategory(null);
    setRenamingSubcategory(null);
  };

  const toggleSubcategoryExpand = (subCompoundKey: string) => {
    setExpandedSubcategories((prev) => {
      const next = new Set(prev);
      if (next.has(subCompoundKey)) {
        next.delete(subCompoundKey);
      } else {
        next.add(subCompoundKey);
      }
      return next;
    });
  };

  const getEntryNeighbors = (entry: TimeEntry) => {
    const idx = dayEntries.findIndex((e) => e.id === entry.id);
    const prevEntry = idx > 0 ? dayEntries[idx - 1] : null;
    const nextEntry = idx >= 0 && idx < dayEntries.length - 1 ? dayEntries[idx + 1] : null;
    const nextIsLive =
      !nextEntry && showLiveToday && active.mode === 'running' && idx === dayEntries.length - 1;
    return { prevEntry, nextEntry, nextIsLive };
  };

  const startEditing = (entry: TimeEntry) => {
    const { prevEntry, nextEntry, nextIsLive } = getEntryNeighbors(entry);
    setEditingId(entry.id);
    setEditCategory(entry.category);
    setEditTask(entry.task);
    setEditNotes(entry.notes);
    setEditStartTime(formatTimeInputValue(entry.startMs));
    setEditEndTime(formatTimeInputValue(entry.endMs));
    setLinkPrevNeighbor(
      Boolean(prevEntry && Math.abs(entry.startMs - prevEntry.endMs) <= 2 * 60_000),
    );
    setLinkNextNeighbor(
      Boolean(
        (nextEntry && Math.abs(nextEntry.startMs - entry.endMs) <= 2 * 60_000) ||
          (nextIsLive &&
            active.mode === 'running' &&
            Math.abs(active.startedAtMs - entry.endMs) <= 2 * 60_000),
      ),
    );
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      next.delete(entry.id);
      return next;
    });
  };

  const cancelEditing = () => {
    setEditingId(null);
  };

  const resolveEditedTimes = (
    entry: TimeEntry,
  ): {
    startMs: number;
    endMs: number;
    startChanged: boolean;
    endChanged: boolean;
    valid: boolean;
  } => {
    const origStartStr = formatTimeInputValue(entry.startMs);
    const origEndStr = formatTimeInputValue(entry.endMs);
    const startChanged = editStartTime !== origStartStr;
    const endChanged = editEndTime !== origEndStr;
    const startMs = startChanged
      ? computeLocalFireAtMs(entry.date, editStartTime)
      : entry.startMs;
    const endMs = endChanged
      ? computeLocalFireAtMs(entry.date, editEndTime)
      : entry.endMs;
    const valid = startMs > 0 && endMs > startMs;
    return { startMs, endMs, startChanged, endChanged, valid };
  };

  const saveEditing = (entry: TimeEntry) => {
    const { startMs, endMs, startChanged, endChanged, valid } = resolveEditedTimes(entry);
    if (!valid) return;
    const { prevEntry, nextEntry, nextIsLive } = getEntryNeighbors(entry);
    const canAdjustPrev = Boolean(
      startChanged && linkPrevNeighbor && prevEntry && startMs > prevEntry.startMs + 1000,
    );
    const canAdjustNext = Boolean(
      endChanged && linkNextNeighbor && nextEntry && nextEntry.endMs > endMs + 1000,
    );
    const canAdjustLive = Boolean(
      endChanged && linkNextNeighbor && nextIsLive && endMs <= nowMs,
    );

    onUpdateEntry(entry.id, {
      category: editCategory,
      task: editTask.trim(),
      notes: editNotes.trim(),
      startMs,
      endMs,
      adjustPrevEntryId: canAdjustPrev && prevEntry ? prevEntry.id : null,
      adjustNextEntryId: canAdjustNext && nextEntry ? nextEntry.id : null,
      adjustLiveStart: canAdjustLive,
    });
    setEditingId(null);
  };

  const editCategories = useMemo(() => {
    const list = [...categories];
    if (editCategory && !list.includes(editCategory)) {
      list.push(editCategory);
    }
    return list;
  }, [categories, editCategory]);

  const renderEditForm = (entry: TimeEntry) => {
    const { startMs, endMs, startChanged, endChanged, valid: timesValid } =
      resolveEditedTimes(entry);
    const { prevEntry, nextEntry, nextIsLive } = getEntryNeighbors(entry);
    const prevCanAdjust = Boolean(prevEntry && startMs > prevEntry.startMs + 1000);
    const nextCanAdjust = Boolean(nextEntry && nextEntry.endMs > endMs + 1000);
    const liveCanAdjust = Boolean(nextIsLive && endMs <= nowMs);

    return (
      <div className="tt-edit-box">
        <div className="tt-edit-time-row">
          <label className="tt-edit-time-field">
            <span className="tt-label">Start</span>
            <input
              type="time"
              className="tt-input tt-time-input"
              value={editStartTime}
              onChange={(e) => {
                const val = e.target.value;
                setEditStartTime(val);
                if (prevEntry) {
                  const parsed = computeLocalFireAtMs(entry.date, val);
                  if (parsed > 0 && parsed < prevEntry.endMs) {
                    setLinkPrevNeighbor(true);
                  }
                }
              }}
              aria-label="Start time"
            />
          </label>
          <label className="tt-edit-time-field">
            <span className="tt-label">End</span>
            <input
              type="time"
              className="tt-input tt-time-input"
              value={editEndTime}
              onChange={(e) => {
                const val = e.target.value;
                setEditEndTime(val);
                const parsed = computeLocalFireAtMs(entry.date, val);
                if (nextEntry && parsed > nextEntry.startMs) {
                  setLinkNextNeighbor(true);
                } else if (
                  nextIsLive &&
                  active.mode === 'running' &&
                  parsed > active.startedAtMs
                ) {
                  setLinkNextNeighbor(true);
                }
              }}
              aria-label="End time"
            />
          </label>
        </div>
        {!timesValid && (
          <div className="tt-time-adjust-error">End time must be after start time.</div>
        )}
        {timesValid && startChanged && prevEntry && (
          <label className="tt-time-adjust-link-row">
            <input
              type="checkbox"
              checked={linkPrevNeighbor && prevCanAdjust}
              disabled={!prevCanAdjust}
              onChange={(e) => setLinkPrevNeighbor(e.target.checked)}
            />
            <span className="tt-time-adjust-link-text">
              <span className="tt-time-adjust-link-label">
                {prevCanAdjust
                  ? `Also move previous task end to ${formatShortTime(startMs)}?`
                  : `Earlier than previous task start (${formatShortTime(prevEntry.startMs)})`}
              </span>
              <span className="tt-time-adjust-link-meta">
                {prevEntry.task || prevEntry.category} ·{' '}
                {formatShortTime(prevEntry.startMs)} – {formatShortTime(prevEntry.endMs)}
                {linkPrevNeighbor && prevCanAdjust
                  ? ` → ${formatShortTime(startMs)}`
                  : ''}
              </span>
            </span>
          </label>
        )}
        {timesValid && endChanged && nextEntry && (
          <label className="tt-time-adjust-link-row">
            <input
              type="checkbox"
              checked={linkNextNeighbor && nextCanAdjust}
              disabled={!nextCanAdjust}
              onChange={(e) => setLinkNextNeighbor(e.target.checked)}
            />
            <span className="tt-time-adjust-link-text">
              <span className="tt-time-adjust-link-label">
                {nextCanAdjust
                  ? `Also move next task start to ${formatShortTime(endMs)}?`
                  : `Later than next task end (${formatShortTime(nextEntry.endMs)})`}
              </span>
              <span className="tt-time-adjust-link-meta">
                {nextEntry.task || nextEntry.category} ·{' '}
                {formatShortTime(nextEntry.startMs)}
                {linkNextNeighbor && nextCanAdjust
                  ? ` → ${formatShortTime(endMs)}`
                  : ''}{' '}
                – {formatShortTime(nextEntry.endMs)}
              </span>
            </span>
          </label>
        )}
        {timesValid && endChanged && nextIsLive && active.mode === 'running' && (
          <label className="tt-time-adjust-link-row">
            <input
              type="checkbox"
              checked={linkNextNeighbor && liveCanAdjust}
              disabled={!liveCanAdjust}
              onChange={(e) => setLinkNextNeighbor(e.target.checked)}
            />
            <span className="tt-time-adjust-link-text">
              <span className="tt-time-adjust-link-label">
                {liveCanAdjust
                  ? `Also move live task start to ${formatShortTime(endMs)}?`
                  : 'End time is in the future'}
              </span>
              <span className="tt-time-adjust-link-meta">
                {active.task || active.category} (Live) ·{' '}
                {formatShortTime(active.startedAtMs)}
                {linkNextNeighbor && liveCanAdjust
                  ? ` → ${formatShortTime(endMs)}`
                  : ''}{' '}
                – Now
              </span>
            </span>
          </label>
        )}
        <select
          className="tt-select tt-select-sm"
          value={editCategory}
          onChange={(e) => setEditCategory(e.target.value)}
          aria-label="Category"
        >
          {editCategories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <AutoGrowInput
          className="tt-input"
          value={editTask}
          onChange={setEditTask}
          placeholder="Task"
          aria-label="Exact task"
        />
        <textarea
          className="tt-textarea tt-textarea-sm"
          value={editNotes}
          onChange={(e) => setEditNotes(e.target.value)}
          placeholder="Exact notes"
          rows={3}
          aria-label="Exact notes"
        />
        <div className="tt-edit-actions">
          <button
            type="button"
            className="tt-btn-sm tt-btn-save"
            disabled={!timesValid}
            onClick={() => saveEditing(entry)}
          >
            <Check size={14} strokeWidth={2.5} />
            Save
          </button>
          <button
            type="button"
            className="tt-btn-sm tt-btn-ghost"
            onClick={cancelEditing}
          >
            <X size={14} strokeWidth={2.5} />
            Cancel
          </button>
        </div>
      </div>
    );
  };

  const renderEntryCard = (entry: TimeEntry) => {
    const isExpanded = editingId === entry.id || !collapsedIds.has(entry.id);
    const isEditing = editingId === entry.id;
    const durMs = Math.max(0, entry.endMs - entry.startMs);
    const entryColor = getCategoryColor(entry.category, categoryColors);

    return (
      <div key={entry.id} className="tt-card tt-entry-card">
        <div className="tt-entry-top">
          <button
            type="button"
            className="tt-entry-toggle"
            onClick={() => toggleExpand(entry.id)}
            aria-expanded={isExpanded}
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
                    backgroundColor: entryColor.chipBg,
                    borderColor: entryColor.border,
                    color: entryColor.text,
                  }}
                >
                  {entry.category}
                </span>
                {entry.task && <span className="tt-task-title">{entry.task}</span>}
              </div>
              <span className="tt-chevron" aria-hidden="true">
                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </span>
            </div>
          </button>
        </div>

        {isExpanded && (
          <div className="tt-entry-body">
            {isEditing ? (
              renderEditForm(entry)
            ) : (
              <div className="tt-notes-row">
                <p className={`tt-entry-notes ${entry.notes ? '' : 'is-empty'}`}>
                  {entry.notes || 'No notes'}
                </p>
                <div className="tt-entry-actions">
                  <button
                    type="button"
                    className="tt-action-icon"
                    onClick={() => startEditing(entry)}
                    aria-label="Edit entry"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="tt-action-icon is-danger"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label="Delete entry"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderLiveCard = () => {
    if (!showLiveToday || active.mode !== 'running') return null;
    const isExpanded = !collapsedIds.has('__live__');

    return (
      <div className="tt-card tt-entry-card is-live">
        <div className="tt-entry-top">
          <button
            type="button"
            className="tt-entry-toggle"
            onClick={() => toggleExpand('__live__')}
            aria-expanded={isExpanded}
          >
            <div className="tt-entry-headline">
              <span className="tt-entry-range">
                {formatShortTime(active.startedAtMs)} – Now
              </span>
              <span className="tt-entry-dur is-live">
                {formatHms(liveDurationMs)}
              </span>
            </div>
            <div className="tt-entry-category-row">
              <div className="tt-entry-cat-task">
                <span className="tt-category-chip is-live">{active.category}</span>
                {active.task && <span className="tt-task-title">{active.task}</span>}
              </div>
              <span className="tt-live-tag">Live</span>
            </div>
          </button>
        </div>
        {isExpanded && active.notes && (
          <div className="tt-entry-body">
            <p className="tt-entry-notes">{active.notes}</p>
          </div>
        )}
      </div>
    );
  };

  const totalSessionCount = dayEntries.length + (showLiveToday ? 1 : 0);
  const hasAnyContent = dayEntries.length > 0 || showLiveToday || showNegativeToday;

  const DAY_SPAN_MS = 18 * 60 * 60 * 1000;
  const dayStartMs = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1, 6, 0, 0, 0).getTime();
  }, [selectedDate]);

  const dayBarBlocks = useMemo(() => {
    const raw: Array<{ id: string; start: number; end: number; category: string; live: boolean }> =
      dayEntries.map((e) => ({
        id: e.id,
        start: e.startMs,
        end: e.endMs,
        category: e.category,
        live: false,
      }));
    if (showLiveToday && active.mode === 'running') {
      raw.push({
        id: '__live__',
        start: active.startedAtMs,
        end: nowMs,
        category: active.category,
        live: true,
      });
    }
    const dayEndMs = dayStartMs + DAY_SPAN_MS;
    return raw
      .map((b) => {
        const s = Math.max(b.start, dayStartMs);
        const e = Math.min(b.end, dayEndMs);
        if (e <= s) return null;
        return {
          ...b,
          left: ((s - dayStartMs) / DAY_SPAN_MS) * 100,
          width: Math.max(0.6, ((e - s) / DAY_SPAN_MS) * 100),
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
  }, [dayEntries, showLiveToday, active, nowMs, dayStartMs, DAY_SPAN_MS]);

  const nowPct =
    isToday && nowMs >= dayStartMs && nowMs <= dayStartMs + DAY_SPAN_MS
      ? ((nowMs - dayStartMs) / DAY_SPAN_MS) * 100
      : null;

  const relativeDayLabel = (() => {
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const [sy, sm, sd] = selectedDate.split('-').map(Number);
    const diff = Math.round(
      (Date.UTC(sy, sm - 1, sd) - Date.UTC(ty, tm - 1, td)) / 86_400_000,
    );
    if (diff === 0) return 'Today';
    if (diff === -1) return 'Yesterday';
    if (diff === 1) return 'Tomorrow';
    return diff < 0 ? `${Math.abs(diff)} days ago` : `In ${diff} days`;
  })();

  return (
    <div className="tt-page tl-page">
      <header className="tl-header">
        <button
          type="button"
          className="tl-arrow"
          onClick={() => setSelectedDate((d) => addDaysIso(d, -1))}
          aria-label="Previous day"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="tl-title-wrap">
          <h1 className="tl-title">{formatShortDateHeader(selectedDate)}</h1>
          <span className={`tl-sub ${isToday ? 'is-today' : ''}`}>{relativeDayLabel}</span>
        </div>
        <button
          type="button"
          className="tl-arrow"
          onClick={() => setSelectedDate((d) => addDaysIso(d, 1))}
          aria-label="Next day"
        >
          <ChevronRight size={18} />
        </button>
      </header>

      <section className="tl-summary" aria-label="Day summary">
        <div className="tl-stats">
          <div className="tl-stat">
            <span className="tl-stat-value">{formatDurationBrief(totalTrackedMs)}</span>
            <span className="tl-stat-label">Tracked</span>
          </div>
          <div className="tl-stat">
            <span className="tl-stat-value">{totalSessionCount}</span>
            <span className="tl-stat-label">
              {totalSessionCount === 1 ? 'Session' : 'Sessions'}
            </span>
          </div>
          <div className={`tl-stat ${gapReport.totalGapMs > 0 ? 'is-warn' : ''}`}>
            <span className="tl-stat-value">
              {gapReport.totalGapMs > 0 ? formatDurationBrief(gapReport.totalGapMs) : '—'}
            </span>
            <span className="tl-stat-label">Unlogged</span>
          </div>
        </div>

        <div className="tl-daybar" aria-hidden="true">
          {dayBarBlocks.map((b) => (
            <span
              key={b.id}
              className={`tl-daybar-block ${b.live ? 'is-live' : ''}`}
              style={{
                left: `${b.left}%`,
                width: `${b.width}%`,
                backgroundColor: getCategoryColor(b.category, categoryColors).accent,
              }}
            />
          ))}
          {nowPct !== null && <span className="tl-daybar-now" style={{ left: `${nowPct}%` }} />}
        </div>
        <div className="tl-daybar-ticks" aria-hidden="true">
          <span>6a</span>
          <span>12p</span>
          <span>6p</span>
          <span>12a</span>
        </div>

        <div className="tt-log-view-switcher" role="tablist" aria-label="Day log view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'by-time'}
            className={`tt-log-view-btn ${viewMode === 'by-time' ? 'is-active' : ''}`}
            onClick={() => setViewMode('by-time')}
          >
            <List size={15} />
            By time
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'by-category'}
            className={`tt-log-view-btn ${viewMode === 'by-category' ? 'is-active' : ''}`}
            onClick={() => setViewMode('by-category')}
          >
            <Layers size={15} />
            By category
          </button>
        </div>
      </section>

      {!hasAnyContent ? (
        <div className="tt-card tt-empty-day">
          No entries on {formatShortDateHeader(selectedDate)}.
        </div>
      ) : viewMode === 'by-category' ? (
        <section className="tt-timeline-list">
          {categoryGroups.map((group) => {
            const catColor = getCategoryColor(group.category, categoryColors);
            const isExpanded =
              expandedCategories.has(group.category) ||
              group.subcategories.some((sub) =>
                sub.items.some((item) => item.entry !== null && editingId === item.entry.id),
              );
            const isRenamingCat = renamingCategory === group.category;
            const pct = Math.max(
              4,
              Math.round((group.totalMs / maxCategoryMs) * 100),
            );
            const subCount = group.subcategories.length;

            return (
              <div
                key={group.category}
                className="tt-card tt-cat-accordion-card"
                style={{
                  borderColor: catColor.border,
                  borderLeftColor: catColor.accent,
                }}
              >
                <div
                  className="tt-cat-header-box"
                  style={{
                    backgroundColor: catColor.bg,
                    color: catColor.text,
                  }}
                >
                  {isRenamingCat ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
                      <div className="tt-cat-rename-row">
                        <input
                          type="text"
                          className="tt-cat-rename-input"
                          value={renameDraft}
                          autoFocus
                          aria-label="Rename category"
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              submitRenameCategory(group.category);
                            } else if (e.key === 'Escape') {
                              cancelRename();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="tt-cat-rename-btn is-save"
                          onClick={() => submitRenameCategory(group.category)}
                          aria-label="Save category name"
                        >
                          <Check size={14} strokeWidth={2.5} />
                        </button>
                        <button
                          type="button"
                          className="tt-cat-rename-btn"
                          onClick={cancelRename}
                          aria-label="Cancel rename"
                        >
                          <X size={14} strokeWidth={2.5} />
                        </button>
                      </div>
                      <div className="tt-group-color-swatches" role="group" aria-label="Category color">
                        {CATEGORY_COLOR_PALETTE.map((swatch) => (
                          <button
                            key={swatch.id}
                            type="button"
                            className={`tt-group-color-swatch ${
                              catColor.id === swatch.id ? 'is-picked' : ''
                            }`}
                            style={{ backgroundColor: swatch.accent }}
                            aria-label={`${swatch.label} color`}
                            onClick={() => onSetCategoryColor(group.category, swatch.id)}
                          />
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="tt-cat-accordion-top">
                      <button
                        type="button"
                        className="tt-cat-header-main"
                        onClick={() => toggleCategoryExpand(group.category)}
                        aria-expanded={isExpanded}
                      >
                        <div className="tt-cat-accordion-left">
                          <span className="tt-cat-group-name">{group.category}</span>
                          <span className="tt-cat-accordion-count">
                            {subCount}
                          </span>
                        </div>
                        <div className="tt-cat-accordion-right">
                          <span className="tt-cat-group-stats">
                            {formatDurationBrief(group.totalMs)}
                          </span>
                          {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </div>
                      </button>
                      <button
                        type="button"
                        className="tt-cat-head-edit-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRenameCategory(group.category);
                        }}
                        aria-label={`Rename ${group.category}`}
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  )}
                  <div className="tt-cat-bar-track">
                    <div
                      className="tt-cat-bar-fill"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: catColor.accent,
                      }}
                    />
                  </div>
                </div>

                {isExpanded && (
                  <div className="tt-subcat-list">
                    {group.subcategories.map((sub) => {
                      const subColor = getSubcategoryColor(
                        group.category,
                        sub.key,
                        categoryColors,
                      );
                      const subCompoundKey = `${group.category}::${sub.key}`;
                      const isSubExpanded =
                        expandedSubcategories.has(subCompoundKey) ||
                        sub.items.some(
                          (item) => item.entry !== null && editingId === item.entry.id,
                        );
                      const isRenamingSub =
                        renamingSubcategory?.category === group.category &&
                        renamingSubcategory?.taskLabel === sub.taskLabel;

                      return (
                        <div
                          key={sub.key}
                          className="tt-subcat-card"
                          style={{
                            backgroundColor: subColor.bg,
                            borderColor: subColor.border,
                            borderLeftColor: subColor.accent,
                          }}
                        >
                          {isRenamingSub ? (
                            <div className="tt-cat-rename-row">
                              <AutoGrowInput
                                className="tt-cat-rename-input"
                                value={renameDraft}
                                autoFocus
                                moveCursorToEndOnMount
                                aria-label="Rename subcategory"
                                onChange={setRenameDraft}
                                onSubmitEnter={() =>
                                  submitRenameSubcategory(group.category, sub.taskLabel)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    cancelRename();
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="tt-cat-rename-btn is-save"
                                onClick={() =>
                                  submitRenameSubcategory(group.category, sub.taskLabel)
                                }
                                aria-label="Save subcategory name"
                              >
                                <Check size={14} strokeWidth={2.5} />
                              </button>
                              <button
                                type="button"
                                className="tt-cat-rename-btn"
                                onClick={cancelRename}
                                aria-label="Cancel rename"
                              >
                                <X size={14} strokeWidth={2.5} />
                              </button>
                            </div>
                          ) : (
                            <div className="tt-subcat-head-row">
                              <button
                                type="button"
                                className="tt-subcat-head-main"
                                onClick={() => toggleSubcategoryExpand(subCompoundKey)}
                                aria-expanded={isSubExpanded}
                              >
                                <div className="tt-subcat-title-wrap">
                                  <span
                                    className="tt-subcat-dot"
                                    style={{ backgroundColor: subColor.accent }}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="tt-subcat-name"
                                    style={{ color: subColor.text }}
                                  >
                                    {sub.taskLabel}
                                  </span>
                                  <span className="tt-subcat-count">
                                    {sub.items.length}{' '}
                                    {sub.items.length === 1 ? 'session' : 'sessions'}
                                  </span>
                                </div>
                                <span
                                  className="tt-subcat-right"
                                  style={{ color: subColor.text }}
                                >
                                  <span className="tt-subcat-total">
                                    {formatDurationBrief(sub.totalMs)}
                                  </span>
                                  {isSubExpanded ? (
                                    <ChevronUp size={15} />
                                  ) : (
                                    <ChevronDown size={15} />
                                  )}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="tt-cat-head-edit-btn"
                                style={{ color: subColor.text }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startRenameSubcategory(group.category, sub.taskLabel);
                                }}
                                aria-label={`Rename ${sub.taskLabel}`}
                              >
                                <Pencil size={13} />
                              </button>
                            </div>
                          )}

                          {isSubExpanded && (
                            <div className="tt-subcat-sessions">
                              {sub.items.map((item) => {
                                const isEditing =
                                  item.entry !== null && editingId === item.entry.id;

                                return (
                                  <div key={item.id} className="tt-subcat-session">
                                    {isEditing && item.entry ? (
                                      renderEditForm(item.entry)
                                    ) : (
                                      <>
                                        <div className="tt-subcat-session-top">
                                          <span className="tt-subcat-session-time">
                                            {formatShortTime(item.startMs)} –{' '}
                                            {item.isLive
                                              ? 'Now'
                                              : formatShortTime(item.endMs)}
                                          </span>
                                          <div className="tt-subcat-session-right">
                                            <span
                                              className={`tt-subcat-session-dur ${
                                                item.isLive ? 'is-live' : ''
                                              }`}
                                            >
                                              {item.isLive
                                                ? `${formatHms(item.durationMs)} · Live`
                                                : formatDurationBrief(item.durationMs)}
                                            </span>
                                            {!item.isLive && item.entry && (
                                              <div className="tt-entry-actions">
                                                <button
                                                  type="button"
                                                  className="tt-action-icon"
                                                  onClick={() => startEditing(item.entry!)}
                                                  aria-label="Edit entry"
                                                >
                                                  <Pencil size={14} />
                                                </button>
                                                <button
                                                  type="button"
                                                  className="tt-action-icon is-danger"
                                                  onClick={() => onDeleteEntry(item.entry!.id)}
                                                  aria-label="Delete entry"
                                                >
                                                  <Trash2 size={14} />
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                        {item.notes ? (
                                          <p className="tt-entry-notes">{item.notes}</p>
                                        ) : (
                                          <p className="tt-entry-notes is-empty">
                                            No notes
                                          </p>
                                        )}
                                      </>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {showNegativeToday && active.mode === 'negative' && (
            <div className="tt-transition-row">
              Between tasks · −{formatHms(Math.max(0, nowMs - active.stoppedAtMs))}
            </div>
          )}
        </section>
      ) : (
        <section className="tt-timeline-list">
          {dayEntries.map((entry, idx) => {
            const prev = idx > 0 ? dayEntries[idx - 1] : null;
            const gapMs = prev ? Math.max(0, entry.startMs - prev.endMs) : 0;

            return (
              <div key={entry.id} className="tt-timeline-list">
                {gapMs > 1000 && (
                  <div className="tt-gap-divider">
                    <AlertCircle size={13} />
                    Unlogged · {formatDurationBrief(gapMs)}
                  </div>
                )}
                {renderEntryCard(entry)}
              </div>
            );
          })}

          {showLiveToday &&
            active.mode === 'running' &&
            dayEntries.length > 0 &&
            active.startedAtMs - dayEntries[dayEntries.length - 1].endMs > 1000 && (
              <div className="tt-gap-divider">
                <AlertCircle size={13} />
                Unlogged ·{' '}
                {formatDurationBrief(
                  active.startedAtMs - dayEntries[dayEntries.length - 1].endMs,
                )}
              </div>
            )}

          {renderLiveCard()}

          {showNegativeToday && active.mode === 'negative' && (
            <div className="tt-transition-row">
              Between tasks · −{formatHms(Math.max(0, nowMs - active.stoppedAtMs))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
