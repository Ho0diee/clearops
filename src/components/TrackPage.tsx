import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { findTaskUmbrellaSuggestions } from '../utils/taskSuggestions';
import {
  formatCleanDate,
  formatHms,
  get6AmMsForDate,
  getLocalDateIso,
} from '../utils/time';

interface TrackPageProps {
  active: ActiveSession;
  categories: string[];
  entries: TimeEntry[];
  onStart: (category: string, task: string, notes: string) => void;
  onStop: () => void;
  onUpdateActiveFields: (patch: { category?: string; task?: string; notes?: string }) => void;
  onResetToIdle: () => void;
}

export const TrackPage: React.FC<TrackPageProps> = ({
  active,
  categories,
  entries,
  onStart,
  onStop,
  onUpdateActiveFields,
  onResetToIdle,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [idleCategory, setIdleCategory] = useState<string>(categories[0] || 'Self Inprovement');
  const [idleTask, setIdleTask] = useState<string>('');
  const [idleNotes, setIdleNotes] = useState<string>('');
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

        <div
          className={`tt-main-clock ${active.mode === 'negative' ? 'is-negative' : ''}`.trim()}
          aria-live="off"
        >
          {taskClockText}
        </div>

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
          <label className="tt-label" htmlFor="tt-category-select">
            Category
          </label>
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
