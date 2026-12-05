import type { TimeEntry } from '../types/tracker.js';

export function getLocalDateIso(ms: number = Date.now()): string {
  const dt = new Date(ms);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIso(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return getLocalDateIso(dt.getTime());
}

export function getDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

export function getNextSundayIso(fromDateIso: string): string {
  const dow = getDayOfWeek(fromDateIso);
  const delta = dow === 0 ? 7 : 7 - dow;
  return addDaysIso(fromDateIso, delta);
}

export function getDateRangeInclusive(startIso: string, endIso: string): string[] {
  if (startIso > endIso) return [];
  const dates: string[] = [];
  let cur = startIso;
  let guard = 0;
  while (cur <= endIso && guard < 400) {
    dates.push(cur);
    if (cur === endIso) break;
    cur = addDaysIso(cur, 1);
    guard += 1;
  }
  return dates;
}

export function formatChipDay(isoDate: string): { weekday: string; dayNum: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(dt);
  return { weekday, dayNum: String(d) };
}

export function get6AmMsForDate(ms: number = Date.now()): number {
  const dt = new Date(ms);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 6, 0, 0, 0).getTime();
}

/**
 * Returns the most recent 6:00 AM local timestamp at or before `ms`.
 * Before 6:00 AM, the active "day" started at 6:00 AM yesterday.
 */
export function getLogicalDayStartMs(ms: number = Date.now()): number {
  const today6Am = get6AmMsForDate(ms);
  if (ms >= today6Am) return today6Am;
  const dt = new Date(ms);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1, 6, 0, 0, 0).getTime();
}

export function resolvePersistedDate(
  saved: { date?: string; savedAtMs?: number } | null | undefined,
  nowMs: number = Date.now()
): string {
  const todayIso = getLocalDateIso(nowMs);
  if (
    saved &&
    typeof saved.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(saved.date) &&
    typeof saved.savedAtMs === 'number' &&
    saved.savedAtMs >= getLogicalDayStartMs(nowMs)
  ) {
    return saved.date;
  }
  return todayIso;
}

export function loadPersistedSelectedDate(
  storageKey: string,
  nowMs: number = Date.now()
): string {
  if (typeof window === 'undefined') return getLocalDateIso(nowMs);
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return getLocalDateIso(nowMs);
    const parsed = JSON.parse(raw) as { date?: string; savedAtMs?: number };
    return resolvePersistedDate(parsed, nowMs);
  } catch {
    return getLocalDateIso(nowMs);
  }
}

export function savePersistedSelectedDate(
  storageKey: string,
  dateIso: string,
  nowMs: number = Date.now()
): void {
  if (typeof window === 'undefined' || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ date: dateIso, savedAtMs: nowMs })
    );
  } catch {
    /* ignore storage quota errors */
  }
}

export function formatHms(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatShortTime(ms: number): string {
  const dt = new Date(ms);
  let hours = dt.getHours();
  const minutes = dt.getMinutes();
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

export function formatDurationBrief(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 1) {
    return totalSeconds === 0 ? '0m' : '<1m';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function formatFullDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dt);
}

export function formatCleanDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(dt);
}

export function formatShortDateHeader(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(dt);
}

export interface DayGapInfo {
  afterEntryId: string;
  startMs: number;
  endMs: number;
  durationMs: number;
}

export function computeDayGaps(entries: TimeEntry[]): {
  gapCount: number;
  totalGapMs: number;
  gapsByAfterEntryId: Record<string, DayGapInfo>;
} {
  if (entries.length < 2) {
    return { gapCount: 0, totalGapMs: 0, gapsByAfterEntryId: {} };
  }

  const sorted = [...entries].sort((a, b) => a.startMs - b.startMs);
  const gapsByAfterEntryId: Record<string, DayGapInfo> = {};
  let gapCount = 0;
  let totalGapMs = 0;

  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    const diff = next.startMs - prev.endMs;
    if (diff > 1000) {
      gapCount += 1;
      totalGapMs += diff;
      gapsByAfterEntryId[prev.id] = {
        afterEntryId: prev.id,
        startMs: prev.endMs,
        endMs: next.startMs,
        durationMs: diff,
      };
    }
  }

  return { gapCount, totalGapMs, gapsByAfterEntryId };
}

export function formatHhMmTo12Hour(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return hhmm;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    Number.isNaN(hours) ||
    Number.isNaN(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return hhmm;
  }
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

export function inferDefaultNotifyTimeFromText(text: string): string {
  const colonMatch = /\b(\d{1,2}):([0-5]\d)\s*(am|pm)?\b/i.exec(text);
  if (colonMatch) {
    let h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    const mer = colonMatch[3]?.toLowerCase();
    if (mer === 'am' || mer === 'pm') {
      if (h >= 1 && h <= 12) {
        if (mer === 'pm' && h < 12) h += 12;
        if (mer === 'am' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
    } else if (h >= 0 && h <= 23) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }

  const merOnlyMatch = /\b(\d{1,2})\s*(am|pm)\b/i.exec(text);
  if (merOnlyMatch) {
    let h = Number(merOnlyMatch[1]);
    const mer = merOnlyMatch[2].toLowerCase();
    if (h >= 1 && h <= 12) {
      if (mer === 'pm' && h < 12) h += 12;
      if (mer === 'am' && h === 12) h = 0;
      return `${String(h).padStart(2, '0')}:00`;
    }
  }

  return '09:00';
}

export function computeLocalFireAtMs(dateIso: string, hhmm: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return 0;
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const [y, m, d] = dateIso.split('-').map(Number);
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return 0;
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

export function formatTimeInputValue(ms: number): string {
  const dt = new Date(ms);
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}

export function parseTimeInputNearMs(
  hhmm: string,
  referenceMs: number,
  maxMs: number
): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;

  const ref = new Date(referenceMs);
  const sameDay = new Date(
    ref.getFullYear(),
    ref.getMonth(),
    ref.getDate(),
    hh,
    mm,
    0,
    0
  ).getTime();

  if (sameDay <= maxMs) {
    return sameDay;
  }

  // Handle late-night rollover (e.g., it's 12:05 AM and user picks 11:50 PM)
  const prevDay = new Date(
    ref.getFullYear(),
    ref.getMonth(),
    ref.getDate() - 1,
    hh,
    mm,
    0,
    0
  ).getTime();
  if (prevDay <= maxMs && maxMs - prevDay <= 12 * 60 * 60 * 1000) {
    return prevDay;
  }

  return sameDay;
}
