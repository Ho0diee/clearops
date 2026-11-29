import type { CalendarBlock, EventColorId, IdeaItem } from '../types/schema.js';
import {
  OHCHS_BELL_SCHEDULES,
  OHCHS_BY_DATE,
  resolveDelayedDayCode,
  type OhchsDelayMode,
} from '../store/ohchsSchedule.js';
import {
  APES_AUDIOBOOK_TRACKS,
  computeEcoModulesDurationWithBuffer,
  type ApesAudiobookTrack,
} from './audiobookCatalog.js';

export type SchoolCourseId = 'eco' | 'lit' | 'precalc' | 'physics';

export type SchoolTaskCategory = 'module' | 'homework' | 'lab' | 'test' | 'quiz' | 'project';

export type SchoolDueTiming = 'before-class' | 'in-class' | 'end-of-day';

export type SchoolWorkLocation = 'homework' | 'in-class';

export interface StandardizedExtractedAssignment {
  slug: string;
  courseId: SchoolCourseId;
  category: SchoolTaskCategory;
  title: string;
  /** Module numbers when assigned reading/audiobook modules (e.g. [15, 16]) */
  moduleNumbers: number[];
  /** YYYY-MM-DD when teacher assigned/started it (critical for Labs) */
  assignedDate: string | null;
  /** YYYY-MM-DD when due or exam occurs */
  dueDate: string;
  dueTiming: SchoolDueTiming;
  /** 'in-class' for work done strictly in class (no home HW block); 'homework' for work/studying done outside class */
  workLocation?: SchoolWorkLocation;
  /** True if already turned in / graded on Classroom or already past due */
  isCompleted?: boolean;
  /** Fallback estimate if not an Eco module and not a 1-hr lab */
  fallbackMinutes: number;
  startingStep: string;
  contextDetails: string;
  /** Exact Google Classroom / Google Slide URL where this assignment was pulled from */
  sourceUrl?: string;
}

export interface CourseScheduleSpec {
  id: SchoolCourseId;
  shortName: string;
  fullName: string;
  teacher: string;
  projectFolder: string;
  color: EventColorId;
  periodKeys: string[]; // e.g., ['p5'] for Eco, ['p7', 'p7a'] for Lit, ['p1'] for Pre-Calc, ['p2'] for Physics
}

export const SCHOOL_COURSES: Record<SchoolCourseId, CourseScheduleSpec> = {
  eco: {
    id: 'eco',
    shortName: 'Eco',
    fullName: 'AP Environmental Science',
    teacher: 'Ms. Fox',
    projectFolder: 'AP Environmental Science',
    color: 'emerald',
    periodKeys: ['p5'],
  },
  lit: {
    id: 'lit',
    shortName: 'Lit',
    fullName: 'AP Literature & Comp',
    teacher: 'Mr. Lauby',
    projectFolder: 'AP Lit',
    color: 'violet',
    periodKeys: ['p7', 'p7a'],
  },
  precalc: {
    id: 'precalc',
    shortName: 'Pre-Calc',
    fullName: 'AP Pre-Calculus w/ Trig',
    teacher: 'Ms. Grover',
    projectFolder: 'AP Pre-Calc',
    color: 'cobalt',
    periodKeys: ['p1'],
  },
  physics: {
    id: 'physics',
    shortName: 'Physics',
    fullName: 'Physics Honors',
    teacher: 'Mr. Otterson',
    projectFolder: 'Physics Honors',
    color: 'teal',
    periodKeys: ['p2'],
  },
};

const AUTO_INCLASS_SECTION_HEADER = 'In class:';
const LEGACY_INCLASS_SECTION_HEADER = '--- In-Class Work ---';
const LEGACY_DUE_SECTION_HEADER = '--- Homework & Deadlines ---';
const LEGACY_DEADLINES_HEADER = 'Deadlines:';
const DIRECT_DUE_LINE_REGEX = /^(?:•\s*)?(?:Due:|Test:|✓\s)/;
const META_TAG_REGEX = /\[Meta:\s*course=(eco|lit|precalc|physics)\s*\|\s*due=(\d{4}-\d{2}-\d{2})\s*\|\s*timing=(before-class|in-class|end-of-day)\s*\|\s*slug=([a-z0-9-]+)\]/i;
export const APES_AUDIOBOOK_WEBSITE_BASE = 'https://ezaudiobookmaker.com';

export function hasAutoSchoolworkSection(notes: string | undefined): boolean {
  if (!notes) return false;
  if (
    notes.includes(AUTO_INCLASS_SECTION_HEADER) ||
    notes.includes(LEGACY_INCLASS_SECTION_HEADER) ||
    notes.includes(LEGACY_DUE_SECTION_HEADER) ||
    notes.includes(LEGACY_DEADLINES_HEADER)
  ) {
    return true;
  }
  return notes.split('\n').some((line) => DIRECT_DUE_LINE_REGEX.test(line.trim()));
}

function truncateClean(text: string, maxLen: number): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > maxLen * 0.55 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[,;:.\-–—]+$/, '')}…`;
}

function cleanAssignmentTitle(rawTitle: string, courseId: SchoolCourseId): string {
  let t = rawTitle.trim();
  // Strip verbose parenthetical notes like "(Labeled as Mid Unit Review on document)", "(Did Part 1 on 11/5...)", "(in-class)"
  t = t
    .replace(/\s*\(\s*in[\s-]?class\s*\)/gi, '')
    .replace(/\s*\(\s*labeled\s+as[^)]*\)/gi, '')
    .replace(/\s*\(\s*did\s+part[^)]*\)/gi, '')
    .replace(/\s*\(\s*ap\s+topic[^)]*\)/gi, '')
    .replace(/\s*\(\s*ap\s+\d+\.\d+\s*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  // Shorten verbose Eco module titles like "Read Modules 15 & 16 and Take Notes" -> "Modules 15 & 16"
  if (courseId === 'eco') {
    const modShort = t.match(/^read\s+(modules?\s+\d+(?:\s*(?:&|-|and)\s*\d+)?)\s*(?:and\s+take\s+notes|reading\s+and\s+notes|notes)?$/i);
    if (modShort) {
      t = modShort[1].replace(/^module/i, 'Module');
    }
  }
  return t || rawTitle.trim();
}

function cleanNoteBody(rawDetails: string | undefined, fallbackStep: string | undefined, title: string): string {
  const stripNoise = (s: string) =>
    s
      .replace(/https?:\/\/[^\s)<>\]"']+/gi, '')
      .replace(/\bDue\s+(?:Tomorrow|Today|Yesterday)\s*\(\d{4}-\d{2}-\d{2}\)\.?/gi, '')
      .replace(/\bDue\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)?\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\.?/gi, '')
      .replace(/\bassignment\s+posted\s+by\s+[A-Z][a-z]+\s+[A-Z][a-z]+\.?/gi, '')
      .replace(/\bassigned\s+in\s+Q[1-4]\.?/gi, '')
      .replace(/\s+\n/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/^[\s.,;:–—-]+|[\s,;]+$/g, '')
      .trim();

  const detailClean = stripNoise(rawDetails || '');
  const stepClean = stripNoise(fallbackStep || '');

  // Never echo the title back as its own description (e.g. "Timed Analysis Essay 1 — Timed Analysis Essay 1")
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const titleNorm = norm(title);
  const isJustTitle = (candidate: string) => {
    const cn = norm(candidate);
    if (!cn) return true;
    if (cn === titleNorm) return true;
    // Also catch "Timed Analysis Essay 1 posted for Q2" where stripping the title leaves almost nothing
    if (titleNorm.length >= 6 && cn.startsWith(titleNorm)) {
      const rest = cn.slice(titleNorm.length).replace(/^(posted|assigned|due|inclass|q[1-4]|for|as|an|assignment)+/g, '');
      if (rest.length < 6) return true;
    }
    return false;
  };

  if (detailClean && !isJustTitle(detailClean) && detailClean.length >= 8) {
    return detailClean;
  }
  if (stepClean && !isJustTitle(stepClean) && stepClean.length >= 8) {
    return stepClean;
  }
  return '';
}

export function resolveEcoModuleNumbers(item: {
  moduleNumbers?: number[];
  title?: string;
  startingStep?: string;
  contextDetails?: string;
}): number[] {
  const nums = new Set<number>();
  for (const n of item.moduleNumbers ?? []) {
    if (Number.isInteger(n) && n >= 0 && n <= 80) nums.add(n);
  }
  if (nums.size === 0) {
    const haystack = `${item.title || ''} ${item.startingStep || ''}`;
    const rangeRegex = /\b(?:modules?|mods?)\s*(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\b/gi;
    let rm: RegExpExecArray | null;
    while ((rm = rangeRegex.exec(haystack)) !== null) {
      const a = Number(rm[1]);
      const b = Number(rm[2]);
      if (a >= 0 && b >= a && b - a <= 6) {
        for (let k = a; k <= b; k++) nums.add(k);
      }
    }
    const listRegex = /\b(?:modules?|mods?)\s*(\d{1,2})(?:\s*(?:&|,|\band\b)\s*(\d{1,2}))*/gi;
    let lm: RegExpExecArray | null;
    while ((lm = listRegex.exec(haystack)) !== null) {
      const matchedNums = lm[0].match(/\d{1,2}/g) || [];
      for (const s of matchedNums) {
        const v = Number(s);
        if (Number.isInteger(v) && v >= 0 && v <= 80) nums.add(v);
      }
    }
  }
  return Array.from(nums).sort((a, b) => a - b);
}

export function buildEcoAudiobookLinksNote(moduleNumbers: number[]): string {
  if (!moduleNumbers.length) return '';
  const lines = moduleNumbers.map(
    (m) => `• Module ${m}: ${APES_AUDIOBOOK_WEBSITE_BASE}/?module=${m}`
  );
  return `Audiobook Website:\n${lines.join('\n')}`;
}

export function toMins(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function fromMins(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, Math.round(total)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function getEasternNow(now: Date = new Date()): {
  todayIso: string;
  nowMinutesOfDay: number;
  nowEpochMs: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const rawHour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));

  return {
    todayIso: `${year}-${month}-${day}`,
    nowMinutesOfDay: rawHour * 60 + minute,
    nowEpochMs: now.getTime(),
  };
}

/**
 * Checks if we had `courseId` class on `isoDate` according to OHCHS rotation.
 */
export function hasCourseClassOnDate(
  isoDate: string,
  courseId: SchoolCourseId,
  delayMode: OhchsDelayMode = 'regular'
): { startTime: string; endTime: string; periodKey: string } | null {
  const entry = OHCHS_BY_DATE.get(isoDate);
  if (!entry || entry.isNoSchool || !entry.dayCode) return null;
  const effectiveCode = resolveDelayedDayCode(entry.dayCode, delayMode);
  const periods = OHCHS_BELL_SCHEDULES[effectiveCode] ?? [];
  const spec = SCHOOL_COURSES[courseId];
  const found = periods.find((p) => spec.periodKeys.includes(p.key));
  if (!found) return null;
  return {
    startTime: found.startTime,
    endTime: found.endTime,
    periodKey: found.key,
  };
}

/**
 * Finds the closest OHCHS school day strictly before `dueDate` on which `courseId` met.
 */
export function findClosestPriorCourseClassDate(
  dueDate: string,
  courseId: SchoolCourseId
): string {
  for (let back = 1; back <= 14; back++) {
    const candidate = addDays(dueDate, -back);
    if (hasCourseClassOnDate(candidate, courseId)) {
      return candidate;
    }
  }
  return addDays(dueDate, -1);
}

/**
 * Computes the exact minute-of-day when the student gets home (+30m after Senior Privileges starts
 * on Green days, or +30m after the final class ends on Gold days).
 */
export function getEarliestHomeArrivalMinutes(
  isoDate: string,
  delayMode: OhchsDelayMode = 'regular'
): number {
  const entry = OHCHS_BY_DATE.get(isoDate);
  if (!entry || entry.isNoSchool || !entry.dayCode) {
    // Weekend or No-School day: 10:00 AM
    return 10 * 60;
  }

  const effectiveCode = resolveDelayedDayCode(entry.dayCode, delayMode);
  const periods = OHCHS_BELL_SCHEDULES[effectiveCode] ?? [];
  if (periods.length === 0) return 15 * 60;

  // Check if the day ends with Senior Privileges (Green days: p3 & p4 are Senior Privileges)
  const firstSeniorPriv = periods.find((p) => /senior privileges/i.test(p.title));
  if (firstSeniorPriv) {
    // Student leaves when Senior Privileges starts + 30 minutes commute home
    return toMins(firstSeniorPriv.startTime) + 30;
  }

  // Otherwise (Gold days): student leaves when last period ends + 30 minutes commute home
  const lastPeriodEnd = Math.max(...periods.map((p) => toMins(p.endTime)));
  return lastPeriodEnd + 30;
}

/**
 * Finds the next available empty-zone or open calendar gap on `isoDate` of length `durationMins`,
 * starting at or after `minStartOverrideMins` (defaulting to earliest home arrival time).
 */
export function findAvailableHomeworkSlotOnDate(params: {
  isoDate: string;
  durationMins: number;
  existingBlocks: CalendarBlock[];
  ignoreBlockId?: string;
  delayMode?: OhchsDelayMode;
  minStartMins?: number;
  maxEndMins?: number;
}): { startTime: string; endTime: string } | null {
  const {
    isoDate,
    durationMins,
    existingBlocks,
    ignoreBlockId,
    delayMode = 'regular',
    minStartMins,
    maxEndMins = 21 * 60 + 30, // 9:30 PM latest
  } = params;

  const homeArrivalMins = getEarliestHomeArrivalMinutes(isoDate, delayMode);
  const earliestStart = Math.max(homeArrivalMins, minStartMins ?? 0);

  if (earliestStart + durationMins > maxEndMins) {
    return null;
  }

  const dayBlocks = existingBlocks.filter(
    (b) =>
      b.date === isoDate &&
      b.id !== ignoreBlockId &&
      !/senior privileges/i.test(b.title)
  );

  // 1. Check if there is an unassigned open Empty Zone at or after earliestStart that fits
  const openZones = dayBlocks
    .filter(
      (b) =>
        b.kind === 'empty-zone' &&
        !b.completed &&
        !b.assignedIdeaId &&
        !b.assignedGoalId
    )
    .sort((a, b) => toMins(a.startTime) - toMins(b.startTime));

  for (const zone of openZones) {
    const zStart = Math.max(earliestStart, toMins(zone.startTime));
    const zEnd = Math.min(maxEndMins, toMins(zone.endTime));
    if (zEnd - zStart >= durationMins) {
      return {
        startTime: fromMins(zStart),
        endTime: fromMins(zStart + durationMins),
      };
    }
  }

  // 2. Otherwise scan 5-minute increments starting right at earliestStart (Senior Priv +30m or After School +30m)
  const busy = dayBlocks
    .filter((b) => b.kind !== 'empty-zone' || Boolean(b.assignedIdeaId || b.assignedGoalId))
    .map((b) => ({
      start: toMins(b.startTime),
      end: toMins(b.endTime),
    }));

  for (let cursor = earliestStart; cursor + durationMins <= maxEndMins; cursor += 5) {
    const candidateEnd = cursor + durationMins;
    const conflict = busy.some((iv) => cursor < iv.end && iv.start < candidateEnd);
    if (!conflict) {
      return {
        startTime: fromMins(cursor),
        endTime: fromMins(candidateEnd),
      };
    }
  }

  return null;
}

export interface ParsedHwMeta {
  courseId: SchoolCourseId;
  dueDate: string;
  dueTiming: SchoolDueTiming;
  slug: string;
}

export function parseHwMetaFromBlock(block: CalendarBlock): ParsedHwMeta | null {
  if (!block.id.startsWith('sch-hw-')) return null;
  if (block.autoMeta?.courseId && block.autoMeta?.dueDate) {
    return {
      courseId: block.autoMeta.courseId,
      dueDate: block.autoMeta.dueDate,
      dueTiming: block.autoMeta.dueTiming || 'before-class',
      slug: block.autoMeta.slug,
    };
  }
  if (!block.notes) return null;
  const m = block.notes.match(META_TAG_REGEX);
  if (!m) return null;
  return {
    courseId: m[1].toLowerCase() as SchoolCourseId,
    dueDate: m[2],
    dueTiming: m[3].toLowerCase() as SchoolDueTiming,
    slug: m[4],
  };
}

function formatFriendlyShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()];
  return `${wd} ${m}/${d}`;
}

function labelForSourceUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const mod = u.searchParams.get('module');
    if (host.includes('ezaudiobookmaker.com')) {
      return mod !== null ? `Module ${mod} Audiobook` : 'Audiobook Site';
    }
    if (host.includes('classroom.google.com')) return 'Google Classroom';
    if (host.includes('docs.google.com')) {
      if (u.pathname.includes('/presentation/')) return 'Google Slides';
      if (u.pathname.includes('/spreadsheets/')) return 'Google Sheet';
      return 'Google Docs';
    }
    return host;
  } catch {
    return 'Open Link';
  }
}

function findHeaderIndex(notes: string, headers: string[]): number {
  let best = -1;
  for (const h of headers) {
    const idx = notes.indexOf(h);
    if (idx >= 0 && (best === -1 || idx < best)) {
      best = idx;
    }
  }
  return best;
}

function findAutoDueStartIndex(notes: string): number {
  let best = findHeaderIndex(notes, [LEGACY_DEADLINES_HEADER, LEGACY_DUE_SECTION_HEADER]);

  // Also find earliest direct due/test/check block ("Due: ...", "Test: ...", "✓ ...") outside "In class:"
  const inClassIdx = findHeaderIndex(notes, [
    AUTO_INCLASS_SECTION_HEADER,
    LEGACY_INCLASS_SECTION_HEADER,
  ]);
  const lines = notes.split('\n');
  let offset = 0;
  let inClassSection = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (inClassIdx >= 0 && offset === inClassIdx) {
      inClassSection = true;
    } else if (inClassSection && trimmed === '') {
      inClassSection = false;
    }
    if (!inClassSection && DIRECT_DUE_LINE_REGEX.test(trimmed)) {
      if (best === -1 || offset < best) best = offset;
      break;
    }
    offset += raw.length + 1;
  }
  return best;
}

function stripAutoDueSection(notes: string | undefined): string {
  if (!notes) return '';
  const idx = findAutoDueStartIndex(notes);
  if (idx === -1) return notes.trim();
  return notes.slice(0, idx).trim();
}

export function stripAllAutoSchoolworkSections(notes: string | undefined): string | undefined {
  if (!notes) return undefined;
  let cleaned = stripAutoDueSection(notes);
  const inClassIdx = findHeaderIndex(cleaned, [
    AUTO_INCLASS_SECTION_HEADER,
    LEGACY_INCLASS_SECTION_HEADER,
  ]);
  if (inClassIdx >= 0) {
    cleaned = cleaned.slice(0, inClassIdx).trim();
  }
  return cleaned || undefined;
}

function upsertInClassSection(notes: string | undefined, lines: string[]): string | undefined {
  const withoutDue = stripAutoDueSection(notes);
  const dueIdx = notes ? findAutoDueStartIndex(notes) : -1;
  const dueTail = dueIdx >= 0 && notes ? notes.slice(dueIdx).trim() : '';

  const inClassIdx = findHeaderIndex(withoutDue, [
    AUTO_INCLASS_SECTION_HEADER,
    LEGACY_INCLASS_SECTION_HEADER,
  ]);
  const userBase = inClassIdx >= 0 ? withoutDue.slice(0, inClassIdx).trim() : withoutDue.trim();

  const inClassBlock =
    lines.length > 0 ? `${AUTO_INCLASS_SECTION_HEADER}\n${lines.join('\n')}` : '';

  const combined = [userBase, inClassBlock, dueTail].filter(Boolean).join('\n\n').trim();
  return combined || undefined;
}

/**
 * Schoolwork auto-pull is now strictly folder-only (Ideas class folders).
 * Retained as a no-op export so existing callers never mutate or roll over calendar blocks.
 */
export function reconcileSchoolworkLifecycle(params: {
  blocks: CalendarBlock[];
  todayIso: string;
  nowMinutesOfDay: number;
  delaysByDate?: Record<string, { mode: OhchsDelayMode }>;
}): { blocks: CalendarBlock[]; changed: boolean } {
  return { blocks: params.blocks, changed: false };
}

/**
 * Scans forward day-by-day from `startDate` through `dueDate` to find the soonest
 * non-overlapping homework slot across all existing blocks (classes, user events, and
 * previously scheduled homework from any course).
 */
export function findSoonestNonOverlappingHomeworkSlot(params: {
  startDate: string;
  dueDate: string;
  courseId: SchoolCourseId;
  dueTiming: SchoolDueTiming;
  durationMins: number;
  existingBlocks: CalendarBlock[];
  todayIso: string;
  nowMinutesOfDay: number;
  delaysByDate?: Record<string, { mode: OhchsDelayMode }>;
}): { date: string; startTime: string; endTime: string } {
  const {
    startDate,
    dueDate,
    courseId,
    dueTiming,
    durationMins,
    existingBlocks,
    todayIso,
    nowMinutesOfDay,
    delaysByDate = {},
  } = params;

  const effectiveStart = startDate <= dueDate ? startDate : dueDate;
  const roundedNowPlus10 = Math.ceil((nowMinutesOfDay + 10) / 5) * 5;

  const getDeadlineEndMins = (candidateDate: string, eveningCutoffMins: number): number => {
    if (candidateDate === dueDate && dueTiming !== 'end-of-day') {
      const delayMode = delaysByDate[candidateDate]?.mode ?? 'regular';
      const dueClass = hasCourseClassOnDate(candidateDate, courseId, delayMode);
      if (dueClass) {
        return Math.min(eveningCutoffMins, toMins(dueClass.startTime) - 10);
      }
    }
    return eveningCutoffMins;
  };

  const tryPass = (eveningCutoffMins: number, allowEarlyMorningOnDueDate = false) => {
    for (let offset = 0; offset <= 21; offset++) {
      const candidateDate = addDays(effectiveStart, offset);
      if (candidateDate > dueDate) break;

      const delayMode = delaysByDate[candidateDate]?.mode ?? 'regular';
      const maxEndMins = getDeadlineEndMins(candidateDate, eveningCutoffMins);

      if (allowEarlyMorningOnDueDate && candidateDate === dueDate && dueTiming !== 'end-of-day') {
        const dueClass = hasCourseClassOnDate(candidateDate, courseId, delayMode);
        if (dueClass) {
          const morningEnd = toMins(dueClass.startTime) - 10;
          const morningStart =
            candidateDate === todayIso ? Math.max(6 * 60 + 15, roundedNowPlus10) : 6 * 60 + 15;
          if (morningStart + durationMins <= morningEnd) {
            const busy = existingBlocks
              .filter(
                (b) =>
                  b.date === candidateDate &&
                  !/senior privileges/i.test(b.title) &&
                  (b.kind !== 'empty-zone' || Boolean(b.assignedIdeaId || b.assignedGoalId))
              )
              .map((b) => ({ start: toMins(b.startTime), end: toMins(b.endTime) }));
            for (let cursor = morningStart; cursor + durationMins <= morningEnd; cursor += 5) {
              const end = cursor + durationMins;
              if (!busy.some((iv) => cursor < iv.end && iv.start < end)) {
                return {
                  date: candidateDate,
                  startTime: fromMins(cursor),
                  endTime: fromMins(end),
                };
              }
            }
          }
        }
      }

      const minStartMins =
        candidateDate === todayIso ? roundedNowPlus10 : undefined;

      const slot = findAvailableHomeworkSlotOnDate({
        isoDate: candidateDate,
        durationMins,
        existingBlocks,
        delayMode,
        minStartMins,
        maxEndMins,
      });

      if (slot) {
        return { date: candidateDate, ...slot };
      }
    }
    return null;
  };

  // Pass 1: normal evening cap (9:30 PM), strictly before due class!
  const normal = tryPass(21 * 60 + 30);
  if (normal) return normal;

  // Pass 2: extended evening cap (11:15 PM), still strictly before due class & non-overlapping!
  const stretched = tryPass(23 * 60 + 15);
  if (stretched) return stretched;

  // Pass 3: early morning before class on dueDate (6:15 AM .. classStart - 10m), NEVER after class!
  const beforeClassMorning = tryPass(23 * 60 + 30, true);
  if (beforeClassMorning) return beforeClassMorning;

  // Pass 4: if dueTiming === 'end-of-day' or no class meeting on dueDate, try up to dueDate evening
  const dueClassOnDueDate =
    dueTiming !== 'end-of-day'
      ? hasCourseClassOnDate(dueDate, courseId, delaysByDate[dueDate]?.mode ?? 'regular')
      : null;

  if (!dueClassOnDueDate) {
    const slot = findAvailableHomeworkSlotOnDate({
      isoDate: dueDate,
      durationMins,
      existingBlocks,
      delayMode: delaysByDate[dueDate]?.mode ?? 'regular',
      minStartMins: dueDate === todayIso ? roundedNowPlus10 : undefined,
      maxEndMins: 23 * 60 + 30,
    });
    if (slot) {
      return { date: dueDate, ...slot };
    }
  }

  // Absolute last resort: ALWAYS stay on or before dueDate (before class if dueDate has class!), never AFTER the test/class!
  const fallbackDate =
    dueClassOnDueDate && effectiveStart < dueDate ? addDays(dueDate, -1) : effectiveStart;
  const delayMode = delaysByDate[fallbackDate]?.mode ?? 'regular';
  const dayEnds = existingBlocks
    .filter((b) => b.date === fallbackDate && !/senior privileges/i.test(b.title))
    .map((b) => toMins(b.endTime));
  const rawStart = Math.max(
    getEarliestHomeArrivalMinutes(fallbackDate, delayMode),
    fallbackDate === todayIso ? roundedNowPlus10 : 0,
    ...(dayEnds.length ? dayEnds : [0])
  );
  const clampedStart = Math.min(rawStart, 23 * 60 + 55 - durationMins);
  return {
    date: fallbackDate,
    startTime: fromMins(Math.max(0, clampedStart)),
    endTime: fromMins(Math.min(23 * 60 + 55, Math.max(0, clampedStart) + durationMins)),
  };
}

/**
 * If an urgent assignment due soon (e.g. tomorrow's test/review) cannot fit before 10:30 PM on `todayIso`
 * because a less-urgent auto-scheduled `sch-hw-*` block due on a LATER date (e.g. Eco due Friday) is occupying
 * tonight's slot, shifts that less-urgent block forward to the next open day strictly before its own deadline!
 */
function tryDeferLessUrgentBlockOnDate(params: {
  targetDate: string;
  urgentDueDate: string;
  workingBlocks: CalendarBlock[];
  todayIso: string;
  nowMinutesOfDay: number;
  delaysByDate?: Record<string, { mode: OhchsDelayMode }>;
}): boolean {
  const { targetDate, urgentDueDate, workingBlocks, todayIso, nowMinutesOfDay, delaysByDate = {} } =
    params;

  let movedAny = false;
  const deferCandidates = workingBlocks
    .map((blk, idx) => ({ blk, idx, meta: parseHwMetaFromBlock(blk) }))
    .filter(
      ({ blk, meta }) =>
        Boolean(meta) &&
        blk.id.startsWith('sch-hw-') &&
        !blk.completed &&
        blk.date === targetDate &&
        meta!.dueDate > urgentDueDate &&
        // Only move blocks that haven't already started yet
        (targetDate > todayIso || toMins(blk.startTime) >= nowMinutesOfDay)
    )
    .sort((a, b) => b.meta!.dueDate.localeCompare(a.meta!.dueDate));

  for (const cand of deferCandidates) {
    const durationMins = Math.max(20, toMins(cand.blk.endTime) - toMins(cand.blk.startTime));
    const nextStart = addDays(targetDate, 1);
    if (nextStart > cand.meta!.dueDate) continue;

    // Try finding a normal slot strictly before cand's own due class starting tomorrow
    const withoutSelf = workingBlocks.filter((b) => b.id !== cand.blk.id);
    const delayMode = delaysByDate[nextStart]?.mode ?? 'regular';
    let maxEndMins = 21 * 60 + 30;
    if (nextStart === cand.meta!.dueDate && cand.meta!.dueTiming !== 'end-of-day') {
      const dueClass = hasCourseClassOnDate(nextStart, cand.meta!.courseId, delayMode);
      if (dueClass) maxEndMins = Math.min(maxEndMins, toMins(dueClass.startTime) - 10);
    }

    const slot = findAvailableHomeworkSlotOnDate({
      isoDate: nextStart,
      durationMins,
      existingBlocks: withoutSelf,
      delayMode,
      maxEndMins,
    });

    if (slot) {
      workingBlocks[cand.idx] = {
        ...cand.blk,
        date: nextStart,
        startTime: slot.startTime,
        endTime: slot.endTime,
        updatedAt: new Date().toISOString(),
      };
      movedAny = true;
    }
  }

  return movedAny;
}

const DEDUP_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'onto',
  'about',
  'over',
  'eco',
  'lit',
  'precalc',
  'pre',
  'calc',
  'physics',
  'study',
  'read',
  'reading',
  'notes',
  'note',
  'homework',
  'hw',
  'assignment',
  'class',
  'inclass',
  'part',
  'unit',
  'chapter',
  'due',
  'today',
  'tomorrow',
  'work',
  'activity',
  'sheet',
  'worksheet',
]);

interface NormalizedSchoolworkSig {
  core: string;
  nums: string[];
  words: string[];
  isExam: boolean;
  isReview: boolean;
}

function normalizeSchoolworkSignature(rawText: string): NormalizedSchoolworkSig {
  const cleaned = (rawText || '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^study:\s*/i, '')
    .replace(/\(\s*in[\s-]?class\s*\)/gi, '')
    .toLowerCase();
  const isExam = /\b(test|exam|quiz|midterm|final)\b/i.test(cleaned);
  const isReview = /\breview\b/i.test(cleaned);
  const tokens = cleaned.split(/[^a-z0-9]+/).filter(Boolean);
  const nums = tokens.filter((t) => /^\d+$/.test(t));
  const words = Array.from(
    new Set(
      tokens.filter((t) => !/^\d+$/.test(t) && t.length >= 2 && !DEDUP_STOP_WORDS.has(t))
    )
  );
  const core = tokens.filter((t) => !DEDUP_STOP_WORDS.has(t)).join(' ');
  return { core, nums, words, isExam, isReview };
}

function extractClassroomAssignmentKey(text: string | undefined): string | null {
  if (!text) return null;
  const m = text.match(
    /classroom\.google\.com\/(?:u\/\d+\/)?c\/[^/\s]+\/(?:a|m|sa)\/([A-Za-z0-9_-]+)/i
  );
  return m ? m[1] : null;
}

function areNumericTokensCompatible(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return true;
  if (a.join(',') === b.join(',')) return true;
  // Allow subset match ONLY when primary number matches (e.g., "Unit 2 Test" ['2'] vs "Unit 2 Part 1 Test" ['2','1'])
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter[0] !== longer[0]) return false;
  const longerSet = new Set(longer);
  return shorter.every((n) => longerSet.has(n));
}

function signaturesRepresentSameItem(
  incoming: NormalizedSchoolworkSig,
  existing: NormalizedSchoolworkSig
): boolean {
  // Never merge a Test/Quiz with a non-exam Review/Homework sheet (e.g. "Unit 2 Review" vs "Unit 2 Test")
  if (incoming.isExam !== existing.isExam) {
    return false;
  }
  if (incoming.isReview !== existing.isReview) {
    return false;
  }

  if (incoming.core.length >= 4 && incoming.core === existing.core) {
    return true;
  }

  if (!areNumericTokensCompatible(incoming.nums, existing.nums)) {
    return false;
  }

  // Exact number-bearing match (e.g. "Lesson 6 Part 2" vs "Lesson 6 Exponential Modeling Part 2")
  if (incoming.words.length === 0 || existing.words.length === 0) {
    return (
      incoming.nums.length > 0 &&
      existing.nums.length > 0 &&
      incoming.nums.join(',') === existing.nums.join(',')
    );
  }

  const shorter =
    incoming.words.length <= existing.words.length ? incoming.words : existing.words;
  const longerSet = new Set(
    incoming.words.length <= existing.words.length ? existing.words : incoming.words
  );
  const overlap = shorter.filter((w) => longerSet.has(w)).length;
  const ratio = overlap / shorter.length;

  // High token containment (e.g. "unit 2 test" inside "unit 2 part 1 test", or "lesson 6" + "exponential modeling")
  if (shorter.length >= 2 && ratio >= 0.65 && overlap >= 2) {
    return true;
  }
  // Single strong keyword + identical number (e.g. "lesson 6" + "part 2" vs "lesson 6" + "exponential modeling")
  if (
    incoming.nums.length > 0 &&
    existing.nums.length > 0 &&
    overlap >= 1 &&
    ratio >= 0.5 &&
    incoming.nums[0] === existing.nums[0]
  ) {
    return true;
  }

  return false;
}

function isDismissedByUser(
  courseId: SchoolCourseId,
  slug: string,
  title: string,
  moduleNumbers: number[],
  dismissedBlockIds: Set<string>,
  dismissedIdeaIds: Set<string>
): boolean {
  const blockId = `sch-hw-${courseId}-${slug}`;
  const ideaId = `sch-idea-${courseId}-${slug}`;
  if (dismissedBlockIds.has(blockId) || dismissedIdeaIds.has(ideaId)) {
    return true;
  }

  const prefixBlock = `sch-hw-${courseId}-`;
  const prefixIdea = `sch-idea-${courseId}-`;
  const allDismissedSlugs: string[] = [];
  for (const id of dismissedBlockIds) {
    if (id.startsWith(prefixBlock)) allDismissedSlugs.push(id.slice(prefixBlock.length));
  }
  for (const id of dismissedIdeaIds) {
    if (id.startsWith(prefixIdea)) allDismissedSlugs.push(id.slice(prefixIdea.length));
  }

  const incomingSig = normalizeSchoolworkSignature(`${title} ${slug}`);

  for (const dSlug of allDismissedSlugs) {
    if (courseId === 'eco' && moduleNumbers.length > 0 && !incomingSig.isExam) {
      const dismissedMods = resolveEcoModuleNumbers({ title: dSlug.replace(/-/g, ' ') });
      if (dismissedMods.some((m) => moduleNumbers.includes(m))) {
        return true;
      }
    }
    const prevSig = normalizeSchoolworkSignature(dSlug.replace(/-/g, ' '));
    if (signaturesRepresentSameItem(incomingSig, prevSig)) {
      return true;
    }
  }
  return false;
}

function findMatchingExistingCourseIdea(params: {
  courseId: SchoolCourseId;
  resolvedFolder: string;
  ideaId: string;
  slug: string;
  title: string;
  moduleNumbers: number[];
  sourceUrl?: string;
  existingIdeas: IdeaItem[];
}): IdeaItem | undefined {
  const {
    courseId,
    resolvedFolder,
    ideaId,
    slug,
    title,
    moduleNumbers,
    sourceUrl,
    existingIdeas,
  } = params;

  const exact = existingIdeas.find((i) => i.id === ideaId);
  if (exact) return exact;

  const ideaPrefix = `sch-idea-${courseId}-`;
  const incomingSig = normalizeSchoolworkSignature(`${title} ${slug}`);
  const incomingClassroomKey = extractClassroomAssignmentKey(sourceUrl);

  for (const idea of existingIdeas) {
    const belongsToCourse =
      idea.id.startsWith(ideaPrefix) ||
      idea.project.toLowerCase() === resolvedFolder.toLowerCase();
    if (!belongsToCourse) continue;

    // 1. Same Google Classroom assignment URL key
    if (incomingClassroomKey) {
      const existingKey = extractClassroomAssignmentKey(idea.notes);
      if (existingKey && existingKey === incomingClassroomKey) {
        return idea;
      }
    }

    // 2. Eco module numbers overlap (prevents "Modules 17 & 18", "Modules 17 & 18 Notes", "Modules 17 & 18 Reading" duplicates!)
    const idSlugPart = idea.id.startsWith(ideaPrefix)
      ? idea.id.slice(ideaPrefix.length).replace(/-/g, ' ')
      : '';
    const existingSig = normalizeSchoolworkSignature(`${idea.title} ${idSlugPart}`);

    if (
      courseId === 'eco' &&
      moduleNumbers.length > 0 &&
      !incomingSig.isExam &&
      !existingSig.isExam
    ) {
      const existingMods = resolveEcoModuleNumbers({
        title: `${idea.title} ${idSlugPart}`,
        contextDetails: idea.notes,
      });
      if (existingMods.some((m) => moduleNumbers.includes(m))) {
        return idea;
      }
    }

    // 3. Semantic title/slug signature match (strict on numbers & exam vs review!)
    if (signaturesRepresentSameItem(incomingSig, existingSig)) {
      return idea;
    }
  }

  return undefined;
}

const COURSE_FOLDER_MATCHERS: Record<SchoolCourseId, RegExp> = {
  eco: /\b(env|environ|eco|apes)\b/i,
  lit: /\b(lit|literature|english)\b/i,
  precalc: /\b(pre-?calc|calculus|math|trig)\b/i,
  physics: /\b(phys|physics)\b/i,
};

/**
 * Dynamically resolves which project folder belongs to `courseId` so if the user renames
 * a folder (e.g. "AP Env Science" -> "Environmental Science" or "AP Pre-Calc" -> "Math"),
 * future syncs automatically follow the renamed folder and NEVER recreate the old folder name!
 */
export function resolveCourseProjectFolder(
  courseId: SchoolCourseId,
  existingProjects: string[],
  existingIdeas: IdeaItem[]
): string {
  const projectSet = new Set(existingProjects);
  const ideaPrefix = `sch-idea-${courseId}-`;

  // 1. Follow whichever existing folder already holds this course's synced items
  const counts = new Map<string, number>();
  for (const idea of existingIdeas) {
    if (idea.id.startsWith(ideaPrefix) && idea.project && projectSet.has(idea.project)) {
      counts.set(idea.project, (counts.get(idea.project) ?? 0) + 1);
    }
  }
  if (counts.size > 0) {
    const topFolder = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0];
    return topFolder;
  }

  // 2. Otherwise match an existing folder by course keyword (e.g. "Environmental Science")
  const matcher = COURSE_FOLDER_MATCHERS[courseId];
  const matchedProject = existingProjects.find((p) => matcher.test(p));
  if (matchedProject) {
    return matchedProject;
  }

  // 3. Fallback to default folder name
  return SCHOOL_COURSES[courseId].projectFolder;
}

/**
 * Builds a concise summary of items already in this class folder (both active and archived/completed)
 * plus deleted slugs, so Gemini skips them before returning results.
 */
export function buildExistingCourseContextForAi(params: {
  courseId: SchoolCourseId;
  existingIdeas: IdeaItem[];
  existingProjects: string[];
  dismissedIdeaIds?: Set<string>;
}): string {
  const { courseId, existingIdeas, existingProjects, dismissedIdeaIds = new Set() } = params;
  const folder = resolveCourseProjectFolder(courseId, existingProjects, existingIdeas);
  const ideaPrefix = `sch-idea-${courseId}-`;

  const activeTitles: string[] = [];
  const completedTitles: string[] = [];

  for (const idea of existingIdeas) {
    const belongs =
      idea.id.startsWith(ideaPrefix) ||
      idea.project.toLowerCase() === folder.toLowerCase();
    if (!belongs) continue;
    const label = idea.title.trim();
    if (!label) continue;
    if (idea.status === 'completed') {
      completedTitles.push(label);
    } else {
      activeTitles.push(label);
    }
  }

  for (const id of dismissedIdeaIds) {
    if (id.startsWith(ideaPrefix)) {
      completedTitles.push(id.slice(ideaPrefix.length).replace(/-/g, ' '));
    }
  }

  const lines: string[] = [];
  if (activeTitles.length > 0) {
    lines.push(
      `Already active in "${folder}" folder (DO NOT add again): ${activeTitles
        .slice(0, 30)
        .join(' | ')}`
    );
  }
  if (completedTitles.length > 0) {
    lines.push(
      `Already completed/archived by student (NEVER bring these up again): ${completedTitles
        .slice(-45)
        .join(' | ')}`
    );
  }
  return lines.join('\n');
}

/**
 * Pragmatic Folder-Only Schoolwork Sync:
 * - Adds new upcoming due-date assignments, tests/quizzes, labs, and in-class items ONLY to
 *   each class's folder in Ideas (NEVER creates calendar blocks and NEVER edits OHCHS class blocks).
 * - If an item matches ANY already-active note, ANY completed/archived note, or ANY deleted
 *   tombstone for that class (exact or semantic/module match), it is skipped permanently so the AI
 *   never duplicates items or brings back completed work.
 */
export function applyExtractedAssignmentsToSchedule(params: {
  assignments: StandardizedExtractedAssignment[];
  existingBlocks: CalendarBlock[];
  existingIdeas: IdeaItem[];
  existingProjects: string[];
  audiobookTracks?: ApesAudiobookTrack[];
  todayIso: string;
  nowMinutesOfDay: number;
  delaysByDate?: Record<string, { mode: OhchsDelayMode }>;
  /** Block IDs manually deleted by the user in Intuition — NEVER resurrect these! */
  dismissedBlockIds?: Set<string>;
  /** Idea IDs manually deleted by the user in Intuition — NEVER resurrect these! */
  dismissedIdeaIds?: Set<string>;
}): {
  blocks: CalendarBlock[];
  ideas: IdeaItem[];
  projects: string[];
  removedBlockIds: string[];
  addedCount: number;
  updatedCount: number;
} {
  const {
    assignments,
    existingBlocks,
    existingIdeas,
    existingProjects,
    audiobookTracks = APES_AUDIOBOOK_TRACKS,
    todayIso,
    dismissedBlockIds = new Set<string>(),
    dismissedIdeaIds = new Set<string>(),
  } = params;

  const workingIdeas = existingIdeas.map((i) => ({ ...i }));
  const neededProjects = new Set<string>(existingProjects);

  let addedCount = 0;

  // Process earliest-due items first so priority order in the class folder is chronological
  const sortedAssignments = [...assignments].sort((a, b) =>
    (a.dueDate || '').localeCompare(b.dueDate || '')
  );

  for (const item of sortedAssignments) {
    const course = SCHOOL_COURSES[item.courseId];
    if (!course || !item.dueDate) continue;

    // Folder-only pragmatic rule: skip past-due or already-turned-in items so folders stay focused on active work
    if (item.dueDate < todayIso || Boolean(item.isCompleted)) {
      continue;
    }

    const ideaId = `sch-idea-${item.courseId}-${item.slug}`;
    const shortTitle = cleanAssignmentTitle(item.title, item.courseId);
    const resolvedEcoModules =
      item.courseId === 'eco' ? resolveEcoModuleNumbers(item) : [];

    // 1. Respect manual deletions (tombstones) — exact or semantic/module match
    if (
      isDismissedByUser(
        item.courseId,
        item.slug,
        shortTitle,
        resolvedEcoModules,
        dismissedBlockIds,
        dismissedIdeaIds
      )
    ) {
      continue;
    }

    const resolvedFolder = resolveCourseProjectFolder(
      item.courseId,
      Array.from(neededProjects),
      workingIdeas
    );

    // 2. Respect ALL existing items in the class folder — BOTH active AND completed/archived!
    //    If marked done (in Complete/Archive) or already present in the folder, NEVER add it again!
    const existingMatch = findMatchingExistingCourseIdea({
      courseId: item.courseId,
      resolvedFolder,
      ideaId,
      slug: item.slug,
      title: shortTitle,
      moduleNumbers: resolvedEcoModules,
      sourceUrl: item.sourceUrl,
      existingIdeas: workingIdeas,
    });
    if (existingMatch) {
      continue;
    }

    neededProjects.add(resolvedFolder);

    const isTestOrQuiz = item.category === 'test' || item.category === 'quiz';
    const isInClass =
      !isTestOrQuiz &&
      (item.workLocation === 'in-class' || item.dueTiming === 'in-class');

    // Compute realistic duration hint (used if the student decides to place it on their calendar later)
    let estimatedMinutes = isInClass ? 30 : Math.max(20, Math.min(180, item.fallbackMinutes || 60));
    let durationOriginNote = '';
    if (item.courseId === 'eco' && resolvedEcoModules.length > 0 && !isInClass) {
      const audioCalc = computeEcoModulesDurationWithBuffer(
        resolvedEcoModules,
        audiobookTracks,
        1.2
      );
      if (audioCalc) {
        estimatedMinutes = audioCalc.bufferedMinutes;
        durationOriginNote = audioCalc.breakdownLabel;
      }
    }

    // Gather clean helpful links (Eco audiobook links + Google Classroom detail link)
    const linkLines: string[] = [];
    const seenUrls = new Set<string>();
    const addLinkLine = (label: string, url: string | undefined) => {
      const clean = (url || '').trim().replace(/[.,;:!?]+$/, '');
      if (!clean || !/^https?:\/\//i.test(clean) || seenUrls.has(clean)) return;
      seenUrls.add(clean);
      linkLines.push(`${label}: ${clean}`);
    };

    if (item.courseId === 'eco' && resolvedEcoModules.length > 0) {
      for (const m of resolvedEcoModules) {
        addLinkLine(`Module ${m} Audiobook`, `${APES_AUDIOBOOK_WEBSITE_BASE}/?module=${m}`);
      }
    }
    const embeddedUrls = `${item.contextDetails || ''} ${item.startingStep || ''}`.match(
      /https?:\/\/[^\s)<>\]"']+/gi
    );
    for (const rawUrl of embeddedUrls ?? []) {
      addLinkLine(labelForSourceUrl(rawUrl), rawUrl);
    }
    if (item.sourceUrl) {
      addLinkLine(labelForSourceUrl(item.sourceUrl), item.sourceUrl);
    }

    const friendlyDate = formatFriendlyShortDate(item.dueDate);
    const kindDateHeader = isInClass
      ? `In class · ${friendlyDate}`
      : item.category === 'quiz'
      ? `Quiz · ${friendlyDate}`
      : item.category === 'test'
      ? `Test · ${friendlyDate}`
      : `Due · ${friendlyDate}`;

    const cleanBodyText = cleanNoteBody(item.contextDetails, item.startingStep, shortTitle);
    const cleanStartingStep = cleanNoteBody(item.startingStep, '', shortTitle) || shortTitle;
    const noteTitle = isInClass ? `${shortTitle} (In class)` : shortTitle;
    const noteBody = [
      `${kindDateHeader} · ${course.teacher}`,
      cleanBodyText,
      durationOriginNote,
      linkLines.length > 0 ? linkLines.join('\n') : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const folderActiveCount = workingIdeas.filter(
      (i) => i.project === resolvedFolder && i.status !== 'completed'
    ).length;

    workingIdeas.push({
      id: ideaId,
      project: resolvedFolder,
      priorityRank: folderActiveCount + 1,
      title: noteTitle,
      startingStep: cleanStartingStep,
      notes: noteBody,
      isBottleneck: item.category === 'lab' || isTestOrQuiz,
      status: 'active',
      estimatedMinutes,
      createdAt: item.assignedDate || todayIso,
      updatedAt: new Date().toISOString(),
    });
    addedCount++;
  }

  return {
    blocks: existingBlocks,
    ideas: workingIdeas,
    projects: Array.from(neededProjects),
    removedBlockIds: [],
    addedCount,
    updatedCount: 0,
  };
}
