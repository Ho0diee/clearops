import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import type { CategoryColorTheme } from '../utils/categoryColors';
import { formatDurationBrief, formatHms, formatShortTime } from '../utils/time';

export interface DayTimelineItem {
  id: string;
  start: number;
  end: number;
  category: string;
  task: string;
  notes: string;
  live: boolean;
}

interface DayTimelineSheetProps {
  title: string;
  subtitle: string;
  dayStartMs: number;
  items: DayTimelineItem[];
  nowMs: number;
  isToday: boolean;
  getColor: (category: string) => CategoryColorTheme;
  onClose: () => void;
}

const HOUR_MS = 60 * 60 * 1000;
const MIN_PX_PER_HOUR = 36;
const MAX_PX_PER_HOUR = 480;
const DEFAULT_PX_PER_HOUR = 90;
const MIN_GAP_MS = 5 * 60 * 1000;

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function formatHourLabel(ms: number) {
  const d = new Date(ms);
  const h = d.getHours();
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${suffix}`;
}

export const DayTimelineSheet: React.FC<DayTimelineSheetProps> = ({
  title,
  subtitle,
  dayStartMs,
  items,
  nowMs,
  isToday,
  getColor,
  onClose,
}) => {
  const [pxPerHour, setPxPerHour] = useState(DEFAULT_PX_PER_HOUR);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pinchRef = useRef<{ dist: number; px: number; anchorMs: number; focalY: number } | null>(
    null,
  );
  const pinchRafRef = useRef<number | null>(null);
  const pendingPinchPxRef = useRef<number | null>(null);
  const anchorRef = useRef<{ ms: number; focalY: number } | null>(null);
  const didInitialScroll = useRef(false);

  const sorted = useMemo(() => [...items].sort((a, b) => a.start - b.start), [items]);

  const { rangeStart, rangeEnd } = useMemo(() => {
    const floorHour = (ms: number) => {
      const d = new Date(ms);
      d.setMinutes(0, 0, 0);
      return d.getTime();
    };
    const ceilHour = (ms: number) => {
      const f = floorHour(ms);
      return f === ms ? ms : f + HOUR_MS;
    };
    let start = dayStartMs;
    let end = dayStartMs + 12 * HOUR_MS;
    for (const it of sorted) {
      start = Math.min(start, it.start);
      end = Math.max(end, it.end);
    }
    if (isToday) end = Math.max(end, nowMs);
    return { rangeStart: floorHour(start), rangeEnd: ceilHour(end) };
  }, [sorted, dayStartMs, isToday, nowMs]);

  const totalHeight = ((rangeEnd - rangeStart) / HOUR_MS) * pxPerHour;
  const toY = (ms: number) => ((ms - rangeStart) / HOUR_MS) * pxPerHour;

  const hours = useMemo(() => {
    const out: number[] = [];
    for (let t = rangeStart; t <= rangeEnd; t += HOUR_MS) out.push(t);
    return out;
  }, [rangeStart, rangeEnd]);

  const gaps = useMemo(() => {
    const out: Array<{ start: number; end: number }> = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const prevEnd = sorted[i - 1].end;
      const nextStart = sorted[i].start;
      if (nextStart - prevEnd >= MIN_GAP_MS) out.push({ start: prevEnd, end: nextStart });
    }
    return out;
  }, [sorted]);

  const selected = sorted.find((it) => it.id === selectedId) ?? null;

  // Lock page scroll + Escape to close (runs once on mount/unmount, never on 1s ticks).
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    const blockGesture = (e: Event) => e.preventDefault();
    window.addEventListener('keydown', onKey);
    document.addEventListener('gesturestart', blockGesture, { passive: false });
    document.addEventListener('gesturechange', blockGesture, { passive: false });
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('gesturestart', blockGesture);
      document.removeEventListener('gesturechange', blockGesture);
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
    };
  }, []);

  // Non-passive touchmove listener so two-finger pinch doesn't fight iOS Safari's scroll compositor.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleNativeTouchMove = (e: TouchEvent) => {
      const pinch = pinchRef.current;
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      const ratio = dist / Math.max(1, pinch.dist);
      pendingPinchPxRef.current = clamp(pinch.px * ratio, MIN_PX_PER_HOUR, MAX_PX_PER_HOUR);
      if (pinchRafRef.current === null) {
        pinchRafRef.current = window.requestAnimationFrame(() => {
          pinchRafRef.current = null;
          const nextPx = pendingPinchPxRef.current;
          const activePinch = pinchRef.current;
          if (nextPx !== null && activePinch) {
            anchorRef.current = { ms: activePinch.anchorMs, focalY: activePinch.focalY };
            setPxPerHour(nextPx);
          }
        });
      }
    };

    el.addEventListener('touchmove', handleNativeTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchmove', handleNativeTouchMove);
    };
  }, []);

  // Initial scroll: now (today) or first entry.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || didInitialScroll.current) return;
    didInitialScroll.current = true;
    const target = isToday ? nowMs : sorted[0]?.start ?? dayStartMs;
    el.scrollTop = Math.max(0, toY(target) - el.clientHeight * 0.35);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the zoom anchor point under the finger / center after zooming.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = anchorRef.current;
    if (!el || !anchor) return;
    el.scrollTop = Math.max(0, toY(anchor.ms) - anchor.focalY);
    anchorRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pxPerHour]);

  const zoomTo = (nextPx: number, focalY?: number) => {
    const el = scrollRef.current;
    const clamped = clamp(nextPx, MIN_PX_PER_HOUR, MAX_PX_PER_HOUR);
    if (!el || clamped === pxPerHour) return;
    const fy = focalY ?? el.clientHeight / 2;
    const ms = rangeStart + ((el.scrollTop + fy) / pxPerHour) * HOUR_MS;
    anchorRef.current = { ms, focalY: fy };
    setPxPerHour(clamped);
  };

  const touchDist = (t: React.TouchList) =>
    Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (e.touches.length !== 2 || !el) return;
    const rect = el.getBoundingClientRect();
    const focalY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
    pinchRef.current = {
      dist: touchDist(e.touches),
      px: pxPerHour,
      anchorMs: rangeStart + ((el.scrollTop + focalY) / pxPerHour) * HOUR_MS,
      focalY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
      pendingPinchPxRef.current = null;
    }
  };

  const showHalfHours = pxPerHour >= 150;
  const showQuarterHours = pxPerHour >= 320;

  return (
    <div className="dt-sheet" role="dialog" aria-modal="true" aria-label={`Timeline for ${title}`}>
      <header className="dt-head">
        <button type="button" className="dt-icon-btn" onClick={onClose} aria-label="Close timeline">
          <X size={18} />
        </button>
        <div className="dt-title-wrap">
          <span className="dt-title">{title}</span>
          <span className="dt-sub">{subtitle}</span>
        </div>
        <div className="dt-zoom">
          <button
            type="button"
            className="dt-icon-btn"
            onClick={() => zoomTo(pxPerHour / 1.6)}
            disabled={pxPerHour <= MIN_PX_PER_HOUR}
            aria-label="Zoom out"
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            className="dt-icon-btn"
            onClick={() => zoomTo(pxPerHour * 1.6)}
            disabled={pxPerHour >= MAX_PX_PER_HOUR}
            aria-label="Zoom in"
          >
            <Plus size={16} />
          </button>
        </div>
      </header>

      <div
        ref={scrollRef}
        className="dt-scroll"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSelectedId(null);
        }}
      >
        <div className="dt-canvas" style={{ height: `${totalHeight}px` }}>
          {hours.map((t) => (
            <div key={t} className="dt-hour" style={{ top: `${toY(t)}px` }}>
              <span className="dt-hour-label">{formatHourLabel(t)}</span>
              <span className="dt-hour-line" />
            </div>
          ))}

          {showHalfHours &&
            hours.slice(0, -1).flatMap((t) => {
              const marks = showQuarterHours ? [15, 30, 45] : [30];
              return marks.map((m) => (
                <div
                  key={`${t}-${m}`}
                  className={`dt-minor ${m === 30 ? 'is-half' : ''}`}
                  style={{ top: `${toY(t + m * 60 * 1000)}px` }}
                >
                  <span className="dt-minor-label">:{m}</span>
                  <span className="dt-minor-line" />
                </div>
              ));
            })}

          {gaps.map((g) => {
            const top = toY(g.start);
            const height = toY(g.end) - top;
            return (
              <div
                key={`gap-${g.start}`}
                className="dt-gap"
                style={{ top: `${top}px`, height: `${height}px` }}
              >
                {height >= 22 && (
                  <span className="dt-gap-label">
                    Unlogged · {formatDurationBrief(g.end - g.start)}
                  </span>
                )}
              </div>
            );
          })}

          {sorted.map((it) => {
            const color = getColor(it.category);
            const top = toY(it.start);
            const rawHeight = toY(it.end) - top;
            const height = Math.max(4, rawHeight - 2);
            const isSel = it.id === selectedId;
            const label = it.task || it.category;
            const durText = it.live
              ? formatHms(it.end - it.start)
              : formatDurationBrief(it.end - it.start);
            const showCategoryLine =
              Boolean(it.task) && it.task.trim().toLowerCase() !== it.category.trim().toLowerCase();
            const compact = height < 40;
            return (
              <button
                key={it.id}
                type="button"
                className={`dt-block ${isSel ? 'is-selected' : ''} ${it.live ? 'is-live' : ''} ${
                  compact ? 'is-compact' : ''
                } ${height < 12 ? 'is-sliver' : ''}`}
                style={{
                  top: `${top + 1}px`,
                  height: `${height}px`,
                  color: color.accent,
                  backgroundColor: color.bg,
                  borderColor: isSel ? color.accent : color.border,
                  borderLeftColor: color.accent,
                }}
                onClick={() => setSelectedId(isSel ? null : it.id)}
                aria-label={`${label}, ${formatShortTime(it.start)} to ${
                  it.live ? 'now' : formatShortTime(it.end)
                }`}
              >
                {compact ? (
                  height >= 16 && (
                    <span className="dt-block-row">
                      <span className="dt-block-title" style={{ color: color.text }}>
                        {label}
                      </span>
                      <span className="dt-block-dur">{durText}</span>
                    </span>
                  )
                ) : (
                  <>
                    <span className="dt-block-title" style={{ color: color.text }}>
                      {label}
                    </span>
                    <span className="dt-block-meta">
                      {formatShortTime(it.start)} – {it.live ? 'Now' : formatShortTime(it.end)} ·{' '}
                      {durText}
                    </span>
                    {height >= 64 && showCategoryLine && (
                      <span className="dt-block-cat">{it.category}</span>
                    )}
                  </>
                )}
              </button>
            );
          })}

          {isToday && nowMs >= rangeStart && nowMs <= rangeEnd && (
            <div className="dt-now" style={{ top: `${toY(nowMs)}px` }}>
              <span className="dt-now-dot" />
            </div>
          )}
        </div>
      </div>

      {selected ? (
        <section className="dt-detail" aria-live="polite">
          <div className="dt-detail-top">
            <span
              className="dt-detail-chip"
              style={{
                backgroundColor: getColor(selected.category).chipBg,
                color: getColor(selected.category).text,
              }}
            >
              {selected.category}
            </span>
            <span className="dt-detail-dur">
              {selected.live
                ? formatHms(selected.end - selected.start)
                : formatDurationBrief(selected.end - selected.start)}
            </span>
          </div>
          <div className="dt-detail-title">{selected.task || selected.category}</div>
          <div className="dt-detail-range">
            {formatShortTime(selected.start)} – {selected.live ? 'Now' : formatShortTime(selected.end)}
          </div>
          {selected.notes ? (
            <p className="dt-detail-notes">{selected.notes}</p>
          ) : (
            <p className="dt-detail-notes is-empty">No notes</p>
          )}
        </section>
      ) : (
        <div className="dt-hint">Pinch or use + / − to zoom · Tap a block for details</div>
      )}
    </div>
  );
};
