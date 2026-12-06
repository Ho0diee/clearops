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

export type DeleteGoalScope = 'single' | 'this-and-future';

/**
 * Propagates the relative order of recurring goals (`seriesId`) from `sourceDateIso`
 * to all other editable days (`>= minEditableDateIso`), leaving one-off goals in place.
 */
export function propagateRecurringOrderAcrossDays(
  dayGoals: Record<string, DayGoalItem[]>,
  sourceDateIso: string,
  minEditableDateIso: string,
): {
  dayGoals: Record<string, DayGoalItem[]>;
  touchedDates: string[];
} {
  const sourceList = dayGoals[sourceDateIso] || [];
  const sourceOrderRank = new Map<string, number>();
  for (const item of sourceList) {
    if (item.seriesId && !sourceOrderRank.has(item.seriesId)) {
      sourceOrderRank.set(item.seriesId, sourceOrderRank.size);
    }
  }
  if (sourceOrderRank.size < 2) {
    return { dayGoals, touchedDates: [] };
  }

  let anyChanged = false;
  const touchedDates: string[] = [];
  const nextMap: Record<string, DayGoalItem[]> = { ...dayGoals };

  for (const [d, list] of Object.entries(dayGoals)) {
    if (d === sourceDateIso || d < minEditableDateIso || list.length < 2) {
      continue;
    }

    const matchedIndices: number[] = [];
    const matchedItems: DayGoalItem[] = [];
    for (let i = 0; i < list.length; i++) {
      const sid = list[i].seriesId;
      if (sid && sourceOrderRank.has(sid)) {
        matchedIndices.push(i);
        matchedItems.push(list[i]);
      }
    }
    if (matchedIndices.length < 2) continue;

    const sortedItems = [...matchedItems].sort(
      (a, b) => sourceOrderRank.get(a.seriesId!)! - sourceOrderRank.get(b.seriesId!)!,
    );

    const nextList = [...list];
    let listChanged = false;
    for (let k = 0; k < matchedIndices.length; k++) {
      const idx = matchedIndices[k];
      if (nextList[idx].id !== sortedItems[k].id) {
        listChanged = true;
      }
      nextList[idx] = sortedItems[k];
    }

    if (listChanged) {
      anyChanged = true;
      nextMap[d] = nextList;
      touchedDates.push(d);
    }
  }

  return {
    dayGoals: anyChanged ? nextMap : dayGoals,
    touchedDates,
  };
}

/**
 * Deletes a goal on `dateIso`.
 * - `scope === 'single'`: removes only `goalId` on `dateIso` (and records `seriesId` in
 *   `dismissedSeriesDates[dateIso]` if it belongs to a `forever` series so it won't re-materialize on that day).
 * - `scope === 'this-and-future'`: removes `goalId` on `dateIso` and all occurrences of the same `seriesId`
 *   on dates `>= dateIso`, and caps any earlier occurrences (`< dateIso`) to `forever: false` so past history
 *   stays intact while future dates never re-materialize.
 */
export function deleteGoalFromMap(params: {
  dayGoals: Record<string, DayGoalItem[]>;
  dismissedSeriesDates?: Record<string, string[]>;
  dateIso: string;
  goalId: string;
  scope?: DeleteGoalScope;
}): {
  dayGoals: Record<string, DayGoalItem[]>;
  dismissedSeriesDates: Record<string, string[]>;
  affectedDates: string[];
} {
  const {
    dayGoals,
    dismissedSeriesDates = {},
    dateIso,
    goalId,
    scope = 'single',
  } = params;

  const existingList = dayGoals[dateIso] || [];
  const removedGoal = existingList.find((g) => g.id === goalId);
  const targetSeriesId = removedGoal?.seriesId;
  const affectedDates = new Set<string>([dateIso]);

  if (scope !== 'this-and-future' || !targetSeriesId) {
    const filtered = existingList.filter((g) => g.id !== goalId);
    const nextMap = { ...dayGoals };
    if (filtered.length > 0) {
      nextMap[dateIso] = filtered;
    } else {
      delete nextMap[dateIso];
    }

    let nextDismissed = dismissedSeriesDates;
    if (
      removedGoal?.seriesId &&
      removedGoal.recurrence?.kind !== 'none' &&
      removedGoal.recurrence?.forever !== false
    ) {
      const prevIds = nextDismissed[dateIso] || [];
      if (!prevIds.includes(removedGoal.seriesId)) {
        nextDismissed = {
          ...nextDismissed,
          [dateIso]: [...prevIds, removedGoal.seriesId],
        };
      }
    }

    return {
      dayGoals: nextMap,
      dismissedSeriesDates: nextDismissed,
      affectedDates: Array.from(affectedDates),
    };
  }

  const prevDayIso = addDaysIso(dateIso, -1);
  const nextMap: Record<string, DayGoalItem[]> = {};

  for (const [d, list] of Object.entries(dayGoals)) {
    if (d >= dateIso) {
      const kept = list.filter((g) => !(g.id === goalId || g.seriesId === targetSeriesId));
      if (kept.length !== list.length) {
        affectedDates.add(d);
      }
      if (kept.length > 0) {
        nextMap[d] = kept;
      }
    } else {
      let changed = false;
      const capped = list.map((g) => {
        if (g.seriesId !== targetSeriesId) return g;
        if (g.recurrence && g.recurrence.kind !== 'none' && g.recurrence.forever !== false) {
          changed = true;
          return {
            ...g,
            recurrence: {
              ...g.recurrence,
              forever: false,
              untilDate: prevDayIso,
            },
          };
        }
        return g;
      });
      nextMap[d] = changed ? capped : list;
    }
  }

  const nextDismissed: Record<string, string[]> = {};
  for (const [d, ids] of Object.entries(dismissedSeriesDates)) {
    if (d >= dateIso) {
      const kept = ids.filter((id) => id !== targetSeriesId);
      if (kept.length > 0) nextDismissed[d] = kept;
    } else if (ids.length > 0) {
      nextDismissed[d] = ids;
    }
  }

  return {
    dayGoals: nextMap,
    dismissedSeriesDates: nextDismissed,
    affectedDates: Array.from(affectedDates),
  };
}

export function pruneDismissedSeriesDates(
  dismissed: Record<string, string[]> | undefined,
  todayIso: string,
): Record<string, string[]> {
  if (!dismissed) return {};
  const cutoff = addDaysIso(todayIso, -7);
  const next: Record<string, string[]> = {};
  for (const [d, ids] of Object.entries(dismissed)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d >= cutoff && Array.isArray(ids) && ids.length > 0) {
      next[d] = ids;
    }
  }
  return next;
}

/**
 * Automatically extends any active `forever: true` recurring goal series
 * across `[fromDateIso .. toDateIso]` (and any existing future dates in `dayGoals`),
 * never backfilling before the series' first occurrence and respecting per-day deletions.
 */
export function materializeForeverSeriesIntoGoals(params: {
  dayGoals: Record<string, DayGoalItem[]>;
  dismissedSeriesDates?: Record<string, string[]>;
  fromDateIso: string;
  toDateIso: string;
  nowMs: number;
}): {
  dayGoals: Record<string, DayGoalItem[]>;
  changed: boolean;
  affectedDates: string[];
} {
  const { dayGoals, dismissedSeriesDates = {}, fromDateIso, toDateIso, nowMs } = params;

  const sortedDates = Object.keys(dayGoals)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();

  const seriesMeta = new Map<
    string,
    {
      earliestDate: string;
      latestDate: string;
      latestIndex: number;
      latestItem: DayGoalItem;
    }
  >();

  for (const d of sortedDates) {
    const dayItems = dayGoals[d] || [];
    for (let idx = 0; idx < dayItems.length; idx++) {
      const item = dayItems[idx];
      if (!item.seriesId) continue;
      const existing = seriesMeta.get(item.seriesId);
      if (!existing) {
        seriesMeta.set(item.seriesId, {
          earliestDate: d,
          latestDate: d,
          latestIndex: idx,
          latestItem: item,
        });
      } else {
        existing.latestDate = d;
        existing.latestIndex = idx;
        existing.latestItem = item;
      }
    }
  }

  const activeForeverSeries: Array<{
    seriesId: string;
    earliestDate: string;
    latestIndex: number;
    template: DayGoalItem;
  }> = [];

  for (const [seriesId, info] of seriesMeta.entries()) {
    const rec = info.latestItem.recurrence;
    if (rec && rec.kind !== 'none' && rec.forever !== false) {
      activeForeverSeries.push({
        seriesId,
        earliestDate: info.earliestDate,
        latestIndex: info.latestIndex,
        template: info.latestItem,
      });
    }
  }

  activeForeverSeries.sort((a, b) => a.latestIndex - b.latestIndex);

  if (activeForeverSeries.length === 0) {
    return { dayGoals, changed: false, affectedDates: [] };
  }

  const targetDateSet = new Set<string>(
    fromDateIso <= toDateIso ? getDateRangeInclusive(fromDateIso, toDateIso) : [],
  );
  for (const d of sortedDates) {
    if (d >= fromDateIso) targetDateSet.add(d);
  }

  const targetDates = Array.from(targetDateSet).sort();
  let anyChanged = false;
  const affectedDates: string[] = [];
  const nextMap: Record<string, DayGoalItem[]> = { ...dayGoals };

  for (const d of targetDates) {
    const existingList = nextMap[d] || [];
    const presentSeries = new Set(
      existingList.map((g) => g.seriesId).filter((s): s is string => Boolean(s)),
    );
    const dismissedSet = new Set(dismissedSeriesDates[d] || []);
    const dow = getDayOfWeek(d);
    let appended: DayGoalItem[] | null = null;
    let addedIdx = 0;

    for (const entry of activeForeverSeries) {
      if (d < entry.earliestDate) continue;
      if (presentSeries.has(entry.seriesId) || dismissedSet.has(entry.seriesId)) continue;
      const rec = entry.template.recurrence;
      if (!rec || rec.kind === 'none') continue;
      if (rec.kind === 'custom-days' && !rec.days.includes(dow)) continue;

      if (!appended) appended = [...existingList];
      presentSeries.add(entry.seriesId);
      const notifyAt = entry.template.notifyAt;
      appended.push({
        id: makeGoalId(),
        text: entry.template.text,
        done: false,
        ...(entry.template.group ? { group: entry.template.group } : {}),
        seriesId: entry.seriesId,
        recurrence: { ...rec, forever: true },
        ...(notifyAt
          ? {
              notifyAt,
              notifyToken: `nt_${(nowMs + addedIdx).toString(36)}_${Math.random()
                .toString(36)
                .slice(2, 8)}`,
            }
          : {}),
        createdAtMs: nowMs + addedIdx,
      });
      addedIdx += 1;
    }

    if (appended) {
      anyChanged = true;
      affectedDates.push(d);
      nextMap[d] = appended;
    }
  }

  return {
    dayGoals: anyChanged ? nextMap : dayGoals,
    changed: anyChanged,
    affectedDates,
  };
}
