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
