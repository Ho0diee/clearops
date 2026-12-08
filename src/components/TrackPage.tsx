import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Pencil, Play, Plus, Square, X } from 'lucide-react';
import { AutoGrowInput } from './AutoGrowInput';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { getSubcategoriesForCategory } from '../utils/defaultSubcategories';
import {
  formatCleanDate,
  formatHms,
  formatShortTime,
  formatTimeInputValue,
  get6AmMsForDate,
  getLocalDateIso,
  parseTimeInputNearMs,
} from '../utils/time';

interface TrackPageProps {
  active: ActiveSession;
  categories: string[];
  categorySubcategories?: Record<string, string[]>;
  entries: TimeEntry[];
  onStart: (category: string, task: string, notes: string) => void;
  onStop: () => void;
  onUpdateActiveFields: (patch: { category?: string; task?: string; notes?: string }) => void;
  onResetToIdle: () => void;
  onAdjustActiveBoundary: (newBoundaryMs: number, adjustPreviousEntryId?: string | null) => void;
  onAddCategory: (name: string) => Promise<{
    ok: boolean;
    category?: string;
    syncedToSheet?: boolean;
    error?: string;
  }>;
  onAddSubcategory: (category: string, name: string) => string | null;
}

const NUDGE_MINUTES = [-30, -15, -10, -5, 5] as const;

type DayClockMode = 'since-6am' | 'until-10pm' | 'until-wind-down';
const DAY_CLOCK_STORAGE_KEY = 'timetrack_day_clock_mode_v1';

function loadDayClockMode(): DayClockMode {
  if (typeof window === 'undefined') return 'since-6am';
  try {
    const raw = window.localStorage.getItem(DAY_CLOCK_STORAGE_KEY);
    if (raw === 'since-6am' || raw === 'until-10pm' || raw === 'until-wind-down') {
      return raw;
    }
  } catch {
    /* ignore */
  }
  return 'since-6am';
}

function getLocalTimeMsForDate(nowMs: number, hours: number, minutes: number): number {
  const dt = new Date(nowMs);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), hours, minutes, 0, 0).getTime();
}

export const TrackPage: React.FC<TrackPageProps> = ({
  active,
  categories,
  categorySubcategories,
  entries,
  onStart,
  onStop,
  onUpdateActiveFields,
  onResetToIdle,
  onAdjustActiveBoundary,
  onAddCategory,
  onAddSubcategory,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [dayClockMode, setDayClockMode] = useState<DayClockMode>(() => loadDayClockMode());
  const [idleCategory, setIdleCategory] = useState<string>(categories[0] || 'Self Inprovement');
  const [idleTask, setIdleTask] = useState<string>('');
  const [idleNotes, setIdleNotes] = useState<string>('');
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [draftBoundaryMs, setDraftBoundaryMs] = useState<number>(0);
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCategoryBusy, setAddingCategoryBusy] = useState(false);
  const [isAddingSubcat, setIsAddingSubcat] = useState(false);
  const [newSubcatName, setNewSubcatName] = useState('');
  const [categoryFeedback, setCategoryFeedback] = useState<{
    kind: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const formAnchorRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (categories.length > 0 && !categories.includes(idleCategory)) {
      setIdleCategory(categories[0]);
    }
  }, [categories, idleCategory]);

  const todayIso = getLocalDateIso(nowMs);
  const dateLabel = formatCleanDate(todayIso);
  const sixAmMs = get6AmMsForDate(nowMs);
  const sinceSixAmDiff = nowMs - sixAmMs;
  const isBeforeSixAm = sinceSixAmDiff < 0;

  let dayClockLabel = isBeforeSixAm ? 'Until 6 AM' : 'Since 6 AM';
  let dayClockValue = `${isBeforeSixAm ? '-' : ''}${formatHms(sinceSixAmDiff)}`;
  if (dayClockMode === 'until-10pm') {
    const tenPmMs = getLocalTimeMsForDate(nowMs, 22, 0);
    const diff = tenPmMs - nowMs;
    dayClockLabel = diff >= 0 ? 'Till 10 PM' : 'Past 10 PM';
    dayClockValue = formatHms(Math.abs(diff));
  } else if (dayClockMode === 'until-wind-down') {
    const windDownMs = getLocalTimeMsForDate(nowMs, 19, 45);
    const diff = windDownMs - nowMs;
    dayClockLabel = diff >= 0 ? 'Till Wind Down' : 'Past Wind Down';
    dayClockValue = formatHms(Math.abs(diff));
  }

  const cycleDayClockMode = () => {
    setDayClockMode((prev) => {
      const next: DayClockMode =
        prev === 'since-6am'
          ? 'until-10pm'
          : prev === 'until-10pm'
          ? 'until-wind-down'
          : 'since-6am';
      try {
        window.localStorage.setItem(DAY_CLOCK_STORAGE_KEY, next);
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const currentCategory =
    active.mode === 'running'
      ? active.category
      : active.mode === 'negative'
      ? active.draftCategory
      : idleCategory;

  const currentTask =
    active.mode === 'running'
      ? active.task
      : active.mode === 'negative'
      ? active.draftTask
      : idleTask;

  const currentNotes =
    active.mode === 'running'
      ? active.notes
      : active.mode === 'negative'
      ? active.draftNotes
      : idleNotes;

  const selectOptions =
    currentCategory && !categories.includes(currentCategory)
      ? [currentCategory, ...categories]
      : categories;

  const lockedSubcategories = useMemo(() => {
    const list = getSubcategoriesForCategory(
      currentCategory,
      categorySubcategories,
      entries
    );
    const trimmedCurrent = currentTask.trim();
    if (
      trimmedCurrent &&
      !list.some((s) => s.toLowerCase() === trimmedCurrent.toLowerCase())
    ) {
      return [trimmedCurrent, ...list];
    }
    return list;
  }, [currentCategory, categorySubcategories, entries, currentTask]);

  const activeBoundaryMs =
    active.mode === 'running'
      ? active.startedAtMs
      : active.mode === 'negative'
      ? active.stoppedAtMs
      : null;

  const previousEntry = useMemo<TimeEntry | null>(() => {
    if (activeBoundaryMs === null) return null;
    let best: TimeEntry | null = null;
    for (const entry of entries) {
      if (entry.startMs >= activeBoundaryMs) continue;
      if (activeBoundaryMs - entry.endMs > 12 * 60 * 60 * 1000) continue;
      if (!best || entry.endMs > best.endMs) {
        best = entry;
      }
    }
    return best;
  }, [activeBoundaryMs, entries]);

  useEffect(() => {
    setIsAdjustOpen(false);
  }, [active.mode]);

  const openAdjustPanel = () => {
    if (activeBoundaryMs === null) return;
    if (isAdjustOpen) {
      setIsAdjustOpen(false);
      return;
    }
    setDraftBoundaryMs(activeBoundaryMs);
    setIsAdjustOpen(true);
  };

  const applyDraftNudge = (deltaMinutes: number) => {
    const nextMs = Math.min(draftBoundaryMs + deltaMinutes * 60 * 1000, nowMs);
    setDraftBoundaryMs(nextMs);
  };

  const handleDraftTimeInputChange = (hhmm: string) => {
    if (!hhmm || activeBoundaryMs === null) return;
    const parsed = parseTimeInputNearMs(hhmm, draftBoundaryMs || activeBoundaryMs, nowMs);
    if (parsed === null) return;
    setDraftBoundaryMs(parsed);
  };

  const adjustError = useMemo<string | null>(() => {
    if (!isAdjustOpen || activeBoundaryMs === null) return null;
    if (draftBoundaryMs > nowMs + 30_000) {
      return 'Cannot set a time in the future.';
    }
    if (previousEntry && draftBoundaryMs <= previousEntry.startMs + 1000) {
      return `Must be after previous task started (${formatShortTime(previousEntry.startMs)}).`;
    }
    return null;
  }, [isAdjustOpen, activeBoundaryMs, draftBoundaryMs, nowMs, previousEntry]);

  const adjustDeltaLabel = useMemo(() => {
    if (activeBoundaryMs === null) return '';
    const diffMin = Math.round((draftBoundaryMs - activeBoundaryMs) / 60_000);
    if (diffMin < 0) return `${Math.abs(diffMin)}m earlier`;
    if (diffMin > 0) return `${diffMin}m later`;
    return 'No change';
  }, [activeBoundaryMs, draftBoundaryMs]);

  const canApplyAdjust =
    isAdjustOpen &&
    activeBoundaryMs !== null &&
    adjustError === null &&
    Math.abs(draftBoundaryMs - activeBoundaryMs) >= 1000;

  const handleApplyAdjust = () => {
    if (!canApplyAdjust) return;
    onAdjustActiveBoundary(
      draftBoundaryMs,
      previousEntry ? previousEntry.id : null
    );
    setIsAdjustOpen(false);
  };

  let taskClockText = '00:00:00';
  let statusText = 'Ready';
  if (active.mode === 'running') {
    taskClockText = formatHms(Math.max(0, nowMs - active.startedAtMs));
    statusText = 'Tracking';
  } else if (active.mode === 'negative') {
    const negMs = Math.max(0, nowMs - active.stoppedAtMs);
    taskClockText = `-${formatHms(negMs)}`;
    statusText = 'Between tasks';
  }

  const focusTaskInput = () => {
    // Task is now a locked subcategory box picker; no keyboard auto-open needed.
  };

  const handlePrimaryAction = () => {
    if (active.mode === 'running') {
      onStop();
      setIdleCategory(active.category);
      setIdleTask('');
      setIdleNotes('');
      focusTaskInput();
      return;
    }

    const catToUse = currentCategory || categories[0] || 'School';
    onStart(catToUse, currentTask, currentNotes);
    focusTaskInput();
  };

  const handleCategoryChange = (value: string) => {
    const allowed = getSubcategoriesForCategory(value, categorySubcategories, entries);
    const keepsTask =
      currentTask.trim().length > 0 &&
      allowed.some((s) => s.toLowerCase() === currentTask.trim().toLowerCase());
    const nextTask = keepsTask ? currentTask : '';
    setIsAddingSubcat(false);
    setNewSubcatName('');

    if (active.mode === 'idle') {
      setIdleCategory(value);
      if (!keepsTask) setIdleTask('');
      return;
    }
    onUpdateActiveFields({ category: value, task: nextTask });
  };

  const handleSubmitNewSubcat = (e: React.FormEvent) => {
    e.preventDefault();
    const added = onAddSubcategory(currentCategory, newSubcatName);
    if (added) {
      handleTaskChange(added);
      setNewSubcatName('');
      setIsAddingSubcat(false);
    }
  };

  useEffect(() => {
    if (!categoryFeedback) return;
    const id = window.setTimeout(() => setCategoryFeedback(null), 3500);
    return () => window.clearTimeout(id);
  }, [categoryFeedback]);

  const handleSubmitNewCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed || addingCategoryBusy) return;
    setAddingCategoryBusy(true);
    setCategoryFeedback(null);
    try {
      const res = await onAddCategory(trimmed);
      if (res.ok && res.category) {
        handleCategoryChange(res.category);
        setNewCategoryName('');
        setIsAddingCategory(false);
        if (res.syncedToSheet) {
          setCategoryFeedback({ kind: 'ok', text: `Added "${res.category}" to sheet` });
        } else {
          setCategoryFeedback({
            kind: 'warn',
            text: res.error || `Added "${res.category}" locally (sheet not synced)`,
          });
        }
      } else if (res.error) {
        setCategoryFeedback({ kind: 'warn', text: res.error });
      }
    } finally {
      setAddingCategoryBusy(false);
    }
  };

  const handleTaskChange = (value: string) => {
    if (active.mode === 'idle') {
      setIdleTask(value);
      return;
    }
    onUpdateActiveFields({ task: value });
  };

  const handleNotesChange = (value: string) => {
    if (active.mode === 'idle') {
      setIdleNotes(value);
      return;
    }
    onUpdateActiveFields({ notes: value });
  };

  const modeClass =
    active.mode === 'negative' ? 'is-negative' : active.mode === 'running' ? 'is-running' : 'is-idle';

  return (
    <div className={`tk-page ${modeClass}`}>
      <header className="tk-header">
        <h1 className="tk-date">{dateLabel}</h1>
        <button
          type="button"
          className="tk-day-clock"
          onClick={cycleDayClockMode}
          aria-label={`${dayClockLabel} ${dayClockValue}. Tap to switch clock mode.`}
        >
          <span>{dayClockLabel}</span>
          <span className="tk-day-clock-value">{dayClockValue}</span>
        </button>
      </header>

      <section className="tk-hero" aria-label="Active task timer">
        <div className="tk-status">
          <span className="tk-status-dot" aria-hidden="true" />
          <span>{statusText}</span>
          {active.mode === 'negative' && (
            <>
              <span className="tk-status-sep" aria-hidden="true">·</span>
              <button
                type="button"
                className="tk-text-btn"
                onClick={onResetToIdle}
                title="End day / stop counting transition time"
              >
                Reset
              </button>
            </>
          )}
        </div>

        <div className="tk-clock" aria-live="off">
          {taskClockText.startsWith('-') ? (
            <>
              <span className="tk-clock-sign">−</span>
              {taskClockText.slice(1)}
            </>
          ) : (
            taskClockText
          )}
        </div>

        {activeBoundaryMs !== null ? (
          <button
            type="button"
            className={`tk-boundary ${isAdjustOpen ? 'is-open' : ''}`}
            onClick={openAdjustPanel}
            aria-expanded={isAdjustOpen}
          >
            <span>
              {active.mode === 'running' ? 'Started' : 'Stopped'} {formatShortTime(activeBoundaryMs)}
            </span>
            <Pencil size={12} />
          </button>
        ) : (
          <span className="tk-boundary is-static">Not tracking</span>
        )}
      </section>

      {isAdjustOpen && activeBoundaryMs !== null && (
        <section className="tk-adjust" aria-label="Adjust task transition time">
          <div className="tk-adjust-head">
            <span className="tk-adjust-title">
              {active.mode === 'running' ? 'Adjust start time' : 'Adjust switch time'}
            </span>
            <span className="tk-adjust-delta">{adjustDeltaLabel}</span>
          </div>

          <input
            type="time"
            className="tk-time-input"
            value={formatTimeInputValue(draftBoundaryMs)}
            onChange={(e) => handleDraftTimeInputChange(e.target.value)}
            aria-label={
              active.mode === 'running' ? 'Current task start time' : 'Previous task end time'
            }
          />

          <div className="tk-nudges">
            {NUDGE_MINUTES.map((mins) => {
              const candidate = draftBoundaryMs + mins * 60 * 1000;
              const disabled =
                (mins > 0 && draftBoundaryMs >= nowMs - 1000) ||
                (mins < 0 &&
                  previousEntry !== null &&
                  candidate <= previousEntry.startMs + 1000);
              return (
                <button
                  key={mins}
                  type="button"
                  className="tk-nudge"
                  disabled={disabled}
                  onClick={() => applyDraftNudge(mins)}
                >
                  {mins > 0 ? `+${mins}` : `${mins}`}
                </button>
              );
            })}
          </div>

          {adjustError && <div className="tk-adjust-error">{adjustError}</div>}

          <div className="tk-btn-row">
            <button type="button" className="tk-btn" onClick={() => setIsAdjustOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="tk-btn is-primary"
              disabled={!canApplyAdjust}
              onClick={handleApplyAdjust}
            >
              Apply
            </button>
          </div>
        </section>
      )}

      <button
        type="button"
        className={`tk-primary ${active.mode === 'running' ? 'is-stop' : 'is-start'}`}
        onClick={handlePrimaryAction}
      >
        {active.mode === 'running' ? (
          <>
            <Square size={16} fill="currentColor" />
            <span>Switch task</span>
          </>
        ) : (
          <>
            <Play size={17} fill="currentColor" />
            <span>{active.mode === 'negative' ? 'Start next task' : 'Start'}</span>
          </>
        )}
      </button>

      <section className="tk-form" aria-label="Task details">
        <div className="tk-field">
          <div className="tk-field-head">
            <label className="tk-label" htmlFor="tt-category-select">
              Category
            </label>
            <button
              type="button"
              className={`tk-text-btn ${isAddingCategory ? 'is-open' : ''}`}
              onClick={() => {
                setIsAddingCategory((prev) => !prev);
                setNewCategoryName('');
              }}
              aria-expanded={isAddingCategory}
            >
              {isAddingCategory ? <X size={13} /> : <Plus size={13} />}
              <span>{isAddingCategory ? 'Cancel' : 'New'}</span>
            </button>
          </div>

          {isAddingCategory ? (
            <form className="tk-inline-form" onSubmit={(e) => void handleSubmitNewCategory(e)}>
              <input
                id="tt-new-category-input"
                type="text"
                className="tk-input"
                placeholder="Category name"
                value={newCategoryName}
                autoFocus
                disabled={addingCategoryBusy}
                onChange={(e) => setNewCategoryName(e.target.value)}
                aria-label="New category name"
              />
              <button
                type="submit"
                className="tk-btn is-primary"
                disabled={!newCategoryName.trim() || addingCategoryBusy}
              >
                {addingCategoryBusy ? 'Adding…' : 'Add'}
              </button>
            </form>
          ) : (
            <div className="tk-select-wrap">
              <select
                id="tt-category-select"
                className="tk-select"
                value={currentCategory}
                onChange={(e) => handleCategoryChange(e.target.value)}
              >
                {selectOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} className="tk-select-icon" aria-hidden="true" />
            </div>
          )}

          {categoryFeedback && (
            <div
              className={`tk-feedback ${categoryFeedback.kind === 'ok' ? 'is-ok' : 'is-warn'}`}
              role="status"
            >
              {categoryFeedback.text}
            </div>
          )}
        </div>

        <div ref={formAnchorRef} className="tk-field">
          <div className="tk-label-row">
            <span className="tk-label">
              {active.mode === 'negative' ? 'Next task' : 'Task'}
            </span>
            {!isAddingSubcat && (
              <button
                type="button"
                className="tk-add-cat-btn"
                onClick={() => {
                  setIsAddingSubcat(true);
                  setNewSubcatName('');
                }}
                aria-label={`Add new task to ${currentCategory}`}
                title={`Add new task to ${currentCategory}`}
              >
                <Plus size={14} strokeWidth={2.5} />
              </button>
            )}
          </div>

          {isAddingSubcat && (
            <form className="tk-new-cat-row" onSubmit={handleSubmitNewSubcat}>
              <input
                type="text"
                className="tk-input tk-new-cat-input"
                placeholder={`New task for ${currentCategory}…`}
                value={newSubcatName}
                onChange={(e) => setNewSubcatName(e.target.value)}
                autoFocus
                maxLength={100}
                aria-label="New subcategory name"
              />
              <button
                type="submit"
                className="tk-new-cat-save"
                disabled={!newSubcatName.trim()}
              >
                Add
              </button>
              <button
                type="button"
                className="tk-new-cat-cancel"
                onClick={() => {
                  setIsAddingSubcat(false);
                  setNewSubcatName('');
                }}
                aria-label="Cancel adding task"
              >
                <X size={16} />
              </button>
            </form>
          )}

          <div
            className={`tk-subcat-grid ${active.mode === 'negative' && !currentTask ? 'is-prompt' : ''}`}
            role="radiogroup"
            aria-label={`Tasks for ${currentCategory}`}
          >
            {lockedSubcategories.map((sub) => {
              const selected =
                currentTask.trim().toLowerCase() === sub.trim().toLowerCase();
              return (
                <button
                  key={sub}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`tk-subcat-box ${selected ? 'is-selected' : ''}`}
                  onClick={() => handleTaskChange(selected ? '' : sub)}
                >
                  {selected && <Check size={13} strokeWidth={2.75} className="tk-subcat-check" />}
                  <span className="tk-subcat-box-text">{sub}</span>
                </button>
              );
            })}
            <button
              type="button"
              className="tk-subcat-box is-add"
              onClick={() => {
                setIsAddingSubcat(true);
                setNewSubcatName('');
              }}
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>New</span>
            </button>
          </div>
        </div>

        <div className="tk-field">
          <label className="tk-label" htmlFor="tt-task-notes">
            Notes
          </label>
          <AutoGrowInput
            id="tt-task-notes"
            multiline
            className="tk-textarea tk-notes-autogrow"
            placeholder="Details, links, progress…"
            value={currentNotes}
            onChange={handleNotesChange}
          />
        </div>
      </section>
    </div>
  );
};
