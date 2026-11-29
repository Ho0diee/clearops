import React, { useEffect, useRef, useState } from 'react';
import { Link2, Play, RefreshCw, Square } from 'lucide-react';
import type { ActiveSession, SheetsAuthStatus } from '../types/tracker';
import {
  formatFullDate,
  formatHms,
  get6AmMsForDate,
  getLocalDateIso,
} from '../utils/time';

interface TrackPageProps {
  active: ActiveSession;
  categories: string[];
  sheetsAuth: SheetsAuthStatus;
  categoriesLoading: boolean;
  categoriesError: string | null;
  onStart: (category: string, task: string, notes: string) => void;
  onStop: () => void;
  onUpdateActiveFields: (patch: { category?: string; task?: string; notes?: string }) => void;
  onResetToIdle: () => void;
  onRefreshCategories: () => void;
  onOpenSheetModal: () => void;
}

export const TrackPage: React.FC<TrackPageProps> = ({
  active,
  categories,
  sheetsAuth,
  categoriesLoading,
  categoriesError,
  onStart,
  onStop,
  onUpdateActiveFields,
  onResetToIdle,
  onRefreshCategories,
  onOpenSheetModal,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [idleCategory, setIdleCategory] = useState<string>(categories[0] || 'Self Inprovement');
  const [idleTask, setIdleTask] = useState<string>('');
  const [idleNotes, setIdleNotes] = useState<string>('');
  const taskInputRef = useRef<HTMLInputElement | null>(null);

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
  const fullDateLabel = formatFullDate(todayIso);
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

  let taskClockText = '00:00:00';
  let statusText = 'Ready to start';
  if (active.mode === 'running') {
    taskClockText = formatHms(Math.max(0, nowMs - active.startedAtMs));
    statusText = 'Tracking now — edit category, task, or notes anytime';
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
      <section className="tt-card tt-day-card" aria-label="Day and 6 AM clock">
        <div className="tt-day-meta">
          <span className="tt-label">Today</span>
          <h1 className="tt-date-heading">{fullDateLabel}</h1>
        </div>
        <div className="tt-sixam-row">
          <span className="tt-sixam-caption">
            {isBeforeSixAm ? 'Until 6:00 AM' : 'Since 6:00 AM'}
          </span>
          <span className="tt-sixam-clock">{sinceSixAmFormatted}</span>
        </div>
      </section>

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

        {!sheetsAuth.connected && (
          <a className="tt-connect-banner" href="/api/schoolwork/oauth?action=start">
            <Link2 size={15} />
            <span>Connect Google Sheets to auto-save daily tabs &amp; pull categories</span>
          </a>
        )}

        {categoriesError && (
          <div className="tt-error-banner" role="alert">
            <span>{categoriesError}</span>
            <button type="button" className="tt-link-btn" onClick={onOpenSheetModal}>
              Sheets
            </button>
          </div>
        )}

        <div className="tt-field-group">
          <div className="tt-field-label-row">
            <label className="tt-label" htmlFor="tt-category-select">
              Category
            </label>
            <button
              type="button"
              className="tt-icon-inline-btn"
              onClick={onRefreshCategories}
              disabled={categoriesLoading}
              title="Pull latest categories from Intution Categories"
            >
              <RefreshCw size={13} className={categoriesLoading ? 'tt-spin' : ''} />
              <span>{categoriesLoading ? 'Syncing…' : 'Sync Sheet'}</span>
            </button>
          </div>

          <select
            id="tt-category-select"
            className="tt-select"
            value={currentCategory}
            onChange={(e) => handleCategoryChange(e.target.value)}
          >
            {selectOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="tt-field-group">
          <label className="tt-label" htmlFor="tt-exact-task">
            {active.mode === 'negative'
              ? 'Exact task next (what are you starting?)'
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
            onChange={(e) => handleTaskChange(e.target.value)}
          />
        </div>

        <div className="tt-field-group">
          <label className="tt-label" htmlFor="tt-task-notes">
            Notes
          </label>
          <textarea
            id="tt-task-notes"
            className={`tt-textarea ${active.mode === 'negative' ? 'is-negative-prompt' : ''}`.trim()}
            rows={2}
            placeholder="Optional details or context…"
            value={currentNotes}
            onChange={(e) => handleNotesChange(e.target.value)}
          />
        </div>
      </section>
    </div>
  );
};
