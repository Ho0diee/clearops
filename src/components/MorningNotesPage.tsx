import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FolderPlus,
  GripVertical,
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
} from '../types/tracker';
import {
  addDaysIso,
  formatChipDay,
  formatCleanDate,
  formatHhMmTo12Hour,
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
  onChangeNote: (dateIso: string, text: string) => void;
  onAddDayGoals: (
    dateIso: string,
    items: Array<string | { text: string; group?: string }>,
  ) => void;
  onToggleDayGoal: (dateIso: string, goalId: string) => void;
  onUpdateDayGoalText: (dateIso: string, goalId: string, text: string) => void;
  onDeleteDayGoal: (dateIso: string, goalId: string) => void;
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
  onReorderDayGoals: (dateIso: string, fromIndex: number, toIndex: number) => void;
  onReorderDayGoalsByIds: (dateIso: string, orderedIds: string[]) => void;
  onSetDayGoalGroup: (
    dateIso: string,
    goalId: string,
    group: string | undefined,
  ) => void;
  onRenameDayGoalGroup: (dateIso: string, oldGroup: string, newGroup: string) => void;
  goalGroupColors: Record<string, string>;
  onSetDayGoalGroupColor: (groupName: string, colorId: string) => void;
}

const WEEKDAY_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatRecurrenceBadge(rec: GoalRecurrence | undefined): string | null {
  if (!rec || rec.kind !== 'custom-days') return null;
  const names = [...rec.days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_LABELS[d] ?? '')
    .filter(Boolean);
  return names.length > 0 ? names.join(', ') : null;
}

interface IndexedGoal {
  goal: DayGoalItem;
  flatIdx: number;
}

type GoalSection =
  | { kind: 'group'; key: string; groupName: string; items: IndexedGoal[] }
  | { kind: 'ungrouped'; key: string; items: IndexedGoal[] };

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

export const MorningNotesPage: React.FC<MorningNotesPageProps> = ({
  initialDay,
  initialDate,
  morningNotes,
  dayGoals,
  onChangeNote,
  onAddDayGoals,
  onToggleDayGoal,
  onUpdateDayGoalText,
  onDeleteDayGoal,
  onSetDayGoalRecurrence,
  onSetDayGoalNotification,
  onReorderDayGoals,
  onReorderDayGoalsByIds,
  onSetDayGoalGroup,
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
  const [newGoalInput, setNewGoalInput] = useState('');
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editingGoalText, setEditingGoalText] = useState('');
  const [openRepeatGoalId, setOpenRepeatGoalId] = useState<string | null>(null);
  const [openGroupGoalId, setOpenGroupGoalId] = useState<string | null>(null);
  const [openNotifyGoalId, setOpenNotifyGoalId] = useState<string | null>(null);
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
  const [draggingGoalId, setDraggingGoalId] = useState<string | null>(null);
  const [draggingSectionKey, setDraggingSectionKey] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const goalListRef = useRef<HTMLDivElement | null>(null);
  const draggingIndexRef = useRef<number | null>(null);
  const draggingSectionIndexRef = useRef<number | null>(null);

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

  const weekDates = useMemo(
    () => getDateRangeInclusive(todayIso, nextSundayIso),
    [todayIso, nextSundayIso],
  );

  const goalsForDay = dayGoals[selectedDate] || [];
  const doneCount = goalsForDay.filter((g) => g.done).length;
  const noteText = morningNotes[selectedDate] ?? '';
  const hasDraftText = noteText.trim().length > 0;
  const cleanDate = formatCleanDate(selectedDate);
  const canGoForward = selectedDate < nextSundayIso;
  const isPastDay = selectedDate < todayIso;
  const isTomorrow = selectedDate === addDaysIso(todayIso, 1);
  const isToday = selectedDate === todayIso;

  const repeatUntilSunday = useMemo(
    () =>
      selectedDate > nextSundayIso ? getNextSundayIso(selectedDate) : nextSundayIso,
    [selectedDate, nextSundayIso],
  );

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

  const handleSelectDate = (nextIso: string) => {
    setSelectedDate(nextIso);
    setComposerMode('none');
    setOpenRepeatGoalId(null);
    setOpenGroupGoalId(null);
    setOpenNotifyGoalId(null);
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

  const handleGoalDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    goalId: string,
    index: number,
  ) => {
    if (goalsForDay.length < 2) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    draggingIndexRef.current = index;
    setDraggingGoalId(goalId);
  };

  const handleGoalDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const fromIdx = draggingIndexRef.current;
    const listEl = goalListRef.current;
    if (fromIdx === null || !listEl) return;

    const itemNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>('[data-goal-index]'),
    );
    if (itemNodes.length < 2) return;

    let targetIdx = fromIdx;
    for (const node of itemNodes) {
      const nodeIdx = Number(node.dataset.goalIndex);
      if (Number.isNaN(nodeIdx)) continue;
      const rect = node.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (nodeIdx < fromIdx && e.clientY < midY) {
        targetIdx = nodeIdx;
        break;
      }
      if (nodeIdx > fromIdx && e.clientY > midY) {
        targetIdx = nodeIdx;
      }
    }

    if (targetIdx !== fromIdx) {
      draggingIndexRef.current = targetIdx;
      onReorderDayGoals(selectedDate, fromIdx, targetIdx);
    }
  };

  const handleGoalDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingIndexRef.current === null) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    draggingIndexRef.current = null;
    setDraggingGoalId(null);
  };

  const handleSectionDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    sectionKey: string,
    sectionIdx: number,
  ) => {
    if (sections.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    draggingSectionIndexRef.current = sectionIdx;
    setDraggingSectionKey(sectionKey);
  };

  const handleSectionDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const fromIdx = draggingSectionIndexRef.current;
    const listEl = goalListRef.current;
    if (fromIdx === null || !listEl) return;

    const sectionNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>(':scope > [data-section-index]'),
    );
    if (sectionNodes.length < 2) return;

    let targetIdx = fromIdx;
    for (const node of sectionNodes) {
      const nodeIdx = Number(node.dataset.sectionIndex);
      if (Number.isNaN(nodeIdx)) continue;
      const rect = node.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (nodeIdx < fromIdx && e.clientY < midY) {
        targetIdx = nodeIdx;
        break;
      }
      if (nodeIdx > fromIdx && e.clientY > midY) {
        targetIdx = nodeIdx;
      }
    }

    if (targetIdx !== fromIdx && targetIdx >= 0 && targetIdx < sections.length) {
      const nextSections = [...sections];
      const [moved] = nextSections.splice(fromIdx, 1);
      nextSections.splice(targetIdx, 0, moved);
      const orderedIds = nextSections.flatMap((s) => s.items.map((i) => i.goal.id));
      draggingSectionIndexRef.current = targetIdx;
      onReorderDayGoalsByIds(selectedDate, orderedIds);
    }
  };

  const handleSectionDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingSectionIndexRef.current === null) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    draggingSectionIndexRef.current = null;
    setDraggingSectionKey(null);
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

  const renderGoalCard = (goal: DayGoalItem, idx: number) => {
    const badge = formatRecurrenceBadge(goal.recurrence);
    const isRepeatActive =
      Boolean(goal.recurrence && goal.recurrence.kind !== 'none') ||
      openRepeatGoalId === goal.id;
    const isRepeatOpen = openRepeatGoalId === goal.id;
    const isGroupOpen = openGroupGoalId === goal.id;
    const isNotifyOpen = openNotifyGoalId === goal.id;
    const isNotifyActive = Boolean(goal.notifyAt) || isNotifyOpen;
    const isEditing = editingGoalId === goal.id;
    const isDragging = draggingGoalId === goal.id;

    return (
      <div
        key={goal.id}
        data-goal-index={idx}
        className={`tt-goal-item ${goal.done ? 'is-done' : ''} ${
          isDragging ? 'is-dragging' : ''
        }`}
      >
        <div className="tt-goal-row">
          {goalsForDay.length > 1 && (
            <button
              type="button"
              className="tt-goal-drag-handle"
              aria-label="Drag to reorder goal"
              onPointerDown={(e) => handleGoalDragStart(e, goal.id, idx)}
              onPointerMove={handleGoalDragMove}
              onPointerUp={handleGoalDragEnd}
              onPointerCancel={handleGoalDragEnd}
            >
              <GripVertical size={15} />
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
                {badge && <span className="tt-goal-repeat-badge">{badge}</span>}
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
              className={`tt-goal-icon-btn ${
                goal.group || isGroupOpen ? 'is-active' : ''
              }`}
              onClick={() => handleOpenGroupPicker(goal)}
              aria-label="Group goal"
            >
              <FolderPlus size={15} />
            </button>
            <button
              type="button"
              className={`tt-goal-icon-btn ${isRepeatActive ? 'is-active' : ''}`}
              onClick={() => handleOpenRepeatPicker(goal)}
              aria-label="Repeat goal"
            >
              <Repeat size={15} />
            </button>
            <button
              type="button"
              className={`tt-goal-icon-btn ${isNotifyActive ? 'is-active' : ''}`}
              onClick={() => handleOpenNotifyPicker(goal)}
              aria-label="Set notification"
            >
              <Bell size={15} />
            </button>
            <button
              type="button"
              className="tt-goal-icon-btn is-danger"
              onClick={() => onDeleteDayGoal(selectedDate, goal.id)}
              aria-label="Delete goal"
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>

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

        <button
          type="button"
          className="tt-goals-date-btn"
          onClick={() => handleSelectDate(todayIso)}
        >
          <h1 className="tt-morning-date">{cleanDate}</h1>
          <span className="tt-goals-date-sub">
            {isToday
              ? 'Today'
              : isTomorrow
              ? 'Tomorrow'
              : isPastDay
              ? 'Past day · Tap to return to Today'
              : 'Through Next Sunday'}
          </span>
        </button>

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

      <div className="tt-goals-week-strip" role="tablist" aria-label="Days through next Sunday">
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
            <span className="tt-goals-card-title">Day Goals</span>
            {goalsForDay.length > 0 && (
              <span className="tt-goals-counter">
                {doneCount}/{goalsForDay.length} done
              </span>
            )}
          </div>

          {goalsForDay.length === 0 ? (
            <div className="tt-goals-empty">
              No goals yet — tap <strong>Draft Notes</strong> to jot &amp; polish, or{' '}
              <strong>Add Goal</strong> directly.
            </div>
          ) : (
            <div className="tt-goals-list" ref={goalListRef}>
              {sections.map((section, sectionIdx) => {
                if (section.kind === 'ungrouped') {
                  const entry = section.items[0];
                  return (
                    <div key={section.key} data-section-index={sectionIdx}>
                      {renderGoalCard(entry.goal, entry.flatIdx)}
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
                const isSectionDragging = draggingSectionKey === section.key;

                return (
                  <div
                    key={section.key}
                    data-section-index={sectionIdx}
                    className={`tt-goal-group ${isSectionDragging ? 'is-dragging' : ''}`}
                    style={{
                      backgroundColor: theme.bg,
                      borderColor: theme.border,
                      borderLeftColor: theme.accent,
                    }}
                  >
                    <div className="tt-goal-group-head">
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
                                handleSectionDragStart(e, section.key, sectionIdx)
                              }
                              onPointerMove={handleSectionDragMove}
                              onPointerUp={handleSectionDragEnd}
                              onPointerCancel={handleSectionDragEnd}
                            >
                              <GripVertical size={15} />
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
                          renderGoalCard(goal, flatIdx),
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
          )}
        </div>
      </section>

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
