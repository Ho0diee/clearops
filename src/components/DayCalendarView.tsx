import React, { useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { ActiveSession, TimeEntry } from '../types/tracker';
import { getCategoryColor } from '../utils/categoryColors';
import { formatDurationBrief, formatShortTime } from '../utils/time';

interface DayCalendarViewProps {
  entries: TimeEntry[];
  active: ActiveSession;
  isToday: boolean;
  nowMs: number;
  sortByCategory: boolean;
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

const ZOOM_LEVELS = [40, 64, 100, 156, 230];
const BASE_PX_PER_HOUR = 64;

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

export const DayCalendarView: React.FC<DayCalendarViewProps> = ({
  entries,
  active,
  isToday,
  nowMs,
  sortByCategory,
  categories,
  onUpdateEntry,
  onDeleteEntry,
}) => {
  const [pxPerHour, setPxPerHour] = useState<number>(BASE_PX_PER_HOUR);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<string>('');
  const [editTask, setEditTask] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');

  const pinchRef = useRef<{ initialDist: number; initialZoom: number } | null>(null);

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
    return {
      startHour: Math.max(0, minHour),
      endHour: Math.min(24, Math.max(minHour + 1, maxHour)),
    };
  }, [blocks]);

  const categoryGroups = useMemo(() => {
    const map = new Map<string, { category: string; blocks: RenderBlock[]; totalMs: number }>();
    for (const b of blocks) {
      const existing = map.get(b.category);
      const dur = Math.max(0, b.endMs - b.startMs);
      if (!existing) {
        map.set(b.category, { category: b.category, blocks: [b], totalMs: dur });
      } else {
        existing.blocks.push(b);
        existing.totalMs += dur;
      }
    }
    const totalDayMs = Math.max(
      1,
      Array.from(map.values()).reduce((sum, g) => sum + g.totalMs, 0)
    );
    return Array.from(map.values())
      .sort((a, b) => b.totalMs - a.totalMs)
      .map((g) => ({
        ...g,
        pct: Math.round((g.totalMs / totalDayMs) * 100),
      }));
  }, [blocks]);

  const stepZoom = (delta: -1 | 1) => {
    setPxPerHour((curr) => {
      if (delta === 1) {
        return ZOOM_LEVELS.find((z) => z > curr + 4) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
      }
      return [...ZOOM_LEVELS].reverse().find((z) => z < curr - 4) ?? ZOOM_LEVELS[0];
    });
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchRef.current = {
        initialDist: getTouchDistance(e.touches),
        initialZoom: pxPerHour,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.initialDist > 0) {
      const dist = getTouchDistance(e.touches);
      const scale = dist / pinchRef.current.initialDist;
      const next = Math.max(36, Math.min(260, Math.round(pinchRef.current.initialZoom * scale)));
      setPxPerHour(next);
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
        <div
          className="tt-cal-edit"
          onClick={(e) => e.stopPropagation()}
        >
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
  const gridHeight = Math.max(180, (endHour - startHour) * pxPerHour);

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

      {blocks.length === 0 ? (
        <div className="tt-empty-day">No blocks logged yet for this day.</div>
      ) : sortByCategory ? (
        <div
          className="tt-cal-cat-list"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {categoryGroups.map((group) => {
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
                  {group.blocks.map((blk) => {
                    const durMs = Math.max(0, blk.endMs - blk.startMs);
                    const durHours = durMs / 3_600_000;
                    const minH = Math.max(36, Math.round(durHours * pxPerHour));
                    const isExpanded = expandedId === blk.id;

                    return (
                      <div
                        key={blk.id}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        className={`tt-cal-block is-flow ${isExpanded ? 'is-expanded' : ''}`}
                        style={{
                          minHeight: `${minH}px`,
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
                            {blk.task || blk.category}
                          </span>
                          <span className="tt-cal-block-dur">
                            {formatShortTime(blk.startMs)} · {formatDurationBrief(durMs)}
                          </span>
                        </div>
                        {!isExpanded && blk.notes && minH >= 56 && (
                          <div className="tt-cal-block-preview">{blk.notes}</div>
                        )}
                        {isExpanded && renderExpandedDetails(blk)}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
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
              </div>
            ))}

            <div className="tt-cal-blocks-layer">
              {blocks.map((blk) => {
                const startMin = Math.max(startHour * 60, getMinuteOfDay(blk.startMs));
                const rawEndMin = getMinuteOfDay(blk.endMs);
                const endMin =
                  rawEndMin > startMin ? Math.min(endHour * 60, rawEndMin) : endHour * 60;
                const durMs = Math.max(0, blk.endMs - blk.startMs);
                const topPx = ((startMin - startHour * 60) / 60) * pxPerHour;
                const heightPx = Math.max(24, ((endMin - startMin) / 60) * pxPerHour);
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
                        ? { minHeight: `${Math.max(heightPx, 86)}px`, height: 'auto' }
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

                    {!isExpanded && blk.notes && heightPx >= 58 && (
                      <div className="tt-cal-block-preview">{blk.notes}</div>
                    )}

                    {isExpanded && renderExpandedDetails(blk)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
