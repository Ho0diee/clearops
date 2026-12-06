export type IdeaStatus = 'active' | 'waiting-on' | 'completed';

export type ArchiveOutcome = 'completed' | 'not-completed';

export type IdeaResponsibilityType = 'paid' | 'cost' | 'time-saving';

export interface IdeaItem {
  id: string;
  project: string;
  priorityRank: number;
  title: string;
  startingStep: string;
  notes?: string;
  isBottleneck: boolean;
  blocksBelow?: boolean;
  responsibilityType?: IdeaResponsibilityType;
  status: IdeaStatus;
  waitingReason?: string;
  estimatedMinutes?: number;
  createdAt: string;
  updatedAt?: string;
  archivedAt?: string;
  archivedOutcome?: ArchiveOutcome;
  earnedAmountDollars?: number;
}

export interface ActiveTaskTimer {
  id: string;
  ideaId: string;
  title: string;
  project: string;
  startedAtMs: number;
  startedDate: string;
  startedTime: string;
  updatedAt?: string;
}

export interface CalendarBlock {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  kind: string;
  completed: boolean;
  assignedIdeaId?: string;
  assignedGoalId?: string;
  startingStepHint?: string;
  notes?: string;
}

export interface PendingCalendarPlacement {
  ideaId: string;
  title: string;
  notes?: string;
  startingStepHint?: string;
  date: string;
  startTime?: string;
  endTime?: string;
  durationMinutes: number;
  completed: boolean;
  preferRetroactive?: boolean;
  existingBlockId?: string;
  sourceLabel?: string;
  returnTab?: string;
}
