import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { getCategoryColor } from '../utils/categoryColors';
import { formatDurationBrief, formatShortTime } from '../utils/time';

interface DayCalendarViewProps {
  selectedDate: string;
  entries: TimeEntry[];
  active: ActiveSession;
  isToday: boolean;
  nowMs: number;
  categories: string[];
  onUpdateEntry: (id: string, patch: { category?: string; task?: string; notes?: string }) => void;
  onDeleteEntry: (id: string) => void;
}

interface RenderBlock {
  id: string;
  startMs: number;
  endMs: number;
  category: string;
  task: string;
  notes: string;
  isLive: boolean;
}

const ZOOM_LEVELS = [48, 90, 150, 240, 380, 560, 800];
const BASE_PX_PER_HOUR = 150;

function formatHourLabel(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function getMinuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function getTouchDistance(touches: React.TouchList): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

function computeReadableDefaultZoom(blocks: RenderBlock[]): number {
  if (blocks.length === 0) return BASE_PX_PER_HOUR;
  let shortestMins = 60;
  for (const b of blocks) {
    const mins = Math.max(6, (b.endMs - b.startMs) / 60_000);
    if (mins < shortestMins) shortestMins = mins;
  }
  return Math.min(380, Math.max(150, Math.round((36 / shortestMins) * 60)));
}

export const DayCalendarView: React.FC<DayCalendarViewProps> = ({
  selectedDate,
  entries,
  active,
  isToday,
  nowMs,
  categories,
  onUpdateEntry,
  onDeleteEntry,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<string>('');
  const [editTask, setEditTask] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');

  const calScrollRef = useRef<HTMLDivElement | null>(null);
  const centeredForKeyRef = useRef<string>('');
  const pinchRef = useRef<{
    initialDist: number;
    initialZoom: number;
    initialCenterPx: number;
  } | null>(null);

  const blocks = useMemo<RenderBlock[]>(() => {
    const list: RenderBlock[] = entries.map((e) => ({
      id: e.id,
      startMs: e.startMs,
      endMs: e.endMs,
      category: e.category,
      task: e.task,
      notes: e.notes,
      isLive: false,
    }));
    if (isToday && active.mode === 'running') {
      list.push({
        id: '__live__',
        startMs: active.startedAtMs,
        endMs: Math.max(nowMs, active.startedAtMs + 1000),
        category: active.category,
        task: active.task,
        notes: active.notes,
        isLive: true,
      });
    }
    return list.sort((a, b) => a.startMs - b.startMs);
  }, [entries, isToday, active, nowMs]);

  const [pxPerHour, setPxPerHour] = useState<number>(() =>
    computeReadableDefaultZoom(blocks)
  );

  // Reset to readable default zoom whenever switching date
  useEffect(() => {
    const nextZoom = computeReadableDefaultZoom(blocks);
    setPxPerHour(nextZoom);
    centeredForKeyRef.current = '';
    setExpandedId(null);
    setEditingId(null);
    // Only reset zoom when selectedDate changes (preserve user's manual zoom during live updates)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  const { startHour, endHour } = useMemo(() => {
    if (blocks.length === 0) {
      return { startHour: 6, endHour: 22 };
    }
    let minHour = 6;
    let maxHour = 22;
    for (const b of blocks) {
      const sH = new Date(b.startMs).getHours();
      const eDate = new Date(b.endMs);
      const eH = eDate.getHours() + (eDate.getMinutes() > 0 ? 1 : 0);
      if (sH < minHour) minHour = sH;
      if (eH > maxHour) maxHour = eH;
    }
    if (isToday) {
      const curH = new Date(nowMs).getHours();
      if (curH < minHour) minHour = curH;
      if (curH + 1 > maxHour) maxHour = curH + 1;
    }
    return {
      startHour: Math.max(0, minHour),
      endHour: Math.min(24, Math.max(minHour + 1, maxHour)),
    };
  }, [blocks, isToday, nowMs]);

  // Auto-center scroll to current time of day (if today) or first block (if past day)
  useEffect(() => {
    const key = `${selectedDate}:${isToday ? 'today' : 'other'}`;
    if (centeredForKeyRef.current === key) return;
    const el = calScrollRef.current;
    if (!el) return;

    const raf = window.requestAnimationFrame(() => {
      const targetMin = isToday
        ? getMinuteOfDay(nowMs)
        : blocks.length > 0
        ? (getMinuteOfDay(blocks[0].startMs) + getMinuteOfDay(blocks[0].endMs)) / 2
        : 9 * 60;
      const clampedMin = Math.max(startHour * 60, Math.min(endHour * 60, targetMin));
      const focusY = ((clampedMin - startHour * 60) / 60) * pxPerHour;
      el.scrollTop = Math.max(0, focusY - el.clientHeight / 2);
      centeredForKeyRef.current = key;
    });

    return () => window.cancelAnimationFrame(raf);
  }, [selectedDate, isToday, nowMs, blocks, startHour, endHour, pxPerHour]);

  const applyZoomAtFocalCenter = (nextZoom: number) => {
    const el = calScrollRef.current;
    if (!el) {
      setPxPerHour(nextZoom);
      return;
    }
    const centerPx = el.scrollTop + el.clientHeight / 2;
    const ratio = nextZoom / pxPerHour;
    setPxPerHour(nextZoom);
    window.requestAnimationFrame(() => {
      el.scrollTop = Math.max(0, centerPx * ratio - el.clientHeight / 2);
    });
  };

  const stepZoom = (delta: -1 | 1) => {
    const next =
      delta === 1
        ? ZOOM_LEVELS.find((z) => z > pxPerHour + 4) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1]
        : [...ZOOM_LEVELS].reverse().find((z) => z < pxPerHour - 4) ?? ZOOM_LEVELS[0];
    if (next !== pxPerHour) {
      applyZoomAtFocalCenter(next);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const el = calScrollRef.current;
      pinchRef.current = {
        initialDist: getTouchDistance(e.touches),
        initialZoom: pxPerHour,
        initialCenterPx: el ? el.scrollTop + el.clientHeight / 2 : 0,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.initialDist > 0) {
      const dist = getTouchDistance(e.touches);
      const scale = dist / pinchRef.current.initialDist;
      const next = Math.max(40, Math.min(900, Math.round(pinchRef.current.initialZoom * scale)));
      const { initialZoom, initialCenterPx } = pinchRef.current;
      setPxPerHour(next);
      const el = calScrollRef.current;
      if (el) {
        const ratio = next / initialZoom;
        window.requestAnimationFrame(() => {
          el.scrollTop = Math.max(0, initialCenterPx * ratio - el.clientHeight / 2);
        });
      }
    }
  };

  const handleTouchEnd = () => {
    if (pinchRef.current) {
      pinchRef.current = null;
    }
  };

  const zoomFactor = (pxPerHour / BASE_PX_PER_HOUR).toFixed(1).replace(/\.0$/, '');

  const beginEdit = (blk: RenderBlock) => {
    setEditingId(blk.id);
    setEditCategory(blk.category);
    setEditTask(blk.task);
    setEditNotes(blk.notes);
    setExpandedId(blk.id);
  };

  const saveEdit = (id: string) => {
    onUpdateEntry(id, {
      category: editCategory,
      task: editTask.trim(),
      notes: editNotes.trim(),
    });
    setEditingId(null);
  };

  const renderExpandedDetails = (blk: RenderBlock) => {
    const durMs = Math.max(0, blk.endMs - blk.startMs);
    const editOptions =
      editCategory && !categories.includes(editCategory)
        ? [editCategory, ...categories]
        : categories;

    if (editingId === blk.id && !blk.isLive) {
      return (
        <div className="tt-cal-edit" onClick={(e) => e.stopPropagation()}>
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
              onClick={() => saveEdit(blk.id)}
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
      );
    }

    return (
      <div className="tt-cal-expanded-body" onClick={(e) => e.stopPropagation()}>
        <div className="tt-cal-expanded-meta">
          <span>
            {formatShortTime(blk.startMs)} – {blk.isLive ? 'Now' : formatShortTime(blk.endMs)} (
            {formatDurationBrief(durMs)})
          </span>
          {!blk.isLive && (
            <div className="tt-entry-actions">
              <button
                type="button"
                className="tt-action-icon"
                aria-label="Edit entry"
                onClick={() => beginEdit(blk)}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className="tt-action-icon is-danger"
                aria-label="Delete entry"
                onClick={() => {
                  if (window.confirm('Delete this time entry?')) {
                    onDeleteEntry(blk.id);
                    setExpandedId(null);
                  }
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </div>
        <p className={`tt-cal-notes ${blk.notes ? '' : 'is-empty'}`}>
          {blk.notes || 'No notes recorded'}
        </p>
      </div>
    );
  };

  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const gridHeight = Math.max(200, (endHour - startHour) * pxPerHour);
  const nowMinutes = getMinuteOfDay(nowMs);
  const nowLineTopPx =
    isToday && nowMinutes >= startHour * 60 && nowMinutes <= endHour * 60
      ? ((nowMinutes - startHour * 60) / 60) * pxPerHour
      : null;

  return (
    <section className="tt-card tt-cal-card" aria-label="Colored day calendar">
      <div className="tt-cal-toolbar">
        <div className="tt-cal-zoom-controls">
          <button
            type="button"
            className="tt-cal-zoom-btn"
            aria-label="Zoom out"
            disabled={pxPerHour <= ZOOM_LEVELS[0]}
            onClick={() => stepZoom(-1)}
          >
            <ZoomOut size={15} />
          </button>
          <span className="tt-cal-zoom-label">{zoomFactor}×</span>
          <button
            type="button"
            className="tt-cal-zoom-btn"
            aria-label="Zoom in"
            disabled={pxPerHour >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
            onClick={() => stepZoom(1)}
          >
            <ZoomIn size={15} />
          </button>
        </div>

        <span className="tt-cal-hint">Tap block for notes</span>
      </div>

      <div
        ref={calScrollRef}
        className="tt-cal-scroll"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className="tt-cal-grid" style={{ height: `${gridHeight}px` }}>
          {hours.slice(0, -1).map((h) => (
            <div
              key={h}
              className="tt-cal-hour"
              style={{
                top: `${(h - startHour) * pxPerHour}px`,
                height: `${pxPerHour}px`,
              }}
            >
              <span className="tt-cal-hour-label">{formatHourLabel(h)}</span>
              <div className="tt-cal-hour-line" />
              {pxPerHour >= 140 && (
                <div className="tt-cal-subline" style={{ top: '50%' }} />
              )}
              {pxPerHour >= 280 && (
                <>
                  <div className="tt-cal-subline" style={{ top: '25%' }} />
                  <div className="tt-cal-subline" style={{ top: '75%' }} />
                </>
              )}
            </div>
          ))}

          {nowLineTopPx !== null && (
            <div className="tt-cal-now-line" style={{ top: `${nowLineTopPx}px` }}>
              <span className="tt-cal-now-dot" aria-hidden="true" />
            </div>
          )}

          <div className="tt-cal-blocks-layer">
            {blocks.map((blk) => {
              const startMin = Math.max(startHour * 60, getMinuteOfDay(blk.startMs));
              const rawEndMin = getMinuteOfDay(blk.endMs);
              const endMin =
                rawEndMin > startMin ? Math.min(endHour * 60, rawEndMin) : endHour * 60;
              const durMs = Math.max(0, blk.endMs - blk.startMs);
              const topPx = ((startMin - startHour * 60) / 60) * pxPerHour;
              const heightPx = Math.max(26, ((endMin - startMin) / 60) * pxPerHour);
              const isExpanded = expandedId === blk.id;
              const theme = getCategoryColor(blk.category);

              return (
                <div
                  key={blk.id}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  className={`tt-cal-block is-timed ${isExpanded ? 'is-expanded' : ''} ${
                    blk.isLive ? 'is-live' : ''
                  }`.trim()}
                  style={{
                    top: `${topPx}px`,
                    ...(isExpanded
                      ? { minHeight: `${Math.max(heightPx, 88)}px`, height: 'auto' }
                      : { height: `${heightPx}px` }),
                    background: theme.bg,
                    borderColor: theme.border,
                    borderLeftColor: theme.accent,
                    color: theme.text,
                  }}
                  onClick={() =>
                    setExpandedId((curr) => (curr === blk.id ? null : blk.id))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpandedId((curr) => (curr === blk.id ? null : blk.id));
                    }
                  }}
                >
                  <div className="tt-cal-block-head">
                    <span className="tt-cal-block-title">
                      {blk.task ? `${blk.category} · ${blk.task}` : blk.category}
                    </span>
                    <span className="tt-cal-block-dur">
                      {blk.isLive ? 'Now · ' : ''}
                      {formatDurationBrief(durMs)}
                    </span>
                  </div>

                  {!isExpanded && blk.notes && heightPx >= 56 && (
                    <div className="tt-cal-block-preview">{blk.notes}</div>
                  )}

                  {isExpanded && renderExpandedDetails(blk)}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
