import React, { useEffect, useRef, useState } from 'react';
import { Play, RefreshCw, Square, Table2 } from 'lucide-react';
import type { ActiveSession } from '../types/tracker';
import {
  formatFullDate,
  formatHms,
  get6AmMsForDate,
  getLocalDateIso,
} from '../utils/time';

interface TrackPageProps {
  active: ActiveSession;
  categories: string[];
  sheetUrl: string;
  categoriesLoading: boolean;
  categoriesError: string | null;
  onStart: (category: string, notes: string) => void;
  onStop: () => void;
  onUpdateActiveFields: (patch: { category?: string; notes?: string }) => void;
  onResetToIdle: () => void;
  onRefreshCategories: () => void;
  onOpenSheetModal: () => void;
}

export const TrackPage: React.FC<TrackPageProps> = ({
  active,
  categories,
  sheetUrl,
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
  const [idleCategory, setIdleCategory] = useState<string>(categories[0] || 'Deep Work');
  const [idleNotes, setIdleNotes] = useState<string>('');
  const notesInputRef = useRef<HTMLTextAreaElement | null>(null);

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
    statusText = 'Tracking now — edit category or notes anytime';
  } else if (active.mode === 'negative') {
    const negMs = Math.max(0, nowMs - active.stoppedAtMs);
    taskClockText = `-${formatHms(negMs)}`;
    statusText = 'Stopped — type what you are doing next';
  }

  const focusNotesInput = () => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        notesInputRef.current?.focus();
      }, 20);
    });
  };

  const handlePrimaryAction = () => {
    if (active.mode === 'running') {
      onStop();
      setIdleCategory(active.category);
      setIdleNotes('');
      focusNotesInput();
      return;
    }

    const catToUse = currentCategory || categories[0] || 'General';
    onStart(catToUse, currentNotes);
    focusNotesInput();
  };

  const handleCategoryChange = (value: string) => {
    if (active.mode === 'idle') {
      setIdleCategory(value);
      return;
    }
    onUpdateActiveFields({ category: value });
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

        {!sheetUrl && (
          <button
            type="button"
            className="tt-sheet-callout"
            onClick={onOpenSheetModal}
          >
            <Table2 size={15} />
            <span>Connect a Google Sheet to load your categories</span>
          </button>
        )}

        {categoriesError && (
          <div className="tt-error-banner" role="alert">
            <span>{categoriesError}</span>
            <button type="button" className="tt-link-btn" onClick={onOpenSheetModal}>
              Fix URL
            </button>
          </div>
        )}

        <div className="tt-field-group">
          <div className="tt-field-label-row">
            <label className="tt-label" htmlFor="tt-category-select">
              Category
            </label>
            {sheetUrl && (
              <button
                type="button"
                className="tt-icon-inline-btn"
                onClick={onRefreshCategories}
                disabled={categoriesLoading}
                title="Refresh categories from Google Sheet"
              >
                <RefreshCw size={13} className={categoriesLoading ? 'tt-spin' : ''} />
                <span>{categoriesLoading ? 'Syncing…' : 'Sync Sheet'}</span>
              </button>
            )}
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
          <label className="tt-label" htmlFor="tt-task-notes">
            {active.mode === 'negative'
              ? 'What are you doing next? (exact task / notes)'
              : 'Exact task / notes'}
          </label>
          <textarea
            ref={notesInputRef}
            id="tt-task-notes"
            className={`tt-textarea ${active.mode === 'negative' ? 'is-negative-prompt' : ''}`.trim()}
            rows={3}
            placeholder={
              active.mode === 'negative'
                ? 'Type what you are starting right now, then tap Start Next Task…'
                : 'Type what you are doing in this category…'
            }
            value={currentNotes}
            onChange={(e) => handleNotesChange(e.target.value)}
          />
        </div>
      </section>
    </div>
  );
};
