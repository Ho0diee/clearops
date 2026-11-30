import type { DayGoalItem, GoalRecurrence } from '../types/tracker.js';
import { addDaysIso, getDateRangeInclusive, getDayOfWeek, getLocalDateIso } from './time.js';

export function makeGoalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dg_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `dg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeSeriesId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `gs_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `gs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Applies a recurrence rule (`none`, `daily-until-sunday`, or `custom-days`) to a goal on `sourceDateIso`:
 * - Reconciles all occurrences belonging to the same `seriesId` across the editable window
 *   (`>= minEditableDateIso` through `recurrence.untilDate`), both adding missing selected weekdays
 *   and removing unchecked weekdays even when edited from a later day in the week.
 * - Preserves past dates (`< minEditableDateIso`, except `sourceDateIso` itself) untouched.
 * - Preserves `done` status and existing goal IDs per date when occurrences match.
 */
export function applyGoalRecurrenceToMap(
  dayGoals: Record<string, DayGoalItem[]>,
  sourceDateIso: string,
  goalId: string,
  recurrence: GoalRecurrence,
  nowMs: number = Date.now(),
  minEditableDateIso: string = getLocalDateIso(nowMs),
): Record<string, DayGoalItem[]> {
  const sourceList = dayGoals[sourceDateIso] || [];
  const sourceItem = sourceList.find((g) => g.id === goalId);
  if (!sourceItem) return dayGoals;

  const seriesId =
    recurrence.kind === 'none'
      ? sourceItem.seriesId
      : sourceItem.seriesId || makeSeriesId();

  const nextMap: Record<string, DayGoalItem[]> = {};

  if (recurrence.kind === 'none' || !seriesId) {
    for (const [dateKey, items] of Object.entries(dayGoals)) {
      if (dateKey === sourceDateIso) {
        nextMap[dateKey] = items.map((g) =>
          g.id === goalId
            ? {
                ...g,
                seriesId: undefined,
                recurrence: undefined,
              }
            : g,
        );
        continue;
      }

      if (dateKey >= minEditableDateIso && seriesId) {
        const kept = items.filter((item) => item.seriesId !== seriesId);
        if (kept.length > 0) {
          nextMap[dateKey] = kept;
        }
      } else if (items.length > 0) {
        nextMap[dateKey] = [...items];
      }
    }
    return nextMap;
  }

  const weekStart = addDaysIso(recurrence.untilDate, -6);
  let windowStart: string;

  if (recurrence.kind === 'custom-days') {
    windowStart = weekStart > minEditableDateIso ? weekStart : minEditableDateIso;
    if (sourceDateIso < windowStart) {
      windowStart = sourceDateIso;
    }
  } else {
    let earliestSeriesDate = sourceDateIso;
    const minWindow = weekStart > minEditableDateIso ? weekStart : minEditableDateIso;
    if (sourceItem.seriesId) {
      for (const [dateKey, items] of Object.entries(dayGoals)) {
        if (dateKey < minWindow || dateKey >= earliestSeriesDate) continue;
        if (items.some((item) => item.seriesId === sourceItem.seriesId)) {
          earliestSeriesDate = dateKey;
        }
      }
    }
    windowStart = earliestSeriesDate;
  }

  const normalizedDays =
    recurrence.kind === 'custom-days'
      ? new Set(recurrence.days.filter((d) => d >= 0 && d <= 6))
      : null;

  const targetDates =
    windowStart <= recurrence.untilDate
      ? getDateRangeInclusive(windowStart, recurrence.untilDate)
      : [];
  const selectedDates = new Set<string>();
  for (const targetDate of targetDates) {
    if (!normalizedDays || normalizedDays.has(getDayOfWeek(targetDate))) {
      selectedDates.add(targetDate);
    }
  }

  const populatedDates = new Set<string>();

  for (const [dateKey, items] of Object.entries(dayGoals)) {
    const isEditable = dateKey === sourceDateIso || dateKey >= minEditableDateIso;
    if (!isEditable) {
      if (items.length > 0) {
        nextMap[dateKey] = [...items];
      }
      continue;
    }

    if (selectedDates.has(dateKey)) {
      let replaced = false;
      const updated: DayGoalItem[] = [];
      for (const item of items) {
        const isTarget =
          (dateKey === sourceDateIso && item.id === goalId) ||
          item.seriesId === seriesId;
        if (isTarget) {
          if (!replaced) {
            replaced = true;
            populatedDates.add(dateKey);
            updated.push({
              ...item,
              text: sourceItem.text,
              group: sourceItem.group,
              seriesId,
              recurrence,
              notifyAt: sourceItem.notifyAt,
              notifyToken: sourceItem.notifyToken,
            });
          }
        } else {
          updated.push(item);
        }
      }
      if (updated.length > 0) {
        nextMap[dateKey] = updated;
      }
      continue;
    }

    const kept = items.filter(
      (item) =>
        !(
          (dateKey === sourceDateIso && item.id === goalId) ||
          item.seriesId === seriesId
        ),
    );
    if (kept.length > 0) {
      nextMap[dateKey] = kept;
    }
  }

  for (const targetDate of targetDates) {
    if (!selectedDates.has(targetDate) || populatedDates.has(targetDate)) {
      continue;
    }

    const existingForDate = nextMap[targetDate] || [];
    const copy: DayGoalItem = {
      id: makeGoalId(),
      text: sourceItem.text,
      done: false,
      group: sourceItem.group,
      seriesId,
      recurrence,
      notifyAt: sourceItem.notifyAt,
      notifyToken: sourceItem.notifyToken,
      createdAtMs: nowMs,
    };
    nextMap[targetDate] = [...existingForDate, copy];
  }

  return nextMap;
}

/**
 * Self-healing migration: if any goal in a recurring series has a folder `group`
 * on an earlier date while future occurrences of the same `seriesId` are missing
 * their `group`, propagate it forward.
 */
export function backfillMissingSeriesGroups(
  dayGoals: Record<string, DayGoalItem[]>,
): Record<string, DayGoalItem[]> {
  const sortedDates = Object.keys(dayGoals).sort();
  const groupBySeries = new Map<string, string>();
  for (const d of sortedDates) {
    for (const g of dayGoals[d]) {
      if (g.seriesId && g.group && g.group.trim() && !groupBySeries.has(g.seriesId)) {
        groupBySeries.set(g.seriesId, g.group.trim());
      }
    }
  }
  if (groupBySeries.size === 0) return dayGoals;

  let anyChanged = false;
  const next: Record<string, DayGoalItem[]> = {};
  for (const d of sortedDates) {
    const items = dayGoals[d];
    let listChanged = false;
    const mapped = items.map((g) => {
      if (!g.group && g.seriesId && groupBySeries.has(g.seriesId)) {
        listChanged = true;
        anyChanged = true;
        return { ...g, group: groupBySeries.get(g.seriesId) };
      }
      return g;
    });
    next[d] = listChanged ? mapped : items;
  }

  return anyChanged ? next : dayGoals;
}
