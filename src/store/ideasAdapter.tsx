import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { addDaysIso, formatShortDateHeader, getLocalDateIso } from '../utils/time';
import type {
  ActiveTaskTimer,
  ArchiveOutcome,
  CalendarBlock,
  IdeaItem,
  PendingCalendarPlacement,
} from '../types/ideaSchema';

export function addDaysISO(isoDate: string, delta: number): string {
  return addDaysIso(isoDate, delta);
}

export function formatShortDate(isoDate: string): string {
  return formatShortDateHeader(isoDate);
}

export function formatFriendlyTime(hhmm: string): string {
  const [hRaw, mRaw] = (hhmm || '00:00').split(':').map(Number);
  const h = Number.isFinite(hRaw) ? hRaw : 0;
  const m = Number.isFinite(mRaw) ? mRaw : 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatTimerClock(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface OpsStoreContextValue {
  state: {
    ideas: IdeaItem[];
    projects: string[];
    blocks: CalendarBlock[];
    activeTimers: ActiveTaskTimer[];
  };
  todayIso: string;
  actions: {
    addIdea: (
      input: Omit<IdeaItem, 'id' | 'priorityRank' | 'createdAt' | 'status'> & {
        status?: IdeaItem['status'];
        priorityRank?: number;
      }
    ) => string;
    updateIdea: (id: string, patch: Partial<IdeaItem>) => void;
    deleteIdea: (id: string) => void;
    archiveIdea: (
      id: string,
      outcome?: ArchiveOutcome,
      earnedAmountDollars?: number
    ) => void;
    unarchiveIdea: (id: string) => void;
    toggleIdeaBottleneck: (id: string) => void;
    setIdeaRank: (id: string, newRank: number) => void;
    addProject: (name: string) => void;
    renameProject: (oldName: string, newName: string) => boolean;
    removeProject: (name: string) => void;
    reorderProjects: (fromIdx: number, toIdx: number) => void;
    unscheduleIdea: (ideaId: string) => void;
    startTaskTimer: (ideaId: string) => void;
    stopTaskTimer: (timerId: string, opts?: unknown) => void;
    discardTaskTimer: (timerId: string) => void;
    beginCalendarPlacement: (placement: PendingCalendarPlacement) => void;
    logIdeaTimeToCalendar: (
      ideaId: string,
      opts: {
        date: string;
        startTime: string;
        endTime: string;
        completed?: boolean;
        notes?: string;
      }
    ) => void;
    setActiveTab: (tab: string) => void;
    setSelectedDate: (dateIso: string) => void;
    setScheduleViewMode: (mode: string) => void;
  };
}

const OpsStoreContext = createContext<OpsStoreContextValue | null>(null);

const LEGACY_IMPORTED_KEY = 'timetrack_legacy_ideas_checked_v1';

interface IdeasStoreProviderProps {
  ideas: IdeaItem[];
  projects: string[];
  onUpdateIdeasData: (
    updater: (prev: { ideas: IdeaItem[]; projects: string[] }) => {
      ideas: IdeaItem[];
      projects: string[];
    }
  ) => void;
  onAddToDayGoals: (dateIso: string, title: string) => void;
  children: React.ReactNode;
}

export const IdeasStoreProvider: React.FC<IdeasStoreProviderProps> = ({
  ideas,
  projects,
  onUpdateIdeasData,
  onAddToDayGoals,
  children,
}) => {
  const [activeTimers, setActiveTimers] = useState<ActiveTaskTimer[]>([]);
  const todayIso = getLocalDateIso();
  const ideasRef = useRef(ideas);
  ideasRef.current = ideas;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  // One-time automatic restore of legacy Ideas from backup Vercel Blob if currently empty
  useEffect(() => {
    if (ideas.length > 0 || projects.length > 0) return;
    try {
      if (localStorage.getItem(LEGACY_IMPORTED_KEY) === '1') return;
    } catch {
      /* ignore */
    }
    let cancelled = false;
    void fetch('/api/legacy-ideas')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; ideas?: IdeaItem[]; projects?: string[] } | null) => {
        if (cancelled) return;
        try {
          localStorage.setItem(LEGACY_IMPORTED_KEY, '1');
        } catch {
          /* ignore */
        }
        if (data?.ok && ((data.ideas?.length ?? 0) > 0 || (data.projects?.length ?? 0) > 0)) {
          onUpdateIdeasData((prev) => {
            if (prev.ideas.length > 0 || prev.projects.length > 0) return prev;
            return {
              ideas: data.ideas || [],
              projects:
                data.projects && data.projects.length > 0 ? data.projects : ['Personal'],
            };
          });
        } else {
          // Ensure at least one default folder exists so the user can drop ideas right away
          onUpdateIdeasData((prev) =>
            prev.projects.length > 0 ? prev : { ...prev, projects: ['Personal'] }
          );
        }
      })
      .catch(() => {
        /* ignore offline */
      });
    return () => {
      cancelled = true;
    };
  }, [ideas.length, projects.length, onUpdateIdeasData]);

  const value = useMemo<OpsStoreContextValue>(() => {
    const actions: OpsStoreContextValue['actions'] = {
      addIdea(input) {
        const nowIso = new Date().toISOString();
        const id = `idea_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        onUpdateIdeasData((prev) => {
          const sameFolder = prev.ideas.filter(
            (i) => i.project === input.project && i.status !== 'completed'
          );
          const nextRank =
            typeof input.priorityRank === 'number'
              ? input.priorityRank
              : sameFolder.length + 1;
          const created: IdeaItem = {
            ...input,
            status: input.status ?? 'active',
            id,
            priorityRank: nextRank,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const nextProjects = prev.projects.includes(input.project)
            ? prev.projects
            : [...prev.projects, input.project];
          return {
            ideas: [...prev.ideas, created],
            projects: nextProjects,
          };
        });
        return id;
      },

      updateIdea(id, patch) {
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => ({
          ...prev,
          ideas: prev.ideas.map((i) =>
            i.id === id ? { ...i, ...patch, updatedAt: nowIso } : i
          ),
        }));
      },

      deleteIdea(id) {
        onUpdateIdeasData((prev) => ({
          ...prev,
          ideas: prev.ideas.filter((i) => i.id !== id),
        }));
        setActiveTimers((t) => t.filter((x) => x.ideaId !== id));
      },

      archiveIdea(id, outcome = 'completed', earnedAmountDollars) {
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => ({
          ...prev,
          ideas: prev.ideas.map((i) =>
            i.id === id
              ? {
                  ...i,
                  status: 'completed',
                  archivedAt: nowIso,
                  archivedOutcome: outcome,
                  ...(typeof earnedAmountDollars === 'number'
                    ? { earnedAmountDollars }
                    : {}),
                  updatedAt: nowIso,
                }
              : i
          ),
        }));
        setActiveTimers((t) => t.filter((x) => x.ideaId !== id));
      },

      unarchiveIdea(id) {
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => ({
          ...prev,
          ideas: prev.ideas.map((i) => {
            if (i.id !== id) return i;
            const copy = { ...i, status: 'active' as const, updatedAt: nowIso };
            delete copy.archivedAt;
            delete copy.archivedOutcome;
            return copy;
          }),
        }));
      },

      toggleIdeaBottleneck(id) {
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => ({
          ...prev,
          ideas: prev.ideas.map((i) =>
            i.id === id
              ? {
                  ...i,
                  isBottleneck: !i.isBottleneck,
                  blocksBelow: !i.isBottleneck ? i.blocksBelow : false,
                  updatedAt: nowIso,
                }
              : i
          ),
        }));
      },

      setIdeaRank(id, newRank) {
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => {
          const target = prev.ideas.find((i) => i.id === id);
          if (!target) return prev;
          const siblings = prev.ideas
            .filter(
              (i) =>
                i.project === target.project &&
                i.status !== 'completed' &&
                i.id !== id
            )
            .sort((a, b) => a.priorityRank - b.priorityRank);
          const clamped = Math.max(1, Math.min(siblings.length + 1, newRank));
          siblings.splice(clamped - 1, 0, target);
          const rankMap = new Map<string, number>();
          siblings.forEach((item, idx) => rankMap.set(item.id, idx + 1));
          return {
            ...prev,
            ideas: prev.ideas.map((i) =>
              rankMap.has(i.id)
                ? { ...i, priorityRank: rankMap.get(i.id)!, updatedAt: nowIso }
                : i
            ),
          };
        });
      },

      addProject(name) {
        const clean = name.trim();
        if (!clean) return;
        onUpdateIdeasData((prev) =>
          prev.projects.some((p) => p.toLowerCase() === clean.toLowerCase())
            ? prev
            : { ...prev, projects: [...prev.projects, clean] }
        );
      },

      renameProject(oldName, newName) {
        const clean = newName.trim();
        if (!clean || oldName === clean) return false;
        const alreadyExists = projectsRef.current.some(
          (p) => p !== oldName && p.toLowerCase() === clean.toLowerCase()
        );
        if (alreadyExists) return false;
        const nowIso = new Date().toISOString();
        onUpdateIdeasData((prev) => ({
          projects: prev.projects.map((p) => (p === oldName ? clean : p)),
          ideas: prev.ideas.map((i) =>
            i.project === oldName ? { ...i, project: clean, updatedAt: nowIso } : i
          ),
        }));
        return true;
      },

      removeProject(name) {
        onUpdateIdeasData((prev) => {
          const nextProjects = prev.projects.filter((p) => p !== name);
          const fallback = nextProjects[0] || 'Personal';
          return {
            projects: nextProjects.length > 0 ? nextProjects : ['Personal'],
            ideas: prev.ideas.map((i) =>
              i.project === name ? { ...i, project: fallback } : i
            ),
          };
        });
      },

      reorderProjects(fromIdx, toIdx) {
        onUpdateIdeasData((prev) => {
          const list = [...prev.projects];
          if (
            fromIdx < 0 ||
            fromIdx >= list.length ||
            toIdx < 0 ||
            toIdx >= list.length ||
            fromIdx === toIdx
          ) {
            return prev;
          }
          const [moved] = list.splice(fromIdx, 1);
          list.splice(toIdx, 0, moved);
          return {
            ...prev,
            projects: list,
          };
        });
      },

      unscheduleIdea() {
        /* no-op in tracker shell */
      },

      startTaskTimer(ideaId) {
        const idea = ideasRef.current.find((i) => i.id === ideaId);
        if (!idea) return;
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        setActiveTimers((prev) => {
          if (prev.some((t) => t.ideaId === ideaId)) return prev;
          return [
            ...prev,
            {
              id: `tm_${Date.now().toString(36)}`,
              ideaId,
              title: idea.title,
              project: idea.project,
              startedAtMs: Date.now(),
              startedDate: getLocalDateIso(),
              startedTime: `${hh}:${mm}`,
            },
          ];
        });
      },

      stopTaskTimer(timerId) {
        setActiveTimers((prev) => prev.filter((t) => t.id !== timerId));
      },

      discardTaskTimer(timerId) {
        setActiveTimers((prev) => prev.filter((t) => t.id !== timerId));
      },

      beginCalendarPlacement(placement) {
        if (placement.title && placement.date) {
          onAddToDayGoals(placement.date, placement.title);
        }
      },

      logIdeaTimeToCalendar() {
        /* no-op in tracker shell */
      },

      setActiveTab() {
        /* no-op */
      },

      setSelectedDate() {
        /* no-op */
      },

      setScheduleViewMode() {
        /* no-op */
      },
    };

    return {
      state: {
        ideas,
        projects: projects.length > 0 ? projects : ['Personal'],
        blocks: [],
        activeTimers,
      },
      todayIso,
      actions,
    };
  }, [ideas, projects, activeTimers, todayIso, onUpdateIdeasData, onAddToDayGoals]);

  return <OpsStoreContext.Provider value={value}>{children}</OpsStoreContext.Provider>;
};

export function useOpsStore(): OpsStoreContextValue {
  const ctx = useContext(OpsStoreContext);
  if (!ctx) {
    throw new Error('useOpsStore must be used inside IdeasStoreProvider');
  }
  return ctx;
}
