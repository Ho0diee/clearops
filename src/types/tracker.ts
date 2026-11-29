export interface TimeEntry {
  id: string;
  date: string;
  startMs: number;
  endMs: number;
  category: string;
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
      notes: string;
    }
  | {
      mode: 'negative';
      stoppedAtMs: number;
      draftCategory: string;
      draftNotes: string;
    };

export interface TrackerState {
  sheetUrl: string;
  categories: string[];
  lastCategoriesSyncMs: number | null;
  entries: TimeEntry[];
  active: ActiveSession;
  updatedAtMs: number;
}
