import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FolderPlus,
  GripVertical,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DayGoalItem,
  GoalRecurrence,
  RoutineSchedule,
  RoutineTemplate,
} from '../types/tracker';
import {
  addDaysIso,
  formatChipDay,
  formatCleanDate,
  formatHhMmTo12Hour,
  formatShortDateHeader,
  getDateRangeInclusive,
  getDayOfWeek,
  getLocalDateIso,
  getNextSundayIso,
  inferDefaultNotifyTimeFromText,
} from '../utils/time';
import {
  enableMorningPush,
  getPushStatus,
  type PushStatusInfo,
} from '../utils/pushClient';

export type MorningDayOffset = 'yesterday' | 'today' | 'tomorrow';
type ComposerMode = 'none' | 'draft' | 'add';

interface MorningNotesPageProps {
  initialDay?: MorningDayOffset;
  initialDate?: string;
  morningNotes: Record<string, string>;
  dayGoals: Record<string, DayGoalItem[]>;
  routines: RoutineTemplate[];
  onChangeNote: (dateIso: string, text: string) => void;
  onAddDayGoals: (
    dateIso: string,
    items: Array<string | { text: string; group?: string }>,
  ) => void;
  onToggleDayGoal: (dateIso: string, goalId: string) => void;
  onUpdateDayGoalText: (dateIso: string, goalId: string, text: string) => void;
  onDeleteDayGoal: (dateIso: string, goalId: string) => void;
  onUpsertRoutine: (input: {
    id?: string;
    name: string;
    schedule: RoutineSchedule;
    steps: Array<{ id?: string; text: string; notifyAt?: string }>;
    enabled?: boolean;
    linkExistingDateIso?: string;
  }) => void;
  onToggleRoutineEnabled: (routineId: string) => void;
  onDeleteRoutine: (routineId: string) => void;
  onEnsureRoutinesForDate: (dateIso: string) => void;
  onArchiveMissedDayGoal: (sourceDateIso: string, goalId: string) => void;
  onCarryForwardDayGoal: (
    sourceDateIso: string,
    goalId: string,
    targetDateIso: string,
  ) => void;
  onSetDayGoalRecurrence: (
    dateIso: string,
    goalId: string,
    recurrence: GoalRecurrence,
  ) => void;
  onSetDayGoalNotification: (
    dateIso: string,
    goalId: string,
    notifyAt: string | undefined,
  ) => void;
  onReorderDayGoals?: (dateIso: string, fromIndex: number, toIndex: number) => void;
  onReorderDayGoalsByIds: (dateIso: string, orderedIds: string[]) => void;
  onSetDayGoalGroup: (
    dateIso: string,
    goalId: string,
    group: string | undefined,
  ) => void;
  onMoveDayGoal: (
    dateIso: string,
    goalId: string,
    orderedIds: string[],
    group: string | undefined,
  ) => void;
  onRenameDayGoalGroup: (dateIso: string, oldGroup: string, newGroup: string) => void;
  goalGroupColors: Record<string, string>;
  onSetDayGoalGroupColor: (groupName: string, colorId: string) => void;
}

const WEEKDAY_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function formatRecurrenceBadge(rec: GoalRecurrence | undefined): string | null {
  if (!rec || rec.kind !== 'custom-days') return null;
  const names = [...rec.days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_LABELS[d] ?? '')
    .filter(Boolean);
  return names.length > 0 ? names.join(', ') : null;
}

function getCalendarDayDiff(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

function getMondayOfWeekIso(dateIso: string): string {
  const dow = getDayOfWeek(dateIso);
  const daysSinceMonday = dow === 0 ? 6 : dow - 1;
  return addDaysIso(dateIso, -daysSinceMonday);
}

interface IndexedGoal {
  goal: DayGoalItem;
  flatIdx: number;
}

type GoalSection =
  | { kind: 'group'; key: string; groupName: string; items: IndexedGoal[] }
  | { kind: 'ungrouped'; key: string; items: IndexedGoal[] };

type GoalDropTarget =
  | {
      kind: 'before-section';
      sectionIdx: number;
      sectionKey: string;
    }
  | {
      kind: 'after-section';
      sectionIdx: number;
      sectionKey: string;
    }
  | {
      kind: 'into-folder';
      sectionIdx: number;
      sectionKey: string;
      groupName: string;
      position: 'start' | 'end';
    }
  | {
      kind: 'in-folder-before';
      sectionIdx: number;
      sectionKey: string;
      groupName: string;
      goalId: string;
    }
  | {
      kind: 'in-folder-after';
      sectionIdx: number;
      sectionKey: string;
      groupName: string;
      goalId: string;
    };

type SectionDropTarget =
  | { kind: 'before-section'; sectionIdx: number }
  | { kind: 'after-section'; sectionIdx: number };

interface ActiveDragState {
  kind: 'goal' | 'section';
  pointerId: number;
  goalId?: string;
  sourceGroup?: string;
  sectionKey?: string;
  sourceSectionIdx?: number;
  label: string;
  accentColor?: string;
  clientX: number;
  clientY: number;
  width: number;
  goalDrop: GoalDropTarget | null;
  sectionDrop: SectionDropTarget | null;
}

interface DarkGroupTheme {
  id: string;
  label: string;
  bg: string;
  border: string;
  accent: string;
  title: string;
}

const DARK_GROUP_THEMES: DarkGroupTheme[] = [
  {
    id: 'amber',
    label: 'Amber',
    bg: 'rgba(245, 158, 11, 0.08)',
    border: 'rgba(245, 158, 11, 0.25)',
    accent: '#f59e0b',
    title: '#fbbf24',
  },
  {
    id: 'blue',
    label: 'Blue',
    bg: 'rgba(56, 189, 248, 0.09)',
    border: 'rgba(56, 189, 248, 0.28)',
    accent: '#38bdf8',
    title: '#7dd3fc',
  },
  {
    id: 'emerald',
    label: 'Green',
    bg: 'rgba(52, 211, 153, 0.08)',
    border: 'rgba(52, 211, 153, 0.25)',
    accent: '#10b981',
    title: '#6ee7b7',
  },
  {
    id: 'violet',
    label: 'Purple',
    bg: 'rgba(167, 139, 250, 0.09)',
    border: 'rgba(167, 139, 250, 0.26)',
    accent: '#a78bfa',
    title: '#c4b5fd',
  },
  {
    id: 'rose',
    label: 'Pink',
    bg: 'rgba(251, 113, 133, 0.08)',
    border: 'rgba(251, 113, 133, 0.25)',
    accent: '#fb7185',
    title: '#fda4af',
  },
  {
    id: 'teal',
    label: 'Teal',
    bg: 'rgba(45, 212, 191, 0.08)',
    border: 'rgba(45, 212, 191, 0.25)',
    accent: '#2dd4bf',
    title: '#5eead4',
  },
  {
    id: 'orange',
    label: 'Orange',
    bg: 'rgba(251, 146, 60, 0.08)',
    border: 'rgba(251, 146, 60, 0.25)',
    accent: '#fb923c',
    title: '#fdba74',
  },
];

function getDarkGroupTheme(
  groupName: string,
  customColors?: Record<string, string>,
): DarkGroupTheme {
  const key = groupName.trim().toLowerCase();
  const explicitId = customColors?.[key];
  if (explicitId) {
    const matched = DARK_GROUP_THEMES.find((t) => t.id === explicitId);
    if (matched) return matched;
  }
  if (key === 'wind down') {
    return DARK_GROUP_THEMES.find((t) => t.id === 'blue')!;
  }
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return DARK_GROUP_THEMES[hash % DARK_GROUP_THEMES.length];
}

function formatRoutineScheduleLabel(schedule: RoutineSchedule): string {
  if (schedule.kind === 'daily') return 'Every day';
  const names = [...schedule.days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_LABELS[d] ?? '')
    .filter(Boolean);
  return names.length > 0 ? names.join(', ') : 'Certain days';
}

interface RoutineDraftStep {
  key: string;
  id?: string;
  text: string;
  notifyAt: string;
}

interface RoutineDraft {
  id?: string;
  name: string;
  scheduleKind: 'daily' | 'custom-days';
  days: number[];
  steps: RoutineDraftStep[];
  linkExistingDateIso?: string;
}

export const MorningNotesPage: React.FC<MorningNotesPageProps> = ({
  initialDay,
  initialDate,
  morningNotes,
  dayGoals,
  routines,
  onChangeNote,
  onAddDayGoals,
  onToggleDayGoal,
  onUpdateDayGoalText,
  onDeleteDayGoal,
  onUpsertRoutine,
  onToggleRoutineEnabled,
  onDeleteRoutine,
  onEnsureRoutinesForDate,
  onArchiveMissedDayGoal,
  onCarryForwardDayGoal,
  onSetDayGoalRecurrence,
  onSetDayGoalNotification,
  onReorderDayGoalsByIds,
  onSetDayGoalGroup,
  onMoveDayGoal,
  onRenameDayGoalGroup,
  goalGroupColors,
  onSetDayGoalGroupColor,
}) => {
  const todayIso = getLocalDateIso();
  const nextSundayIso = useMemo(() => getNextSundayIso(todayIso), [todayIso]);

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) return initialDate;
    if (initialDay === 'tomorrow') return addDaysIso(todayIso, 1);
    if (initialDay === 'yesterday') return addDaysIso(todayIso, -1);
    if (initialDay === 'today') return todayIso;
    return new Date().getHours() >= 18 ? addDaysIso(todayIso, 1) : todayIso;
  });

  const [composerMode, setComposerMode] = useState<ComposerMode>('none');
  const [missedModalOpen, setMissedModalOpen] = useState(false);
  const [routinesModalOpen, setRoutinesModalOpen] = useState(false);
  const [routineDraft, setRoutineDraft] = useState<RoutineDraft | null>(null);
  const [newGoalInput, setNewGoalInput] = useState('');
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editingGoalText, setEditingGoalText] = useState('');
  const [openRepeatGoalId, setOpenRepeatGoalId] = useState<string | null>(null);
  const [openGroupGoalId, setOpenGroupGoalId] = useState<string | null>(null);
  const [openNotifyGoalId, setOpenNotifyGoalId] = useState<string | null>(null);
  const [openMenuGoalId, setOpenMenuGoalId] = useState<string | null>(null);
  const [notifyTimeDraft, setNotifyTimeDraft] = useState('09:00');
  const [pushStatus, setPushStatus] = useState<PushStatusInfo | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [groupDraftInput, setGroupDraftInput] = useState('');
  const [renamingGroupName, setRenamingGroupName] = useState<string | null>(null);
  const [renamingGroupDraft, setRenamingGroupDraft] = useState('');
  const [customRepeatDays, setCustomRepeatDays] = useState<number[]>([]);
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const goalListRef = useRef<HTMLDivElement | null>(null);
  const activeDragRef = useRef<ActiveDragState | null>(null);
  const sectionsRef = useRef<GoalSection[]>([]);

  const toggleGroupCollapse = (groupKey: string) => {
    const compound = `${selectedDate}::${groupKey}`;
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(compound)) {
        next.delete(compound);
      } else {
        next.add(compound);
      }
      return next;
    });
  };

  useEffect(() => {
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      setSelectedDate(initialDate);
    } else if (initialDay === 'tomorrow') {
      setSelectedDate(addDaysIso(todayIso, 1));
    } else if (initialDay === 'yesterday') {
      setSelectedDate(addDaysIso(todayIso, -1));
    } else if (initialDay === 'today') {
      setSelectedDate(todayIso);
    }
  }, [initialDate, initialDay, todayIso]);

  useEffect(() => {
    onEnsureRoutinesForDate(selectedDate);
  }, [selectedDate, onEnsureRoutinesForDate]);

  const activeRoutineCount = useMemo(
    () => routines.filter((r) => r.enabled).length,
    [routines],
  );

  const openNewRoutineDraft = (prefill?: {
    name?: string;
    items?: DayGoalItem[];
    linkDate?: string;
  }) => {
    const prefillSteps: RoutineDraftStep[] =
      prefill?.items && prefill.items.length > 0
        ? prefill.items.map((g, idx) => ({
            key: `step_${Date.now()}_${idx}`,
            text: g.text,
            notifyAt: g.notifyAt || '',
          }))
        : [{ key: `step_${Date.now()}_0`, text: '', notifyAt: '' }];
    setRoutineDraft({
      name: prefill?.name || '',
      scheduleKind: 'daily',
      days: [1, 2, 3, 4, 5],
      steps: prefillSteps,
      linkExistingDateIso: prefill?.linkDate,
    });
    setRoutinesModalOpen(true);
  };

  const openEditRoutineDraft = (routine: RoutineTemplate) => {
    setRoutineDraft({
      id: routine.id,
      name: routine.name,
      scheduleKind: routine.schedule.kind,
      days:
        routine.schedule.kind === 'custom-days'
          ? [...routine.schedule.days]
          : [1, 2, 3, 4, 5],
      steps: routine.steps.map((s, idx) => ({
        key: `${s.id}_${idx}`,
        id: s.id,
        text: s.text,
        notifyAt: s.notifyAt || '',
      })),
    });
    setRoutinesModalOpen(true);
  };

  const handleOpenFolderAsRoutine = (groupName: string, items: IndexedGoal[]) => {
    const existing = routines.find(
      (r) => r.name.trim().toLowerCase() === groupName.trim().toLowerCase(),
    );
    if (existing) {
      openEditRoutineDraft(existing);
      return;
    }
    openNewRoutineDraft({
      name: groupName,
      items: items.map((i) => i.goal),
      linkDate: selectedDate,
    });
  };

  const handleToggleRoutineDraftDay = (dayIdx: number) => {
    setRoutineDraft((prev) => {
      if (!prev) return prev;
      const nextDays = prev.days.includes(dayIdx)
        ? prev.days.filter((d) => d !== dayIdx)
        : [...prev.days, dayIdx].sort((a, b) => a - b);
      return { ...prev, days: nextDays };
    });
  };

  const handleSaveRoutineDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!routineDraft) return;
    const cleanName = routineDraft.name.trim();
    const cleanedSteps = routineDraft.steps
      .map((s) => ({
        id: s.id,
        text: s.text.trim(),
        notifyAt: /^\d{2}:\d{2}$/.test(s.notifyAt.trim())
          ? s.notifyAt.trim()
          : undefined,
      }))
      .filter((s) => s.text.length > 0);
    if (!cleanName || cleanedSteps.length === 0) return;
    if (routineDraft.scheduleKind === 'custom-days' && routineDraft.days.length === 0) {
      return;
    }

    onUpsertRoutine({
      id: routineDraft.id,
      name: cleanName,
      schedule:
        routineDraft.scheduleKind === 'daily'
          ? { kind: 'daily' }
          : { kind: 'custom-days', days: routineDraft.days },
      steps: cleanedSteps,
      linkExistingDateIso: routineDraft.linkExistingDateIso,
    });
    setRoutineDraft(null);
  };

  const weekDates = useMemo(() => {
    const mondayIso = getMondayOfWeekIso(selectedDate);
    return getDateRangeInclusive(mondayIso, addDaysIso(mondayIso, 6));
  }, [selectedDate]);

  const goalsForDay = dayGoals[selectedDate] || [];
  const doneCount = goalsForDay.filter((g) => g.done).length;
  const noteText = morningNotes[selectedDate] ?? '';
  const hasDraftText = noteText.trim().length > 0;
  const cleanDate = formatCleanDate(selectedDate);
  const canGoForward = selectedDate < nextSundayIso;
  const dayDiff = getCalendarDayDiff(todayIso, selectedDate);
  const relativeDateLabel =
    dayDiff === 0
      ? 'Today'
      : dayDiff === 1
      ? 'Tomorrow'
      : dayDiff === -1
      ? 'Yesterday'
      : dayDiff < -1
      ? `${Math.abs(dayDiff)} days ago`
      : 'Through Next Sunday';

  const repeatUntilSunday = useMemo(
    () =>
      selectedDate > nextSundayIso ? getNextSundayIso(selectedDate) : nextSundayIso,
    [selectedDate, nextSundayIso],
  );

  const missedGoalGroups = useMemo(() => {
    const groups: Array<{
      dateIso: string;
      label: string;
      weekday: string;
      items: DayGoalItem[];
    }> = [];
    const earlierDates = Object.keys(dayGoals)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < selectedDate)
      .sort()
      .reverse();

    for (const d of earlierDates) {
      const missed = (dayGoals[d] || []).filter(
        (g) => !g.done && !g.archivedFromMissed,
      );
      if (missed.length === 0) continue;
      const diffFromToday = getCalendarDayDiff(todayIso, d);
      const fullHeader = formatCleanDate(d);
      const weekday = WEEKDAY_FULL[getDayOfWeek(d)] ?? '';
      const label =
        diffFromToday === 0
          ? `Today · ${fullHeader}`
          : diffFromToday === -1
          ? `Yesterday · ${fullHeader}`
          : fullHeader;
      groups.push({ dateIso: d, label, weekday, items: missed });
    }
    return groups;
  }, [dayGoals, selectedDate, todayIso]);

  const totalMissedCount = useMemo(
    () => missedGoalGroups.reduce((sum, grp) => sum + grp.items.length, 0),
    [missedGoalGroups],
  );

  const targetDayShortLabel =
    dayDiff === 0
      ? 'Today'
      : dayDiff === 1
      ? 'Tomorrow'
      : dayDiff === -1
      ? 'Yesterday'
      : formatShortDateHeader(selectedDate);

  const existingGroups = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const addFromList = (items: DayGoalItem[]) => {
      for (const g of items) {
        const grp = g.group?.trim();
        if (grp && !seen.has(grp.toLowerCase())) {
          seen.add(grp.toLowerCase());
          list.push(grp);
        }
      }
    };
    addFromList(goalsForDay);
    const cutoffDateIso = addDaysIso(todayIso, -30);
    const otherDates = Object.keys(dayGoals).sort().reverse();
    for (const d of otherDates) {
      if (d !== selectedDate && d >= cutoffDateIso) {
        addFromList(dayGoals[d] || []);
      }
    }
    return list;
  }, [goalsForDay, dayGoals, selectedDate, todayIso]);

  const sections = useMemo<GoalSection[]>(() => {
    const out: GoalSection[] = [];
    const groupByKey = new Map<
      string,
      Extract<GoalSection, { kind: 'group' }>
    >();

    goalsForDay.forEach((goal, flatIdx) => {
      const grp = goal.group?.trim();
      if (grp) {
        const lower = grp.toLowerCase();
        let existing = groupByKey.get(lower);
        if (!existing) {
          existing = {
            kind: 'group',
            key: `grp:${lower}`,
            groupName: grp,
            items: [],
          };
          groupByKey.set(lower, existing);
          out.push(existing);
        }
        existing.items.push({ goal, flatIdx });
      } else {
        out.push({
          kind: 'ungrouped',
          key: `item:${goal.id}`,
          items: [{ goal, flatIdx }],
        });
      }
    });

    return out;
  }, [goalsForDay]);

  sectionsRef.current = sections;

  const handleSelectDate = (nextIso: string) => {
    setSelectedDate(nextIso);
    setComposerMode('none');
    setOpenRepeatGoalId(null);
    setOpenGroupGoalId(null);
    setOpenNotifyGoalId(null);
    setOpenMenuGoalId(null);
    setRenamingGroupName(null);
    setEditingGoalId(null);
    setPolishError(null);
  };

  const handleAddManualGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGoalInput.trim();
    if (!trimmed) return;
    onAddDayGoals(selectedDate, [trimmed]);
    setNewGoalInput('');
    setComposerMode('none');
  };

  const handleOpenRepeatPicker = (goal: DayGoalItem) => {
    setOpenGroupGoalId(null);
    setOpenNotifyGoalId(null);
    if (openRepeatGoalId === goal.id) {
      setOpenRepeatGoalId(null);
      return;
    }
    setOpenRepeatGoalId(goal.id);
    if (goal.recurrence?.kind === 'custom-days' && goal.recurrence.days.length > 0) {
      setCustomRepeatDays([...goal.recurrence.days]);
    } else {
      setCustomRepeatDays([getDayOfWeek(selectedDate)]);
    }
  };

  const handleOpenGroupPicker = (goal: DayGoalItem) => {
    setOpenRepeatGoalId(null);
    setOpenNotifyGoalId(null);
    if (openGroupGoalId === goal.id) {
      setOpenGroupGoalId(null);
      return;
    }
    setOpenGroupGoalId(goal.id);
    setGroupDraftInput('');
  };

  const handleOpenNotifyPicker = (goal: DayGoalItem) => {
    setOpenRepeatGoalId(null);
    setOpenGroupGoalId(null);
    setPushMessage(null);
    if (openNotifyGoalId === goal.id) {
      setOpenNotifyGoalId(null);
      return;
    }
    setOpenNotifyGoalId(goal.id);
    setNotifyTimeDraft(goal.notifyAt || inferDefaultNotifyTimeFromText(goal.text));
    void getPushStatus().then(setPushStatus).catch(() => {});
  };

  const handleEnablePushAlerts = async () => {
    setPushBusy(true);
    setPushMessage(null);
    try {
      const res = await enableMorningPush();
      setPushMessage(res.message);
      const nextStatus = await getPushStatus();
      setPushStatus(nextStatus);
    } finally {
      setPushBusy(false);
    }
  };

  const handleToggleCustomDay = (dayIndex: number) => {
    setCustomRepeatDays((prev) =>
      prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex].sort((a, b) => a - b),
    );
  };

  const startInlineEdit = (goal: DayGoalItem) => {
    setEditingGoalId(goal.id);
    setEditingGoalText(goal.text);
  };

  const commitInlineEdit = (goalId: string) => {
    const trimmed = editingGoalText.trim();
    if (trimmed) {
      onUpdateDayGoalText(selectedDate, goalId, trimmed);
    }
    setEditingGoalId(null);
  };

  const computeGoalDropTarget = (clientY: number): GoalDropTarget | null => {
    const listEl = goalListRef.current;
    if (!listEl) return null;

    const sectionNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>(':scope > [data-section-index]'),
    );
    if (sectionNodes.length === 0) return null;

    const firstNode = sectionNodes[0];
    const firstRect = firstNode.getBoundingClientRect();
    if (clientY < firstRect.top) {
      return {
        kind: 'before-section',
        sectionIdx: Number(firstNode.dataset.sectionIndex) || 0,
        sectionKey: firstNode.dataset.sectionKey || '',
      };
    }

    const lastNode = sectionNodes[sectionNodes.length - 1];
    const lastRect = lastNode.getBoundingClientRect();
    if (clientY > lastRect.bottom) {
      return {
        kind: 'after-section',
        sectionIdx: Number(lastNode.dataset.sectionIndex) || sectionNodes.length - 1,
        sectionKey: lastNode.dataset.sectionKey || '',
      };
    }

    for (const node of sectionNodes) {
      const sectionIdx = Number(node.dataset.sectionIndex);
      const sectionKey = node.dataset.sectionKey || '';
      const sectionKind = node.dataset.sectionKind;
      const groupName = node.dataset.groupName || '';
      const rect = node.getBoundingClientRect();

      if (clientY < rect.top) {
        return { kind: 'before-section', sectionIdx, sectionKey };
      }

      if (clientY >= rect.top && clientY <= rect.bottom) {
        if (sectionKind !== 'group') {
          const midY = rect.top + rect.height / 2;
          return clientY < midY
            ? { kind: 'before-section', sectionIdx, sectionKey }
            : { kind: 'after-section', sectionIdx, sectionKey };
        }

        const childGoalNodes = Array.from(
          node.querySelectorAll<HTMLElement>('[data-goal-id]'),
        );

        if (childGoalNodes.length === 0) {
          // Collapsed folder: top/bottom edges drop outside, middle drops INTO folder
          const edge = Math.min(12, Math.max(8, rect.height * 0.22));
          if (clientY < rect.top + edge) {
            return { kind: 'before-section', sectionIdx, sectionKey };
          }
          if (clientY > rect.bottom - edge) {
            return { kind: 'after-section', sectionIdx, sectionKey };
          }
          return {
            kind: 'into-folder',
            sectionIdx,
            sectionKey,
            groupName,
            position: 'end',
          };
        }

        // Expanded folder: outer top/bottom edges escape outside folder,
        // header drops into top of folder, children drop before/after specific items
        if (clientY < rect.top + 10) {
          return { kind: 'before-section', sectionIdx, sectionKey };
        }
        if (clientY > rect.bottom - 10) {
          return { kind: 'after-section', sectionIdx, sectionKey };
        }

        const headerEl = node.querySelector<HTMLElement>('[data-folder-header]');
        if (headerEl && clientY <= headerEl.getBoundingClientRect().bottom) {
          return {
            kind: 'into-folder',
            sectionIdx,
            sectionKey,
            groupName,
            position: 'start',
          };
        }

        for (const childNode of childGoalNodes) {
          const childGoalId = childNode.dataset.goalId || '';
          const cRect = childNode.getBoundingClientRect();
          if (clientY < cRect.top + cRect.height / 2) {
            return {
              kind: 'in-folder-before',
              sectionIdx,
              sectionKey,
              groupName,
              goalId: childGoalId,
            };
          }
        }

        const lastChildId =
          childGoalNodes[childGoalNodes.length - 1]?.dataset.goalId || '';
        return {
          kind: 'in-folder-after',
          sectionIdx,
          sectionKey,
          groupName,
          goalId: lastChildId,
        };
      }
    }

    return {
      kind: 'after-section',
      sectionIdx: Number(lastNode.dataset.sectionIndex) || sectionNodes.length - 1,
      sectionKey: lastNode.dataset.sectionKey || '',
    };
  };

  const computeSectionDropTarget = (clientY: number): SectionDropTarget | null => {
    const listEl = goalListRef.current;
    if (!listEl) return null;

    const sectionNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>(':scope > [data-section-index]'),
    );
    if (sectionNodes.length < 2) return null;

    for (const node of sectionNodes) {
      const sectionIdx = Number(node.dataset.sectionIndex);
      if (Number.isNaN(sectionIdx)) continue;
      const rect = node.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        return { kind: 'before-section', sectionIdx };
      }
    }

    const lastIdx = Number(sectionNodes[sectionNodes.length - 1].dataset.sectionIndex);
    return { kind: 'after-section', sectionIdx: lastIdx };
  };

  const commitGoalDrop = (drag: ActiveDragState) => {
    const drop = drag.goalDrop;
    const goalId = drag.goalId;
    if (!drop || !goalId) return;

    if (
      (drop.kind === 'in-folder-before' || drop.kind === 'in-folder-after') &&
      drop.goalId === goalId
    ) {
      return;
    }
    if (
      (drop.kind === 'before-section' || drop.kind === 'after-section') &&
      drop.sectionKey === `item:${goalId}`
    ) {
      return;
    }

    type WorkingSection = {
      kind: 'group' | 'ungrouped';
      key: string;
      groupName?: string;
      ids: string[];
    };

    const working: WorkingSection[] = sectionsRef.current.map((s) => ({
      kind: s.kind,
      key: s.key,
      groupName: s.kind === 'group' ? s.groupName : undefined,
      ids: s.items.map((i) => i.goal.id),
    }));

    const cleaned: WorkingSection[] = [];
    let anchorFallbackIdx = 0;
    for (const sec of working) {
      const filteredIds = sec.ids.filter((id) => id !== goalId);
      if (sec.key === drop.sectionKey) {
        anchorFallbackIdx = cleaned.length;
      }
      if (filteredIds.length > 0) {
        cleaned.push({ ...sec, ids: filteredIds });
      }
    }

    let nextGroup: string | undefined;

    if (drop.kind === 'into-folder') {
      nextGroup = drop.groupName;
      const targetSec = cleaned.find(
        (s) =>
          s.kind === 'group' &&
          s.groupName?.toLowerCase() === drop.groupName.toLowerCase(),
      );
      if (targetSec) {
        if (drop.position === 'start') {
          targetSec.ids.unshift(goalId);
        } else {
          targetSec.ids.push(goalId);
        }
      } else {
        cleaned.splice(anchorFallbackIdx, 0, {
          kind: 'group',
          key: drop.sectionKey,
          groupName: drop.groupName,
          ids: [goalId],
        });
      }
    } else if (drop.kind === 'in-folder-before' || drop.kind === 'in-folder-after') {
      nextGroup = drop.groupName;
      const targetSec = cleaned.find(
        (s) =>
          s.kind === 'group' &&
          s.groupName?.toLowerCase() === drop.groupName.toLowerCase(),
      );
      if (targetSec) {
        const anchorIdx = targetSec.ids.indexOf(drop.goalId);
        if (anchorIdx === -1) {
          targetSec.ids.push(goalId);
        } else {
          targetSec.ids.splice(
            drop.kind === 'in-folder-before' ? anchorIdx : anchorIdx + 1,
            0,
            goalId,
          );
        }
      } else {
        cleaned.splice(anchorFallbackIdx, 0, {
          kind: 'group',
          key: drop.sectionKey,
          groupName: drop.groupName,
          ids: [goalId],
        });
      }
    } else {
      nextGroup = undefined;
      const anchorIdx = cleaned.findIndex((s) => s.key === drop.sectionKey);
      const insertAt =
        anchorIdx === -1
          ? anchorFallbackIdx
          : drop.kind === 'before-section'
          ? anchorIdx
          : anchorIdx + 1;
      cleaned.splice(insertAt, 0, {
        kind: 'ungrouped',
        key: `item:${goalId}`,
        ids: [goalId],
      });
    }

    const orderedIds = cleaned.flatMap((s) => s.ids);
    onMoveDayGoal(selectedDate, goalId, orderedIds, nextGroup);
  };

  const commitSectionDrop = (drag: ActiveDragState) => {
    const drop = drag.sectionDrop;
    const fromIdx = drag.sourceSectionIdx;
    if (!drop || fromIdx === undefined) return;

    const current = sectionsRef.current;
    if (fromIdx < 0 || fromIdx >= current.length) return;

    const rawInsert =
      drop.kind === 'before-section' ? drop.sectionIdx : drop.sectionIdx + 1;
    if (rawInsert === fromIdx || rawInsert === fromIdx + 1) return;

    const nextSections = [...current];
    const [moved] = nextSections.splice(fromIdx, 1);
    const adjustedInsert = rawInsert > fromIdx ? rawInsert - 1 : rawInsert;
    nextSections.splice(adjustedInsert, 0, moved);
    const orderedIds = nextSections.flatMap((s) => s.items.map((i) => i.goal.id));
    onReorderDayGoalsByIds(selectedDate, orderedIds);
  };

  useEffect(() => {
    if (!activeDrag) return;

    let rafId: number | null = null;
    const scrollStep = () => {
      const cur = activeDragRef.current;
      if (!cur) return;
      const edgeZone = 72;
      const vh = window.innerHeight;
      let dy = 0;
      if (cur.clientY < edgeZone) {
        dy = -Math.ceil(((edgeZone - cur.clientY) / edgeZone) * 10);
      } else if (cur.clientY > vh - edgeZone) {
        dy = Math.ceil(((cur.clientY - (vh - edgeZone)) / edgeZone) * 10);
      }
      if (dy !== 0) {
        window.scrollBy(0, dy);
        const updated: ActiveDragState =
          cur.kind === 'goal'
            ? { ...cur, goalDrop: computeGoalDropTarget(cur.clientY) }
            : { ...cur, sectionDrop: computeSectionDropTarget(cur.clientY) };
        activeDragRef.current = updated;
        setActiveDrag(updated);
      }
      rafId = window.requestAnimationFrame(scrollStep);
    };
    rafId = window.requestAnimationFrame(scrollStep);

    const handleWindowMove = (e: PointerEvent) => {
      const cur = activeDragRef.current;
      if (!cur || e.pointerId !== cur.pointerId) return;
      e.preventDefault();
      const updated: ActiveDragState =
        cur.kind === 'goal'
          ? {
              ...cur,
              clientX: e.clientX,
              clientY: e.clientY,
              goalDrop: computeGoalDropTarget(e.clientY),
            }
          : {
              ...cur,
              clientX: e.clientX,
              clientY: e.clientY,
              sectionDrop: computeSectionDropTarget(e.clientY),
            };
      activeDragRef.current = updated;
      setActiveDrag(updated);
    };

    const handleWindowEnd = (e: PointerEvent) => {
      const cur = activeDragRef.current;
      if (!cur || e.pointerId !== cur.pointerId) return;
      activeDragRef.current = null;
      setActiveDrag(null);
      if (e.type === 'pointerup') {
        if (cur.kind === 'goal') {
          commitGoalDrop(cur);
        } else {
          commitSectionDrop(cur);
        }
      }
    };

    window.addEventListener('pointermove', handleWindowMove, { passive: false });
    window.addEventListener('pointerup', handleWindowEnd);
    window.addEventListener('pointercancel', handleWindowEnd);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowEnd);
      window.removeEventListener('pointercancel', handleWindowEnd);
    };
  }, [Boolean(activeDrag)]);

  const handleGoalDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    goal: DayGoalItem,
  ) => {
    if (goalsForDay.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    const cardEl = e.currentTarget.closest<HTMLElement>('.tt-goal-item');
    const width = cardEl ? cardEl.getBoundingClientRect().width : 300;
    const nextDrag: ActiveDragState = {
      kind: 'goal',
      pointerId: e.pointerId,
      goalId: goal.id,
      sourceGroup: goal.group?.trim() || undefined,
      label: goal.text,
      clientX: e.clientX,
      clientY: e.clientY,
      width,
      goalDrop: computeGoalDropTarget(e.clientY),
      sectionDrop: null,
    };
    activeDragRef.current = nextDrag;
    setActiveDrag(nextDrag);
  };

  const handleSectionDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    sectionKey: string,
    groupName: string,
    sectionIdx: number,
    accentColor: string,
  ) => {
    if (sections.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    const groupEl = e.currentTarget.closest<HTMLElement>('.tt-goal-group');
    const width = groupEl ? groupEl.getBoundingClientRect().width : 300;
    const nextDrag: ActiveDragState = {
      kind: 'section',
      pointerId: e.pointerId,
      sectionKey,
      sourceSectionIdx: sectionIdx,
      label: groupName,
      accentColor,
      clientX: e.clientX,
      clientY: e.clientY,
      width,
      goalDrop: null,
      sectionDrop: computeSectionDropTarget(e.clientY),
    };
    activeDragRef.current = nextDrag;
    setActiveDrag(nextDrag);
  };

  const handlePolishNotes = async () => {
    const raw = noteText.trim();
    if (!raw || polishing) return;
    setPolishing(true);
    setPolishError(null);
    try {
      const resp = await fetch('/api/polish-goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: raw }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        items?: Array<{ text: string; group?: string }>;
        bullets?: string[];
        error?: string;
      };
      const items =
        Array.isArray(data.items) && data.items.length > 0
          ? data.items
          : Array.isArray(data.bullets)
          ? data.bullets
          : [];
      if (!resp.ok || !data.ok || items.length === 0) {
        setPolishError(data.error || 'Could not polish notes right now.');
        return;
      }
      onAddDayGoals(selectedDate, items);
      onChangeNote(selectedDate, '');
      setComposerMode('none');
    } catch {
      setPolishError('Network error while polishing notes.');
    } finally {
      setPolishing(false);
    }
  };

  const renderGoalCard = (goal: DayGoalItem, idx: number, inGroupName?: string) => {
    const badge = formatRecurrenceBadge(goal.recurrence);
    const isRepeatActive =
      Boolean(goal.recurrence && goal.recurrence.kind !== 'none') ||
      openRepeatGoalId === goal.id;
    const isRepeatOpen = openRepeatGoalId === goal.id;
    const isGroupOpen = openGroupGoalId === goal.id;
    const isNotifyOpen = openNotifyGoalId === goal.id;
    const isNotifyActive = Boolean(goal.notifyAt) || isNotifyOpen;
    const isEditing = editingGoalId === goal.id;
    const isMenuOpen =
      openMenuGoalId === goal.id || isGroupOpen || isRepeatOpen || isNotifyOpen;
    const isDragging =
      activeDrag?.kind === 'goal' && activeDrag.goalId === goal.id;
    const goalDrop = activeDrag?.kind === 'goal' ? activeDrag.goalDrop : null;
    const showLineBefore =
      Boolean(inGroupName) &&
      goalDrop?.kind === 'in-folder-before' &&
      goalDrop.goalId === goal.id &&
      activeDrag?.goalId !== goal.id;
    const showLineAfter =
      Boolean(inGroupName) &&
      goalDrop?.kind === 'in-folder-after' &&
      goalDrop.goalId === goal.id &&
      activeDrag?.goalId !== goal.id;

    return (
      <div
        key={goal.id}
        data-goal-id={goal.id}
        data-goal-index={idx}
        className={`tt-goal-item ${goal.done ? 'is-done' : ''} ${
          isDragging ? 'is-drag-source' : ''
        }`}
      >
        {showLineBefore && <div className="tt-drop-line is-top" aria-hidden="true" />}
        {showLineAfter && <div className="tt-drop-line is-bottom" aria-hidden="true" />}
        <div className="tt-goal-row">
          {goalsForDay.length > 1 && (
            <button
              type="button"
              className="tt-goal-drag-handle"
              aria-label="Drag to reorder or move goal"
              onPointerDown={(e) => handleGoalDragStart(e, goal)}
            >
              <GripVertical size={16} />
            </button>
          )}
          <button
            type="button"
            className={`tt-goal-check ${goal.done ? 'is-checked' : ''}`}
            onClick={() => onToggleDayGoal(selectedDate, goal.id)}
            aria-label={goal.done ? 'Mark not done' : 'Mark done'}
          >
            {goal.done && <Check size={13} strokeWidth={3} />}
          </button>

          <div className="tt-goal-content">
            {isEditing ? (
              <input
                type="text"
                className="tt-goal-edit-input"
                value={editingGoalText}
                autoFocus
                onChange={(e) => setEditingGoalText(e.target.value)}
                onBlur={() => commitInlineEdit(goal.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitInlineEdit(goal.id);
                  } else if (e.key === 'Escape') {
                    setEditingGoalId(null);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="tt-goal-text-btn"
                onClick={() => startInlineEdit(goal)}
              >
                <span className="tt-goal-text">{goal.text}</span>
              </button>
            )}
            {(badge || goal.notifyAt) && (
              <div className="tt-goal-badges">
                {badge && (
                  <span className="tt-goal-repeat-badge">
                    <Repeat size={11} />
                    <span>{badge}</span>
                  </span>
                )}
                {goal.notifyAt && (
                  <span className="tt-goal-notify-badge">
                    <Bell size={10} />
                    <span>{formatHhMmTo12Hour(goal.notifyAt)}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="tt-goal-actions">
            <button
              type="button"
              className={`tt-goal-icon-btn ${isMenuOpen ? 'is-active' : ''}`}
              onClick={() => {
                if (isMenuOpen) {
                  setOpenMenuGoalId(null);
                  setOpenGroupGoalId(null);
                  setOpenRepeatGoalId(null);
                  setOpenNotifyGoalId(null);
                } else {
                  setOpenMenuGoalId(goal.id);
                }
              }}
              aria-label="Goal options"
              aria-expanded={isMenuOpen}
            >
              <MoreHorizontal size={18} />
            </button>
          </div>
        </div>

        {isMenuOpen && (
          <div className="tt-goal-menu" role="group" aria-label="Goal options">
            <button
              type="button"
              className={`tt-goal-menu-btn ${isGroupOpen ? 'is-active' : ''}`}
              onClick={() => handleOpenGroupPicker(goal)}
            >
              <FolderPlus size={14} />
              <span>Folder</span>
            </button>
            <button
              type="button"
              className={`tt-goal-menu-btn ${isRepeatOpen ? 'is-active' : ''}`}
              onClick={() => handleOpenRepeatPicker(goal)}
            >
              <Repeat size={14} />
              <span>Repeat</span>
            </button>
            <button
              type="button"
              className={`tt-goal-menu-btn ${isNotifyOpen ? 'is-active' : ''}`}
              onClick={() => handleOpenNotifyPicker(goal)}
            >
              <Bell size={14} />
              <span>Remind</span>
            </button>
            <button
              type="button"
              className="tt-goal-menu-btn is-danger"
              onClick={() => {
                setOpenMenuGoalId(null);
                onDeleteDayGoal(selectedDate, goal.id);
              }}
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          </div>
        )}

        {isGroupOpen && (
          <div className="tt-goal-group-panel">
            {existingGroups.length > 0 && (
              <div className="tt-goal-group-chips">
                {existingGroups.map((grp) => {
                  const selected =
                    goal.group?.trim().toLowerCase() === grp.toLowerCase();
                  return (
                    <button
                      key={grp}
                      type="button"
                      className={`tt-goal-group-chip ${
                        selected ? 'is-selected' : ''
                      }`}
                      onClick={() => {
                        onSetDayGoalGroup(selectedDate, goal.id, grp);
                        setOpenGroupGoalId(null);
                      }}
                    >
                      {grp}
                    </button>
                  );
                })}
              </div>
            )}
            <form
              className="tt-goal-group-form"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = groupDraftInput.trim();
                if (!trimmed) return;
                onSetDayGoalGroup(selectedDate, goal.id, trimmed);
                setGroupDraftInput('');
                setOpenGroupGoalId(null);
              }}
            >
              <input
                type="text"
                className="tt-goal-group-input"
                value={groupDraftInput}
                onChange={(e) => setGroupDraftInput(e.target.value)}
                placeholder="New group name..."
                aria-label="New group name"
              />
              <button
                type="submit"
                className="tt-goal-apply-btn"
                disabled={!groupDraftInput.trim()}
              >
                Set
              </button>
              {goal.group && (
                <button
                  type="button"
                  className="tt-goal-off-btn"
                  onClick={() => {
                    onSetDayGoalGroup(selectedDate, goal.id, undefined);
                    setOpenGroupGoalId(null);
                  }}
                >
                  Ungroup
                </button>
              )}
            </form>
          </div>
        )}

        {isRepeatOpen && (
          <div className="tt-goal-repeat-panel">
            <div className="tt-goal-repeat-quick">
              <button
                type="button"
                className={`tt-goal-preset-btn ${
                  goal.recurrence?.kind === 'daily-until-sunday' ? 'is-selected' : ''
                }`}
                onClick={() => {
                  onSetDayGoalRecurrence(selectedDate, goal.id, {
                    kind: 'daily-until-sunday',
                    untilDate: repeatUntilSunday,
                  });
                  setOpenRepeatGoalId(null);
                }}
              >
                Every day -&gt; Sun
              </button>
              {goal.recurrence && goal.recurrence.kind !== 'none' && (
                <button
                  type="button"
                  className="tt-goal-off-btn"
                  onClick={() => {
                    onSetDayGoalRecurrence(selectedDate, goal.id, {
                      kind: 'none',
                    });
                    setOpenRepeatGoalId(null);
                  }}
                >
                  Off
                </button>
              )}
            </div>

            <div className="tt-goal-custom-row">
              <div className="tt-goal-day-pills">
                {WEEKDAY_SHORT.map((lbl, dIdx) => {
                  const picked = customRepeatDays.includes(dIdx);
                  return (
                    <button
                      key={dIdx}
                      type="button"
                      className={`tt-goal-day-pill ${picked ? 'is-picked' : ''}`}
                      onClick={() => handleToggleCustomDay(dIdx)}
                      aria-label={WEEKDAY_LABELS[dIdx]}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="tt-goal-apply-btn"
                disabled={customRepeatDays.length === 0}
                onClick={() => {
                  onSetDayGoalRecurrence(selectedDate, goal.id, {
                    kind: 'custom-days',
                    days: customRepeatDays,
                    untilDate: repeatUntilSunday,
                  });
                  setOpenRepeatGoalId(null);
                }}
              >
                Apply
              </button>
            </div>
          </div>
        )}

        {isNotifyOpen && (
          <div className="tt-goal-notify-panel">
            <form
              className="tt-goal-notify-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^\d{2}:\d{2}$/.test(notifyTimeDraft)) return;
                onSetDayGoalNotification(selectedDate, goal.id, notifyTimeDraft);
                setOpenNotifyGoalId(null);
              }}
            >
              <input
                type="time"
                className="tt-goal-time-input"
                value={notifyTimeDraft}
                onChange={(e) => setNotifyTimeDraft(e.target.value)}
                aria-label="Notification time"
              />
              <button
                type="submit"
                className="tt-goal-apply-btn"
                disabled={!/^\d{2}:\d{2}$/.test(notifyTimeDraft)}
              >
                Set
              </button>
              {goal.notifyAt && (
                <button
                  type="button"
                  className="tt-goal-off-btn"
                  onClick={() => {
                    onSetDayGoalNotification(selectedDate, goal.id, undefined);
                    setOpenNotifyGoalId(null);
                  }}
                >
                  Off
                </button>
              )}
            </form>

            {pushStatus?.state === 'ready' && (
              <button
                type="button"
                className="tt-goal-push-enable-btn"
                disabled={pushBusy}
                onClick={() => void handleEnablePushAlerts()}
              >
                <Bell size={13} />
                <span>{pushBusy ? 'Enabling alerts...' : 'Enable push alerts on this device'}</span>
              </button>
            )}

            {pushStatus?.state === 'ios-needs-homescreen' && (
              <p className="tt-goal-push-hint">
                Tap Share &rarr; Add to Home Screen on iPhone to receive background alerts.
              </p>
            )}

            {pushStatus?.state === 'denied' && (
              <p className="tt-goal-push-hint">
                Notifications are blocked in browser settings for this site.
              </p>
            )}

            {pushMessage && <p className="tt-goal-push-hint">{pushMessage}</p>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="tt-page tt-morning-page">
      <div className="tt-goals-nav">
        <button
          type="button"
          className="tt-goals-arrow"
          onClick={() => handleSelectDate(addDaysIso(selectedDate, -1))}
          aria-label="Previous day"
        >
          <ChevronLeft size={18} />
        </button>

        <div className="tt-goals-date-btn">
          <h1 className="tt-morning-date">{cleanDate}</h1>
          <span className={`tt-goals-date-sub ${dayDiff === 0 ? 'is-today' : ''}`}>
            {dayDiff === 0 && <span className="tt-goals-today-dot" aria-hidden="true" />}
            {relativeDateLabel}
          </span>
        </div>

        <button
          type="button"
          className="tt-goals-arrow"
          disabled={!canGoForward}
          onClick={() => canGoForward && handleSelectDate(addDaysIso(selectedDate, 1))}
          aria-label="Next day"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      <div className="tt-goals-week-strip" role="tablist" aria-label="Monday through Sunday">
        {weekDates.map((d) => {
          const { weekday, dayNum } = formatChipDay(d);
          const active = d === selectedDate;
          const hasContent =
            (dayGoals[d]?.length ?? 0) > 0 || Boolean(morningNotes[d]?.trim());
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={active}
              className={`tt-goals-week-pill ${active ? 'is-active' : ''} ${
                d === todayIso ? 'is-today' : ''
              }`}
              onClick={() => handleSelectDate(d)}
            >
              <span className="tt-goals-week-wd">{weekday}</span>
              <span className="tt-goals-week-num">{dayNum}</span>
              {hasContent && <span className="tt-goals-week-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <section className="tt-goals-card" aria-label="Goals checklist">
        <div className="tt-goals-main">
          <div className="tt-goals-card-head">
            <span className="tt-goals-card-title">Goals</span>
            {goalsForDay.length > 0 && (
              <span className="tt-goals-counter">
                {doneCount} of {goalsForDay.length}
              </span>
            )}
          </div>
          {goalsForDay.length > 0 && (
            <div className="tt-goals-progress" aria-hidden="true">
              <span
                className="tt-goals-progress-fill"
                style={{ width: `${Math.round((doneCount / goalsForDay.length) * 100)}%` }}
              />
            </div>
          )}

          {goalsForDay.length === 0 ? (
            <div className="tt-goals-empty">
              No goals yet — tap <strong>Draft Notes</strong> to jot &amp; polish, or{' '}
              <strong>Add Goal</strong> directly.
            </div>
          ) : (
            <div
              className={`tt-goals-list ${activeDrag ? 'is-dragging-active' : ''}`}
              ref={goalListRef}
            >
              {sections.map((section, sectionIdx) => {
                const goalDrop =
                  activeDrag?.kind === 'goal' ? activeDrag.goalDrop : null;
                const sectionDrop =
                  activeDrag?.kind === 'section' ? activeDrag.sectionDrop : null;

                const showSectionLineBefore =
                  (goalDrop?.kind === 'before-section' &&
                    goalDrop.sectionKey === section.key &&
                    !(
                      section.kind === 'ungrouped' &&
                      section.items[0]?.goal.id === activeDrag?.goalId
                    )) ||
                  (sectionDrop?.kind === 'before-section' &&
                    sectionDrop.sectionIdx === sectionIdx &&
                    activeDrag?.sourceSectionIdx !== sectionIdx);

                const showSectionLineAfter =
                  (goalDrop?.kind === 'after-section' &&
                    goalDrop.sectionKey === section.key &&
                    !(
                      section.kind === 'ungrouped' &&
                      section.items[0]?.goal.id === activeDrag?.goalId
                    )) ||
                  (sectionDrop?.kind === 'after-section' &&
                    sectionDrop.sectionIdx === sectionIdx &&
                    activeDrag?.sourceSectionIdx !== sectionIdx);

                if (section.kind === 'ungrouped') {
                  const entry = section.items[0];
                  return (
                    <div
                      key={section.key}
                      data-section-index={sectionIdx}
                      data-section-key={section.key}
                      data-section-kind="ungrouped"
                      className="tt-section-slot"
                    >
                      {showSectionLineBefore && (
                        <div className="tt-drop-line is-top" aria-hidden="true" />
                      )}
                      {renderGoalCard(entry.goal, entry.flatIdx)}
                      {showSectionLineAfter && (
                        <div className="tt-drop-line is-bottom" aria-hidden="true" />
                      )}
                    </div>
                  );
                }

                const groupDone = section.items.filter((i) => i.goal.done).length;
                const isRenaming = renamingGroupName === section.groupName;

                const theme = getDarkGroupTheme(section.groupName, goalGroupColors);
                const hasActiveGoalWork = section.items.some(
                  ({ goal }) =>
                    goal.id === editingGoalId ||
                    goal.id === openRepeatGoalId ||
                    goal.id === openGroupGoalId,
                );
                const isGroupCollapsed =
                  !hasActiveGoalWork &&
                  !expandedGroups.has(`${selectedDate}::${section.key}`);
                const isSectionDragging =
                  activeDrag?.kind === 'section' &&
                  activeDrag.sectionKey === section.key;
                const isFolderDropTarget =
                  goalDrop?.kind === 'into-folder' &&
                  goalDrop.sectionKey === section.key;
                const isFolderChildDropTarget =
                  (goalDrop?.kind === 'in-folder-before' ||
                    goalDrop?.kind === 'in-folder-after') &&
                  goalDrop.sectionKey === section.key;

                return (
                  <div
                    key={section.key}
                    data-section-index={sectionIdx}
                    data-section-key={section.key}
                    data-section-kind="group"
                    data-group-name={section.groupName}
                    className={`tt-goal-group ${
                      isSectionDragging ? 'is-drag-source' : ''
                    } ${isFolderDropTarget ? 'is-drop-target' : ''} ${
                      isFolderChildDropTarget ? 'is-drop-child-target' : ''
                    }`}
                    style={{
                      backgroundColor: theme.bg,
                      borderColor: isFolderDropTarget ? theme.accent : theme.border,
                      borderLeftColor: theme.accent,
                    }}
                  >
                    {showSectionLineBefore && (
                      <div className="tt-drop-line is-top" aria-hidden="true" />
                    )}
                    {showSectionLineAfter && (
                      <div className="tt-drop-line is-bottom" aria-hidden="true" />
                    )}
                    <div className="tt-goal-group-head" data-folder-header="true">
                      {isRenaming ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
                          <div className="tt-goal-group-rename-row">
                            <input
                              type="text"
                              className="tt-goal-group-rename-input"
                              value={renamingGroupDraft}
                              autoFocus
                              aria-label="Rename group"
                              onChange={(e) => setRenamingGroupDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  onRenameDayGoalGroup(
                                    selectedDate,
                                    section.groupName,
                                    renamingGroupDraft,
                                  );
                                  setRenamingGroupName(null);
                                } else if (e.key === 'Escape') {
                                  setRenamingGroupName(null);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="tt-goal-icon-btn is-active"
                              onClick={() => {
                                onRenameDayGoalGroup(
                                  selectedDate,
                                  section.groupName,
                                  renamingGroupDraft,
                                );
                                setRenamingGroupName(null);
                              }}
                              aria-label="Save group name"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              className="tt-goal-icon-btn"
                              onClick={() => setRenamingGroupName(null)}
                              aria-label="Cancel rename"
                            >
                              <X size={14} />
                            </button>
                          </div>
                          <div className="tt-group-color-swatches" role="group" aria-label="Folder color">
                            {DARK_GROUP_THEMES.map((swatch) => (
                              <button
                                key={swatch.id}
                                type="button"
                                className={`tt-group-color-swatch ${
                                  theme.id === swatch.id ? 'is-picked' : ''
                                }`}
                                style={{ backgroundColor: swatch.accent }}
                                aria-label={`${swatch.label} color`}
                                onClick={() =>
                                  onSetDayGoalGroupColor(section.groupName, swatch.id)
                                }
                              />
                            ))}
                          </div>
                        </div>
                      ) : (
                        <>
                          {sections.length > 1 && (
                            <button
                              type="button"
                              className="tt-group-drag-handle"
                              style={{ color: theme.title }}
                              aria-label={`Drag to reorder ${section.groupName}`}
                              onPointerDown={(e) =>
                                handleSectionDragStart(
                                  e,
                                  section.key,
                                  section.groupName,
                                  sectionIdx,
                                  theme.accent,
                                )
                              }
                            >
                              <GripVertical size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="tt-goal-group-toggle"
                            style={{ color: theme.title }}
                            onClick={() => toggleGroupCollapse(section.key)}
                            aria-expanded={!isGroupCollapsed}
                          >
                            {isGroupCollapsed ? (
                              <ChevronDown size={14} />
                            ) : (
                              <ChevronUp size={14} />
                            )}
                            <span
                              className="tt-goal-group-title"
                              style={{ color: theme.title }}
                            >
                              {section.groupName}
                            </span>
                            <span className="tt-goal-group-count">
                              {groupDone}/{section.items.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            className={`tt-goal-icon-btn ${
                              routines.some(
                                (r) =>
                                  r.enabled &&
                                  r.name.trim().toLowerCase() ===
                                    section.groupName.trim().toLowerCase(),
                              )
                                ? 'is-active'
                                : ''
                            }`}
                            onClick={() =>
                              handleOpenFolderAsRoutine(section.groupName, section.items)
                            }
                            aria-label={`Set ${section.groupName} as weekly routine`}
                            title="Save or edit as ongoing routine"
                          >
                            <Repeat size={13} />
                          </button>
                          <button
                            type="button"
                            className="tt-goal-icon-btn"
                            onClick={() => {
                              setRenamingGroupName(section.groupName);
                              setRenamingGroupDraft(section.groupName);
                            }}
                            aria-label={`Rename group ${section.groupName}`}
                          >
                            <Pencil size={13} />
                          </button>
                        </>
                      )}
                    </div>
                    {!isGroupCollapsed && (
                      <div className="tt-goal-group-items">
                        {section.items.map(({ goal, flatIdx }) =>
                          renderGoalCard(goal, flatIdx, section.groupName),
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="tt-goals-footer">
          {composerMode === 'add' ? (
            <form className="tt-goal-composer-box" onSubmit={handleAddManualGoal}>
              <input
                type="text"
                className="tt-goal-add-input"
                value={newGoalInput}
                autoFocus
                onChange={(e) => setNewGoalInput(e.target.value)}
                placeholder="Write a goal..."
                aria-label="Add a goal"
              />
              <div className="tt-goal-composer-actions">
                <button
                  type="button"
                  className="tt-goal-cancel-btn"
                  onClick={() => {
                    setComposerMode('none');
                    setNewGoalInput('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="tt-polish-btn"
                  disabled={!newGoalInput.trim()}
                >
                  <Plus size={14} />
                  <span>Add Goal</span>
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="tt-goals-action-row">
                <button
                  type="button"
                  className="tt-goals-action-btn is-draft"
                  onClick={() => {
                    setPolishError(null);
                    setComposerMode('draft');
                  }}
                >
                  <Sparkles size={15} />
                  <span>Draft Notes</span>
                  {hasDraftText && <span className="tt-goals-draft-dot" aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="tt-goals-action-btn"
                  onClick={() => setComposerMode('add')}
                >
                  <Plus size={15} />
                  <span>Add Goal</span>
                </button>
              </div>
              <div className="tt-goals-secondary-row">
                <button
                  type="button"
                  className="tt-goals-missed-btn"
                  onClick={() => {
                    setRoutineDraft(null);
                    setRoutinesModalOpen(true);
                  }}
                >
                  <Repeat size={14} />
                  <span>Routines</span>
                  {activeRoutineCount > 0 && (
                    <span className="tt-goals-missed-count">{activeRoutineCount}</span>
                  )}
                </button>
                {dayDiff === 0 && (
                  <button
                    type="button"
                    className="tt-goals-missed-btn"
                    onClick={() => setMissedModalOpen(true)}
                  >
                    <History size={14} />
                    <span>View Unchecked Goals</span>
                    {totalMissedCount > 0 && (
                      <span className="tt-goals-missed-count">{totalMissedCount}</span>
                    )}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {activeDrag && (() => {
        let hintText: string | null = null;
        let hintColor: string | undefined;
        if (activeDrag.kind === 'goal' && activeDrag.goalDrop) {
          const d = activeDrag.goalDrop;
          if (
            d.kind === 'into-folder' ||
            d.kind === 'in-folder-before' ||
            d.kind === 'in-folder-after'
          ) {
            const isDifferentFolder =
              (activeDrag.sourceGroup || '').toLowerCase() !==
              d.groupName.toLowerCase();
            if (isDifferentFolder) {
              hintText = `Drop into ${d.groupName}`;
              hintColor = getDarkGroupTheme(d.groupName, goalGroupColors).title;
            }
          } else if (activeDrag.sourceGroup) {
            hintText = 'Move outside folder';
            hintColor = '#fbbf24';
          }
        }
        return (
          <div
            className="tt-drag-ghost"
            aria-hidden="true"
            style={{
              width: `${Math.min(activeDrag.width, window.innerWidth - 28)}px`,
              transform: `translate3d(0, ${Math.round(activeDrag.clientY - 24)}px, 0)`,
              borderLeftColor: activeDrag.accentColor || '#f59e0b',
            }}
          >
            <div className="tt-drag-ghost-label">{activeDrag.label}</div>
            {hintText && (
              <span
                className="tt-drag-ghost-badge"
                style={hintColor ? { color: hintColor } : undefined}
              >
                {hintText}
              </span>
            )}
          </div>
        );
      })()}

      {routinesModalOpen && (
        <div
          className="tt-missed-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Ongoing routines"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setRoutinesModalOpen(false);
              setRoutineDraft(null);
            }
          }}
        >
          <div className="tt-missed-modal">
            <div className="tt-missed-modal-head">
              <div className="tt-missed-modal-title-wrap">
                <h2 className="tt-missed-modal-title">
                  {routineDraft
                    ? routineDraft.id
                      ? 'Edit Routine'
                      : 'New Routine'
                    : 'Ongoing Routines'}
                </h2>
                <span className="tt-missed-modal-sub">
                  {routineDraft
                    ? 'Auto-adds to future weeks on your chosen days'
                    : 'Auto-populates future weeks without rebuilding'}
                </span>
              </div>
              <button
                type="button"
                className="tt-goal-icon-btn"
                onClick={() => {
                  setRoutinesModalOpen(false);
                  setRoutineDraft(null);
                }}
                aria-label="Close routines"
              >
                <X size={18} />
              </button>
            </div>

            <div className="tt-missed-modal-body">
              {routineDraft ? (
                <form className="tt-routine-form" onSubmit={handleSaveRoutineDraft}>
                  <div className="tt-routine-field">
                    <label className="tt-routine-label" htmlFor="tt-routine-name">
                      Routine / Folder Name
                    </label>
                    <input
                      id="tt-routine-name"
                      type="text"
                      className="tt-goal-add-input"
                      value={routineDraft.name}
                      autoFocus
                      placeholder="e.g. Morning, Wind Down, Gym"
                      onChange={(e) =>
                        setRoutineDraft((prev) =>
                          prev ? { ...prev, name: e.target.value } : prev,
                        )
                      }
                    />
                  </div>

                  <div className="tt-routine-field">
                    <span className="tt-routine-label">Repeat Schedule</span>
                    <div className="tt-routine-schedule-toggle">
                      <button
                        type="button"
                        className={`tt-goal-preset-btn ${
                          routineDraft.scheduleKind === 'daily' ? 'is-selected' : ''
                        }`}
                        onClick={() =>
                          setRoutineDraft((prev) =>
                            prev ? { ...prev, scheduleKind: 'daily' } : prev,
                          )
                        }
                      >
                        Every day
                      </button>
                      <button
                        type="button"
                        className={`tt-goal-preset-btn ${
                          routineDraft.scheduleKind === 'custom-days' ? 'is-selected' : ''
                        }`}
                        onClick={() =>
                          setRoutineDraft((prev) =>
                            prev ? { ...prev, scheduleKind: 'custom-days' } : prev,
                          )
                        }
                      >
                        Certain days
                      </button>
                    </div>

                    {routineDraft.scheduleKind === 'custom-days' && (
                      <div className="tt-routine-days-row">
                        {WEEKDAY_SHORT.map((lbl, dIdx) => {
                          const picked = routineDraft.days.includes(dIdx);
                          return (
                            <button
                              key={dIdx}
                              type="button"
                              className={`tt-goal-day-pill ${picked ? 'is-picked' : ''}`}
                              onClick={() => handleToggleRoutineDraftDay(dIdx)}
                              aria-label={WEEKDAY_LABELS[dIdx]}
                            >
                              {lbl}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="tt-routine-field">
                    <div className="tt-routine-steps-head">
                      <span className="tt-routine-label">Goals in this routine</span>
                      <button
                        type="button"
                        className="tt-routine-add-step-btn"
                        onClick={() =>
                          setRoutineDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  steps: [
                                    ...prev.steps,
                                    {
                                      key: `step_${Date.now()}_${prev.steps.length}`,
                                      text: '',
                                      notifyAt: '',
                                    },
                                  ],
                                }
                              : prev,
                          )
                        }
                      >
                        <Plus size={12} />
                        <span>Add goal</span>
                      </button>
                    </div>

                    <div className="tt-routine-steps-list">
                      {routineDraft.steps.map((step, idx) => (
                        <div key={step.key} className="tt-routine-step-row">
                          <input
                            type="text"
                            className="tt-goal-add-input tt-routine-step-input"
                            value={step.text}
                            placeholder={`Goal ${idx + 1}...`}
                            aria-label={`Routine goal ${idx + 1}`}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRoutineDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      steps: prev.steps.map((s) =>
                                        s.key === step.key ? { ...s, text: val } : s,
                                      ),
                                    }
                                  : prev,
                              );
                            }}
                          />
                          <input
                            type="time"
                            className="tt-goal-time-input tt-routine-step-time"
                            value={step.notifyAt}
                            aria-label={`Optional reminder time for goal ${idx + 1}`}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRoutineDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      steps: prev.steps.map((s) =>
                                        s.key === step.key ? { ...s, notifyAt: val } : s,
                                      ),
                                    }
                                  : prev,
                              );
                            }}
                          />
                          {routineDraft.steps.length > 1 && (
                            <button
                              type="button"
                              className="tt-goal-icon-btn is-danger"
                              aria-label="Remove goal"
                              onClick={() =>
                                setRoutineDraft((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        steps: prev.steps.filter(
                                          (s) => s.key !== step.key,
                                        ),
                                      }
                                    : prev,
                                )
                              }
                            >
                              <X size={15} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="tt-goal-composer-actions">
                    <button
                      type="button"
                      className="tt-goal-cancel-btn"
                      onClick={() => setRoutineDraft(null)}
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      className="tt-polish-btn"
                      disabled={
                        !routineDraft.name.trim() ||
                        !routineDraft.steps.some((s) => s.text.trim().length > 0) ||
                        (routineDraft.scheduleKind === 'custom-days' &&
                          routineDraft.days.length === 0)
                      }
                    >
                      <Check size={14} strokeWidth={2.5} />
                      <span>Save Routine</span>
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {routines.length === 0 ? (
                    <div className="tt-missed-empty">
                      No ongoing routines yet. Create one below, or tap the{' '}
                      <strong>repeat icon</strong> on any folder (like Morning) to save it
                      for every week automatically.
                    </div>
                  ) : (
                    <div className="tt-missed-date-items">
                      {routines.map((routine) => {
                        const rTheme = getDarkGroupTheme(routine.name, goalGroupColors);
                        return (
                          <div
                            key={routine.id}
                            className={`tt-missed-item tt-routine-card ${
                              routine.enabled ? '' : 'is-paused'
                            }`}
                            style={{ borderLeftColor: rTheme.accent }}
                          >
                            <div className="tt-routine-card-top">
                              <div className="tt-routine-card-title-wrap">
                                <span
                                  className="tt-routine-card-name"
                                  style={{ color: rTheme.title }}
                                >
                                  {routine.name}
                                </span>
                                <div className="tt-missed-item-meta">
                                  <span className="tt-missed-day-pill">
                                    {formatRoutineScheduleLabel(routine.schedule)}
                                  </span>
                                  <span className="tt-routine-step-count">
                                    {routine.steps.length}{' '}
                                    {routine.steps.length === 1 ? 'goal' : 'goals'}
                                  </span>
                                  {!routine.enabled && (
                                    <span className="tt-routine-paused-pill">Paused</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <ul className="tt-routine-preview-list">
                              {routine.steps.map((s) => (
                                <li key={s.id} className="tt-routine-preview-item">
                                  <span>{s.text}</span>
                                  {s.notifyAt && (
                                    <span className="tt-routine-preview-time">
                                      {formatHhMmTo12Hour(s.notifyAt)}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>

                            <div className="tt-missed-item-actions">
                              <button
                                type="button"
                                className="tt-missed-action-btn is-add"
                                onClick={() => openEditRoutineDraft(routine)}
                              >
                                <Pencil size={13} />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                className="tt-missed-action-btn is-archive"
                                onClick={() => onToggleRoutineEnabled(routine.id)}
                              >
                                <span>{routine.enabled ? 'Pause' : 'Resume'}</span>
                              </button>
                              <button
                                type="button"
                                className="tt-missed-action-btn is-archive"
                                onClick={() => onDeleteRoutine(routine.id)}
                                aria-label={`Delete ${routine.name} routine`}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    className="tt-goals-action-btn is-draft"
                    style={{ width: '100%' }}
                    onClick={() => openNewRoutineDraft()}
                  >
                    <Plus size={15} />
                    <span>New Routine</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {dayDiff === 0 && missedModalOpen && (
        <div
          className="tt-missed-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Unchecked goals from earlier days"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMissedModalOpen(false);
            }
          }}
        >
          <div className="tt-missed-modal">
            <div className="tt-missed-modal-head">
              <div className="tt-missed-modal-title-wrap">
                <h2 className="tt-missed-modal-title">Unchecked Goals</h2>
                <span className="tt-missed-modal-sub">
                  Missed before {targetDayShortLabel}
                </span>
              </div>
              <button
                type="button"
                className="tt-goal-icon-btn"
                onClick={() => setMissedModalOpen(false)}
                aria-label="Close unchecked goals"
              >
                <X size={18} />
              </button>
            </div>

            <div className="tt-missed-modal-body">
              {missedGoalGroups.length === 0 ? (
                <div className="tt-missed-empty">
                  All caught up — no unchecked goals from earlier days.
                </div>
              ) : (
                missedGoalGroups.map((group) => (
                  <div key={group.dateIso} className="tt-missed-date-group">
                    <div className="tt-missed-date-label">{group.label}</div>
                    <div className="tt-missed-date-items">
                      {group.items.map((goal) => {
                        const grpTheme = goal.group
                          ? getDarkGroupTheme(goal.group, goalGroupColors)
                          : null;
                        return (
                          <div key={`${group.dateIso}:${goal.id}`} className="tt-missed-item">
                            <div className="tt-missed-item-main">
                              <span className="tt-missed-item-text">{goal.text}</span>
                              <div className="tt-missed-item-meta">
                                {group.weekday && (
                                  <span className="tt-missed-day-pill">
                                    {group.weekday}
                                  </span>
                                )}
                                {goal.group && grpTheme && (
                                  <span
                                    className="tt-missed-group-pill"
                                    style={{
                                      color: grpTheme.title,
                                      backgroundColor: grpTheme.bg,
                                      borderColor: grpTheme.border,
                                    }}
                                  >
                                    {goal.group}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="tt-missed-item-actions">
                              <button
                                type="button"
                                className="tt-missed-action-btn is-add"
                                onClick={() =>
                                  onCarryForwardDayGoal(
                                    group.dateIso,
                                    goal.id,
                                    selectedDate,
                                  )
                                }
                              >
                                <Plus size={13} strokeWidth={2.5} />
                                <span>Add {targetDayShortLabel}</span>
                              </button>
                              <button
                                type="button"
                                className="tt-missed-action-btn is-done"
                                onClick={() =>
                                  onToggleDayGoal(group.dateIso, goal.id)
                                }
                                title={`Mark done on ${group.label}`}
                              >
                                <Check size={13} strokeWidth={2.5} />
                                <span>Mark Done</span>
                              </button>
                              <button
                                type="button"
                                className="tt-missed-action-btn is-archive"
                                onClick={() =>
                                  onArchiveMissedDayGoal(group.dateIso, goal.id)
                                }
                                title="Archive forever from this list"
                              >
                                <Archive size={13} />
                                <span>Archive</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {composerMode === 'draft' && (
        <div
          className="tt-draft-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={`Draft notes for ${cleanDate}`}
        >
          <div className="tt-draft-fullscreen-bar">
            <button
              type="button"
              className="tt-goal-cancel-btn"
              onClick={() => {
                setComposerMode('none');
                setPolishError(null);
              }}
            >
              Cancel
            </button>
            <span className="tt-draft-fullscreen-title">Draft · {cleanDate}</span>
            <button
              type="button"
              className="tt-polish-btn"
              disabled={!hasDraftText || polishing}
              onClick={() => void handlePolishNotes()}
            >
              <Sparkles size={14} />
              <span>{polishing ? 'Polishing...' : 'Submit & Polish'}</span>
            </button>
          </div>
          {polishError && (
            <div className="tt-draft-fullscreen-err">
              <div className="tt-polish-error">{polishError}</div>
            </div>
          )}
          <textarea
            aria-label={`Draft goals note for ${cleanDate}`}
            className="tt-draft-fullscreen-textarea"
            value={noteText}
            autoFocus
            placeholder="Write freely — brain dump routines, habits, times like '6am coffee and wake up', big ideas, tasks. Tap Submit & Polish when ready."
            onChange={(e) => onChangeNote(selectedDate, e.target.value)}
          />
        </div>
      )}
    </div>
  );
};
