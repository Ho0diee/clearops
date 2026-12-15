import type { IdeaItem } from './ideaSchema';

export const DEFAULT_DATA_SHEET_ID = '1Jj6sw_Fx_uoIQrujC1PIPLXS8HItufKG24WvjO-JN18';
export const DEFAULT_DATA_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1Jj6sw_Fx_uoIQrujC1PIPLXS8HItufKG24WvjO-JN18/edit?usp=drivesdk';

export const DEFAULT_CATEGORIES_SHEET_ID = '1o_n6aPaAbRy0P4xg5026Dq_k5RQrMBhqqjy31PYy2iI';
export const DEFAULT_CATEGORIES_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1o_n6aPaAbRy0P4xg5026Dq_k5RQrMBhqqjy31PYy2iI/edit?usp=drivesdk';

export const INITIAL_CATEGORIES = [
  'Self Inprovement',
  'AudioBook App',
  'Community Resources Page',
  'Dads Assistance',
  'School',
];

export interface MorningReminderSettings {
  nightTime: string;
  morningTime: string;
  enabled: boolean;
}

export const DEFAULT_MORNING_REMINDERS: MorningReminderSettings = {
  nightTime: '22:00',
  morningTime: '06:00',
  enabled: true,
};

export interface TimeEntry {
  id: string;
  date: string;
  startMs: number;
  endMs: number;
  category: string;
  task: string;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type ActiveSession =
  | { mode: 'idle' }
  | {
      mode: 'running';
      startedAtMs: number;
      category: string;
      task: string;
      notes: string;
    }
  | {
      mode: 'negative';
      stoppedAtMs: number;
      draftCategory: string;
      draftTask: string;
      draftNotes: string;
    };

export type GoalRecurrence =
  | { kind: 'none' }
  | { kind: 'daily-until-sunday'; untilDate: string; forever?: boolean }
  | { kind: 'custom-days'; days: number[]; untilDate: string; forever?: boolean };

export interface DayGoalItem {
  id: string;
  text: string;
  done: boolean;
  group?: string;
  seriesId?: string;
  recurrence?: GoalRecurrence;
  notifyAt?: string;
  notifyToken?: string;
  archivedFromMissed?: boolean;
  createdAtMs: number;
}

export interface WeekGoalItem {
  id: string;
  title: string;
  description?: string;
  criteria?: string;
  done: boolean;
  createdAtMs: number;
}

export interface WeekGoalCategory {
  id: string;
  name: string;
  description?: string;
  items: WeekGoalItem[];
}

export interface WeekGoalPage {
  id: string;
  title: string;
  sourceUrl?: string;
  docTabId?: string;
  docTextHash?: string;
  categories: WeekGoalCategory[];
  archived?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TrackerState {
  sheetUrl: string;
  dataSheetUrl: string;
  categories: string[];
  lastCategoriesSyncMs: number | null;
  entries: TimeEntry[];
  active: ActiveSession;
  morningNotes: Record<string, string>;
  dayGoals: Record<string, DayGoalItem[]>;
  sheetInboxIds?: Record<string, string[]>;
  weekGoals?: WeekGoalPage[];
  ignoredWeekDocTabIds?: string[];
  ideas?: IdeaItem[];
  ideaProjects?: string[];
  goalGroupColors: Record<string, string>;
  categoryColors: Record<string, string>;
  categorySubcategories?: Record<string, string[]>;
  dismissedSeriesDates?: Record<string, string[]>;
  morningReminders: MorningReminderSettings;
  updatedAtMs: number;
}

export interface SheetsAuthStatus {
  connected: boolean;
  email: string | null;
  hasClientCreds: boolean;
}
