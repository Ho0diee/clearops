import type { DayGoalItem, RoutineTemplate } from '../types/tracker.js';
import { makeGoalId } from './goalRecurrence.js';
import { addDaysIso, getDateRangeInclusive, getDayOfWeek } from './time.js';

export function makeRoutineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rt_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `rt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeRoutineStepId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rs_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `rs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeRoutineDismissKey(routineId: string, stepId: string): string {
  return `${routineId}:${stepId}`;
}

export function doesRoutineMatchDate(
  routine: RoutineTemplate,
  dateIso: string
): boolean {
  if (!routine.enabled) return false;
  if (routine.startDateIso && dateIso < routine.startDateIso) return false;
  if (routine.schedule.kind === 'daily') return true;
  const dow = getDayOfWeek(dateIso);
  return routine.schedule.days.includes(dow);
}

export function pruneDismissedRoutineSteps(
  dismissed: Record<string, string[]>,
  todayIso: string
): Record<string, string[]> {
  const cutoff = addDaysIso(todayIso, -7);
  const next: Record<string, string[]> = {};
  for (const [d, keys] of Object.entries(dismissed)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d >= cutoff && Array.isArray(keys) && keys.length > 0) {
      next[d] = keys;
    }
  }
  return next;
}

export function materializeRoutinesIntoGoals(params: {
  dayGoals: Record<string, DayGoalItem[]>;
  routines: RoutineTemplate[];
  dismissedRoutineSteps: Record<string, string[]>;
  fromDateIso: string;
  toDateIso: string;
  nowMs: number;
}): {
  dayGoals: Record<string, DayGoalItem[]>;
  changed: boolean;
  affectedDates: string[];
} {
  const { dayGoals, routines, dismissedRoutineSteps, fromDateIso, toDateIso, nowMs } = params;

  const targetDateSet = new Set<string>(
    fromDateIso <= toDateIso ? getDateRangeInclusive(fromDateIso, toDateIso) : []
  );
  for (const existingDate of Object.keys(dayGoals)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(existingDate) && existingDate >= fromDateIso) {
      targetDateSet.add(existingDate);
    }
  }

  const targetDates = Array.from(targetDateSet).sort();
  const routineById = new Map<string, RoutineTemplate>();
  for (const r of routines) {
    routineById.set(r.id, r);
  }

  let anyChanged = false;
  const affectedDates: string[] = [];
  const nextMap: Record<string, DayGoalItem[]> = { ...dayGoals };

  for (const dateIso of targetDates) {
    const existingList = nextMap[dateIso] || [];
    const dismissedSet = new Set(dismissedRoutineSteps[dateIso] || []);
    let dateChanged = false;

    // 1. Update or prune existing routine-linked goals on this date
    const kept: DayGoalItem[] = [];
    const presentStepKeys = new Set<string>();

    for (const item of existingList) {
      if (!item.routineId || !item.routineStepId) {
        kept.push(item);
        continue;
      }

      const routine = routineById.get(item.routineId);
      const step = routine?.steps.find((s) => s.id === item.routineStepId);
      const shouldExist = Boolean(
        routine && step && doesRoutineMatchDate(routine, dateIso)
      );

      if (!shouldExist) {
        // Keep completed history; prune unchecked future/today items whose routine changed or paused
        if (item.done) {
          kept.push(item);
        } else {
          dateChanged = true;
        }
        continue;
      }

      const key = makeRoutineDismissKey(routine!.id, step!.id);
      presentStepKeys.add(key);

      const nextGroup = routine!.name.trim() || undefined;
      const nextText = step!.text.trim();
      const nextNotifyAt = step!.notifyAt;
      let nextNotifyToken = item.notifyToken;
      if (nextNotifyAt && nextNotifyAt !== item.notifyAt) {
        nextNotifyToken = `nt_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      } else if (!nextNotifyAt) {
        nextNotifyToken = undefined;
      }

      if (
        item.text !== nextText ||
        item.group !== nextGroup ||
        item.notifyAt !== nextNotifyAt
      ) {
        dateChanged = true;
        kept.push({
          ...item,
          text: nextText,
          group: nextGroup,
          notifyAt: nextNotifyAt,
          notifyToken: nextNotifyToken,
        });
      } else {
        kept.push(item);
      }
    }

    // 2. Append missing routine steps for active routines matching this date
    let addedIdx = 0;
    for (const routine of routines) {
      if (!doesRoutineMatchDate(routine, dateIso)) continue;
      const groupName = routine.name.trim() || undefined;
      for (const step of routine.steps) {
        const key = makeRoutineDismissKey(routine.id, step.id);
        if (presentStepKeys.has(key) || dismissedSet.has(key)) continue;
        const text = step.text.trim();
        if (!text) continue;

        dateChanged = true;
        presentStepKeys.add(key);
        const notifyAt = step.notifyAt;
        kept.push({
          id: makeGoalId(),
          text,
          done: false,
          ...(groupName ? { group: groupName } : {}),
          ...(notifyAt
            ? {
                notifyAt,
                notifyToken: `nt_${(nowMs + addedIdx).toString(36)}_${Math.random()
                  .toString(36)
                  .slice(2, 8)}`,
              }
            : {}),
          routineId: routine.id,
          routineStepId: step.id,
          createdAtMs: nowMs + addedIdx,
        });
        addedIdx += 1;
      }
    }

    if (dateChanged) {
      anyChanged = true;
      affectedDates.push(dateIso);
      if (kept.length > 0) {
        nextMap[dateIso] = kept;
      } else {
        delete nextMap[dateIso];
      }
    }
  }

  return {
    dayGoals: anyChanged ? nextMap : dayGoals,
    changed: anyChanged,
    affectedDates,
  };
}
