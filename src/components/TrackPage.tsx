import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Pencil, Play, Plus, Square, X } from 'lucide-react';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { findTaskUmbrellaSuggestions } from '../utils/taskSuggestions';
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
}

const NUDGE_MINUTES = [-30, -15, -10, -5, 5] as const;

export const TrackPage: React.FC<TrackPageProps> = ({
  active,
  categories,
  entries,
  onStart,
  onStop,
  onUpdateActiveFields,
  onResetToIdle,
  onAdjustActiveBoundary,
  onAddCategory,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [idleCategory, setIdleCategory] = useState<string>(categories[0] || 'Self Inprovement');
  const [idleTask, setIdleTask] = useState<string>('');
  const [idleNotes, setIdleNotes] = useState<string>('');
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [draftBoundaryMs, setDraftBoundaryMs] = useState<number>(0);
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCategoryBusy, setAddingCategoryBusy] = useState(false);
  const [categoryFeedback, setCategoryFeedback] = useState<{
    kind: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const taskInputRef = useRef<HTMLInputElement | null>(null);
  const formAnchorRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const snapFormToViewport = useCallback(() => {
    const el = formAnchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vvH = window.visualViewport?.height ?? window.innerHeight;
    const targetTop = Math.max(0, window.scrollY + rect.top - (vvH - rect.height) / 2);
    window.scrollTo(0, targetTop);
  }, []);

  const alignFormViewport = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      snapFormToViewport();
    });
  }, [snapFormToViewport]);

  useEffect(() => {
    const vv = window.visualViewport;
    const handleViewportResize = () => {
      const activeId = (document.activeElement as HTMLElement | null)?.id;
      if (
        activeId === 'tt-category-select' ||
        activeId === 'tt-exact-task' ||
        activeId === 'tt-task-notes'
      ) {
        snapFormToViewport();
      }
    };

    vv?.addEventListener('resize', handleViewportResize);
    return () => {
      vv?.removeEventListener('resize', handleViewportResize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [snapFormToViewport]);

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
  const sinceSixAmFormatted = `${isBeforeSixAm ? '-' : ''}${formatHms(sinceSixAmDiff)}`;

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

  const taskSuggestions = useMemo(
    () => findTaskUmbrellaSuggestions(currentTask, entries, 3),
    [currentTask, entries]
  );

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
  let statusText = 'Ready to start';
  if (active.mode === 'running') {
    taskClockText = formatHms(Math.max(0, nowMs - active.startedAtMs));
    statusText = 'Tracking now';
  } else if (active.mode === 'negative') {
    const negMs = Math.max(0, nowMs - active.stoppedAtMs);
    taskClockText = `-${formatHms(negMs)}`;
    statusText = 'Stopped — type what you are doing next';
  }

  const focusTaskInput = () => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        taskInputRef.current?.focus();
      }, 20);
    });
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
    if (active.mode === 'idle') {
      setIdleCategory(value);
      return;
    }
    onUpdateActiveFields({ category: value });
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

  return (
    <div className="tt-page">
      <header className="tt-masthead" aria-label="Date and 6 AM clock">
        <div className="tt-masthead-date">{dateLabel}</div>
        <div className="tt-masthead-sixam">
          <span className="tt-sixam-caption">
            {isBeforeSixAm ? 'Until 6:00 AM' : 'Since 6:00 AM'}
          </span>
          <span className="tt-sixam-sep" aria-hidden="true">
            ·
          </span>
          <span className="tt-sixam-clock">{sinceSixAmFormatted}</span>
        </div>
      </header>

      <section
        className={`tt-card tt-timer-card ${
          active.mode === 'negative'
            ? 'is-negative'
            : active.mode === 'running'
            ? 'is-running'
            : ''
        }`.trim()}
        aria-label="Active task timer"
      >
        <div className="tt-timer-header">
          <span
            className={`tt-status-pill ${
              active.mode === 'negative'
                ? 'is-negative'
                : active.mode === 'running'
                ? 'is-running'
                : ''
            }`.trim()}
          >
            <span className="tt-status-dot" aria-hidden="true" />
            <span>{statusText}</span>
          </span>
          <div className="tt-timer-header-actions">
            {activeBoundaryMs !== null && (
              <button
                type="button"
                className={`tt-link-btn tt-adjust-trigger ${isAdjustOpen ? 'is-open' : ''}`}
                onClick={openAdjustPanel}
                aria-expanded={isAdjustOpen}
                title={
                  active.mode === 'running'
                    ? 'Adjust when this task started'
                    : 'Adjust when the previous task ended'
                }
              >
                <Clock size={12} />
                <span>
                  {active.mode === 'running' ? 'Started' : 'Ended'}{' '}
                  {formatShortTime(activeBoundaryMs)}
                </span>
                <Pencil size={11} />
              </button>
            )}
            {active.mode === 'negative' && (
              <button
                type="button"
                className="tt-link-btn"
                onClick={onResetToIdle}
                title="End day / stop counting transition time"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div
          className={`tt-main-clock ${active.mode === 'negative' ? 'is-negative' : ''}`.trim()}
          aria-live="off"
        >
          {taskClockText}
        </div>

        {isAdjustOpen && activeBoundaryMs !== null && (
          <div className="tt-time-adjust-panel" role="region" aria-label="Adjust task transition time">
            <div className="tt-time-adjust-head">
              <span className="tt-time-adjust-title">
                {active.mode === 'running' ? 'Adjust start time' : 'Adjust switch time'}
              </span>
              <span className="tt-time-adjust-delta">{adjustDeltaLabel}</span>
            </div>

            <div className="tt-time-adjust-controls">
              <div className="tt-time-adjust-input-wrap">
                <input
                  type="time"
                  className="tt-time-input"
                  value={formatTimeInputValue(draftBoundaryMs)}
                  onChange={(e) => handleDraftTimeInputChange(e.target.value)}
                  aria-label={
                    active.mode === 'running' ? 'Current task start time' : 'Previous task end time'
                  }
                />
              </div>
              <div className="tt-nudge-chips">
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
                      className="tt-nudge-chip"
                      disabled={disabled}
                      onClick={() => applyDraftNudge(mins)}
                    >
                      {mins > 0 ? `+${mins}m` : `${mins}m`}
                    </button>
                  );
                })}
              </div>
            </div>

            {adjustError && <div className="tt-time-adjust-error">{adjustError}</div>}

            <div className="tt-time-adjust-actions">
              <button
                type="button"
                className="tt-btn-sm tt-btn-ghost"
                onClick={() => setIsAdjustOpen(false)}
              >
                <X size={14} strokeWidth={2.5} />
                Cancel
              </button>
              <button
                type="button"
                className="tt-btn-sm tt-btn-save"
                disabled={!canApplyAdjust}
                onClick={handleApplyAdjust}
              >
                <Check size={14} strokeWidth={2.5} />
                Apply
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          className={`tt-primary-btn ${
            active.mode === 'running' ? 'is-stop' : 'is-start'
          }`}
          onClick={handlePrimaryAction}
        >
          {active.mode === 'running' ? (
            <>
              <Square size={18} fill="currentColor" />
              <span>Stop &amp; Switch Task</span>
            </>
          ) : active.mode === 'negative' ? (
            <>
              <Play size={18} fill="currentColor" />
              <span>Start Next Task</span>
            </>
          ) : (
            <>
              <Play size={18} fill="currentColor" />
              <span>Start Task</span>
            </>
          )}
        </button>

        <div className="tt-field-group">
          <div className="tt-field-label-row">
            <label className="tt-label" htmlFor="tt-category-select">
              Category
            </label>
            <button
              type="button"
              className={`tt-link-btn tt-add-cat-trigger ${isAddingCategory ? 'is-open' : ''}`}
              onClick={() => {
                setIsAddingCategory((prev) => !prev);
                setNewCategoryName('');
              }}
              aria-expanded={isAddingCategory}
            >
              <Plus size={12} />
              <span>New</span>
            </button>
          </div>
          <select
            id="tt-category-select"
            className="tt-select"
            value={currentCategory}
            onFocus={alignFormViewport}
            onChange={(e) => handleCategoryChange(e.target.value)}
          >
            {selectOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          {isAddingCategory && (
            <form className="tt-add-cat-form" onSubmit={(e) => void handleSubmitNewCategory(e)}>
              <input
                id="tt-new-category-input"
                type="text"
                className="tt-input tt-add-cat-input"
                placeholder="New category name…"
                value={newCategoryName}
                autoFocus
                disabled={addingCategoryBusy}
                onChange={(e) => setNewCategoryName(e.target.value)}
                aria-label="New category name"
              />
              <button
                type="submit"
                className="tt-btn-sm tt-btn-save"
                disabled={!newCategoryName.trim() || addingCategoryBusy}
              >
                {addingCategoryBusy ? 'Adding…' : 'Add'}
              </button>
              <button
                type="button"
                className="tt-btn-sm tt-btn-ghost"
                disabled={addingCategoryBusy}
                onClick={() => {
                  setIsAddingCategory(false);
                  setNewCategoryName('');
                }}
              >
                Cancel
              </button>
            </form>
          )}

          {categoryFeedback && (
            <div
              className={`tt-cat-feedback ${
                categoryFeedback.kind === 'ok' ? 'is-ok' : 'is-warn'
              }`}
              role="status"
            >
              {categoryFeedback.text}
            </div>
          )}
        </div>

        <div ref={formAnchorRef} className="tt-field-group">
          <label className="tt-label" htmlFor="tt-exact-task">
            {active.mode === 'negative'
              ? 'Exact task next'
              : 'Exact task'}
          </label>
          <input
            ref={taskInputRef}
            id="tt-exact-task"
            type="text"
            className={`tt-input ${active.mode === 'negative' ? 'is-negative-prompt' : ''}`.trim()}
            placeholder={
              active.mode === 'negative'
                ? 'Type exact task you are switching to…'
                : 'What exact task are you doing?'
            }
            value={currentTask}
            onFocus={alignFormViewport}
            onChange={(e) => handleTaskChange(e.target.value)}
          />

          {taskSuggestions.length > 0 && (
            <div className="tt-nudge-row" aria-live="polite">
              <span className="tt-nudge-label">Use previous:</span>
              <div className="tt-nudge-pills">
                {taskSuggestions.map((s) => (
                  <button
                    key={s.task}
                    type="button"
                    className="tt-nudge-pill"
                    onClick={() => handleTaskChange(s.task)}
                  >
                    <span>{s.task}</span>
                    <span className="tt-nudge-count">{s.count}×</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="tt-field-group">
          <label className="tt-label" htmlFor="tt-task-notes">
            Exact notes
          </label>
          <textarea
            id="tt-task-notes"
            className={`tt-textarea ${active.mode === 'negative' ? 'is-negative-prompt' : ''}`.trim()}
            rows={5}
            placeholder="Exact details of what you are doing…"
            value={currentNotes}
            onFocus={alignFormViewport}
            onChange={(e) => handleNotesChange(e.target.value)}
          />
        </div>
      </section>
    </div>
  );
};
