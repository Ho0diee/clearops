import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cloud,
  CloudOff,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ActionSheet } from './ActionSheet';
import { AutoGrowInput } from './AutoGrowInput';
import type { WeekGoalPage } from '../types/tracker';
import type { SheetSyncStatus } from '../hooks/useTrackerStore';
import { addDaysIso, formatShortDateHeader, getLocalDateIso } from '../utils/time';

interface UpsertWeekGoalPageInput {
  id?: string;
  title: string;
  sourceUrl?: string;
  categories: Array<{
    name: string;
    description?: string;
    items: Array<{ title: string; description?: string; criteria?: string }>;
  }>;
}

interface WeekGoalsPageProps {
  pages: WeekGoalPage[];
  docSyncStatus: SheetSyncStatus;
  docSyncError: string | null;
  onUpsertPage: (input: UpsertWeekGoalPageInput) => string;
  onToggleItem: (pageId: string, categoryId: string, itemId: string) => void;
  onAddItem: (
    pageId: string,
    categoryId: string,
    item: { title: string; description?: string; criteria?: string }
  ) => void;
  onUpdateItem: (
    pageId: string,
    categoryId: string,
    itemId: string,
    patch: { title: string; description?: string; criteria?: string }
  ) => void;
  onDeleteItem: (pageId: string, categoryId: string, itemId: string) => void;
  onAddCategory: (pageId: string, name: string, description?: string) => void;
  onSyncFromDoc: (options?: { silent?: boolean }) => Promise<boolean>;
  onPushToDoc: (pageId: string) => Promise<boolean>;
  onDeletePage: (pageId: string) => void;
  onRenamePage: (pageId: string, title: string) => void;
  onSetArchived: (pageId: string, archived: boolean) => void;
  onAddToDay: (dateIso: string, title: string) => void;
  onBack?: () => void;
}

interface ParsedWeekGoalResponse {
  ok?: boolean;
  error?: string;
  page?: {
    title: string;
    categories: Array<{
      name: string;
      description?: string;
      items: Array<{ title: string; description?: string; criteria?: string }>;
    }>;
  };
}

type PasteMode = { kind: 'new' } | { kind: 'update'; pageId: string } | null;

const SELECTED_WEEK_PAGE_KEY = 'timetrack_selected_week_page_v1';
const COLLAPSED_CATS_KEY = 'timetrack_wg_collapsed_cats_v1';
const EXPANDED_GOALS_KEY = 'timetrack_wg_expanded_goals_v1';
const EXPANDED_CAT_DESCS_KEY = 'timetrack_wg_expanded_cat_descs_v1';

function loadSavedSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function saveSet(key: string, values: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(values).slice(-300)));
  } catch {
    /* ignore */
  }
}

// Same palette as Day Goals folders so the pages feel connected
const CATEGORY_THEMES = [
  { bg: 'rgba(245, 158, 11, 0.08)', border: 'rgba(245, 158, 11, 0.25)', accent: '#f59e0b', title: '#fbbf24' },
  { bg: 'rgba(56, 189, 248, 0.09)', border: 'rgba(56, 189, 248, 0.28)', accent: '#38bdf8', title: '#7dd3fc' },
  { bg: 'rgba(52, 211, 153, 0.08)', border: 'rgba(52, 211, 153, 0.25)', accent: '#10b981', title: '#6ee7b7' },
  { bg: 'rgba(167, 139, 250, 0.09)', border: 'rgba(167, 139, 250, 0.26)', accent: '#a78bfa', title: '#c4b5fd' },
  { bg: 'rgba(251, 113, 133, 0.08)', border: 'rgba(251, 113, 133, 0.25)', accent: '#fb7185', title: '#fda4af' },
  { bg: 'rgba(45, 212, 191, 0.08)', border: 'rgba(45, 212, 191, 0.25)', accent: '#2dd4bf', title: '#5eead4' },
  { bg: 'rgba(251, 146, 60, 0.08)', border: 'rgba(251, 146, 60, 0.25)', accent: '#fb923c', title: '#fdba74' },
];

function countPage(page: WeekGoalPage): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const cat of page.categories) {
    for (const item of cat.items) {
      total += 1;
      if (item.done) done += 1;
    }
  }
  return { done, total };
}

function formatShortDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export const WeekGoalsPage: React.FC<WeekGoalsPageProps> = ({
  pages,
  docSyncStatus,
  docSyncError,
  onUpsertPage,
  onToggleItem,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onAddCategory,
  onSyncFromDoc,
  onPushToDoc,
  onDeletePage,
  onRenamePage,
  onSetArchived,
  onAddToDay,
  onBack,
}) => {
  // Active weeks in chronological order (oldest → newest) so ← goes back in time
  const activeWeeks = useMemo(
    () =>
      pages
        .filter((p) => !p.archived)
        .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)),
    [pages]
  );
  const archivedWeeks = useMemo(
    () =>
      pages
        .filter((p) => p.archived)
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)),
    [pages]
  );

  const [selectedPageId, setSelectedPageId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SELECTED_WEEK_PAGE_KEY);
    } catch {
      return null;
    }
  });

  const [pasteMode, setPasteMode] = useState<PasteMode>(null);
  const [pasteText, setPasteText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(() =>
    loadSavedSet(COLLAPSED_CATS_KEY)
  );
  const [expandedGoals, setExpandedGoals] = useState<Set<string>>(() =>
    loadSavedSet(EXPANDED_GOALS_KEY)
  );
  const [expandedCatDescs, setExpandedCatDescs] = useState<Set<string>>(() =>
    loadSavedSet(EXPANDED_CAT_DESCS_KEY)
  );

  // Inline goal edit state
  const [editingGoal, setEditingGoal] = useState<{
    categoryId: string;
    itemId: string;
    title: string;
    description: string;
    criteria: string;
  } | null>(null);

  // Inline add goal state (per category)
  const [addingInCatId, setAddingInCatId] = useState<string | null>(null);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalDesc, setNewGoalDesc] = useState('');
  const [newGoalCriteria, setNewGoalCriteria] = useState('');

  // Inline add category state
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [scheduleGoal, setScheduleGoal] = useState<{ itemId: string; title: string } | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<{ itemId: string; label: string } | null>(null);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const didAutoSyncRef = useRef(false);

  // Silently sync from Google Doc tabs when entering the Week tab
  useEffect(() => {
    if (didAutoSyncRef.current) return;
    didAutoSyncRef.current = true;
    void onSyncFromDoc({ silent: true });
  }, [onSyncFromDoc]);

  useEffect(() => {
    saveSet(COLLAPSED_CATS_KEY, collapsedCats);
  }, [collapsedCats]);

  useEffect(() => {
    saveSet(EXPANDED_GOALS_KEY, expandedGoals);
  }, [expandedGoals]);

  useEffect(() => {
    saveSet(EXPANDED_CAT_DESCS_KEY, expandedCatDescs);
  }, [expandedCatDescs]);

  const activePage = useMemo(() => {
    if (activeWeeks.length === 0) return null;
    return (
      activeWeeks.find((p) => p.id === selectedPageId) ??
      activeWeeks[activeWeeks.length - 1]
    );
  }, [activeWeeks, selectedPageId]);

  const activeIndex = activePage ? activeWeeks.findIndex((p) => p.id === activePage.id) : -1;

  useEffect(() => {
    if (!activePage) return;
    try {
      localStorage.setItem(SELECTED_WEEK_PAGE_KEY, activePage.id);
    } catch {
      /* ignore */
    }
  }, [activePage]);

  const stats = useMemo(
    () => (activePage ? countPage(activePage) : { done: 0, total: 0 }),
    [activePage]
  );

  const selectWeek = (id: string) => {
    setSelectedPageId(id);
    setRenaming(false);
    setEditingGoal(null);
    setAddingInCatId(null);
    setAddingCategory(false);
  };

  const openPaste = (mode: PasteMode) => {
    setPasteMode(mode);
    setPasteText('');
    setImportError(null);
  };

  const closePaste = () => {
    if (importing) return;
    setPasteMode(null);
    setImportError(null);
  };

  const handleSubmitPaste = async () => {
    if (!pasteMode || importing) return;
    const cleanText = pasteText.trim();
    if (!cleanText) {
      setImportError('Paste your week goals first.');
      return;
    }

    setImporting(true);
    setImportError(null);
    try {
      const resp = await fetch('/api/parse-week-goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: cleanText }),
      });
      const data = (await resp.json().catch(() => ({}))) as ParsedWeekGoalResponse;
      if (!resp.ok || !data.ok || !data.page) {
        throw new Error(data.error || `Import failed (${resp.status}).`);
      }

      const nextId = onUpsertPage({
        id: pasteMode.kind === 'update' ? pasteMode.pageId : undefined,
        title: data.page.title,
        categories: data.page.categories,
      });

      setSelectedPageId(nextId);
      setPasteMode(null);
      setPasteText('');
      // Push newly created/updated page to the connected Google Doc as well
      window.setTimeout(() => void onPushToDoc(nextId), 200);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import week goals.');
    } finally {
      setImporting(false);
    }
  };

  const toggleInSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    key: string
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const commitRename = () => {
    if (activePage && renameDraft.trim()) {
      onRenamePage(activePage.id, renameDraft.trim());
    }
    setRenaming(false);
  };

  const handleSaveEditGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePage || !editingGoal || !editingGoal.title.trim()) return;
    onUpdateItem(activePage.id, editingGoal.categoryId, editingGoal.itemId, {
      title: editingGoal.title,
      description: editingGoal.description,
      criteria: editingGoal.criteria,
    });
    setEditingGoal(null);
  };

  const handleSaveNewGoal = (e: React.FormEvent, categoryId: string) => {
    e.preventDefault();
    if (!activePage || !newGoalTitle.trim()) return;
    onAddItem(activePage.id, categoryId, {
      title: newGoalTitle,
      description: newGoalDesc,
      criteria: newGoalCriteria,
    });
    setAddingInCatId(null);
    setNewGoalTitle('');
    setNewGoalDesc('');
    setNewGoalCriteria('');
  };

  const handleSaveNewCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePage || !newCatName.trim()) return;
    onAddCategory(activePage.id, newCatName, newCatDesc);
    setAddingCategory(false);
    setNewCatName('');
    setNewCatDesc('');
  };

  const pasteTargetTitle =
    pasteMode?.kind === 'update'
      ? pages.find((p) => p.id === pasteMode.pageId)?.title ?? 'Week'
      : null;

  const confirmDeletePage = confirmDeleteId
    ? pages.find((p) => p.id === confirmDeleteId) ?? null
    : null;

  const subLabel = activePage
    ? activeWeeks.length > 1
      ? `Week ${activeIndex + 1} of ${activeWeeks.length} · Updated ${formatShortDate(activePage.updatedAtMs)}`
      : `Updated ${formatShortDate(activePage.updatedAtMs)}`
    : 'No active weeks';

  return (
    <div className="tt-page tt-morning-page wg-page">
      {onBack && (
        <div className="tt-subpage-back-row">
          <button type="button" className="tt-subpage-back-btn" onClick={onBack}>
            <ChevronLeft size={16} />
            <span>Day Goals</span>
          </button>
        </div>
      )}
      {/* Header — mirrors the Day Goals date navigator */}
      <div className="tt-goals-nav">
        <button
          type="button"
          className="tt-goals-arrow"
          onClick={() => activeIndex > 0 && selectWeek(activeWeeks[activeIndex - 1].id)}
          disabled={activeIndex <= 0}
          aria-label="Previous week"
        >
          <ChevronLeft size={18} />
        </button>

        <div className="tt-goals-date-btn">
          {renaming && activePage ? (
            <form
              className="wg-rename-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitRename();
              }}
            >
              <input
                type="text"
                className="wg-rename-input"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={commitRename}
                autoFocus
                aria-label="Week name"
              />
            </form>
          ) : (
            <h1 className="tt-morning-date wg-week-title">
              {activePage ? activePage.title : 'Week Goals'}
            </h1>
          )}
          <span className="tt-goals-date-sub">{subLabel}</span>
        </div>

        <button
          type="button"
          className="tt-goals-arrow"
          onClick={() =>
            activeIndex >= 0 &&
            activeIndex < activeWeeks.length - 1 &&
            selectWeek(activeWeeks[activeIndex + 1].id)
          }
          disabled={activeIndex < 0 || activeIndex >= activeWeeks.length - 1}
          aria-label="Next week"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Google Docs Reconnect Banner if OAuth needs Docs permission */}
      {docSyncStatus === 'needs-auth' && (
        <div className="wg-sync-banner">
          <div className="wg-sync-banner-text">
            <CloudOff size={15} />
            <span>Connect Google Docs to auto-sync tabs &amp; edits</span>
          </div>
          <a className="wg-sync-banner-btn" href="/api/schoolwork/oauth?action=start">
            Connect
          </a>
        </div>
      )}

      {docSyncStatus === 'error' && docSyncError && (
        <div className="wg-sync-banner is-error">
          <div className="wg-sync-banner-text">
            <CloudOff size={15} />
            <span>{docSyncError}</span>
          </div>
          <button
            type="button"
            className="wg-sync-banner-btn"
            onClick={() => void onSyncFromDoc()}
          >
            Retry
          </button>
        </div>
      )}

      {/* Week switcher — only when there are multiple active weeks */}
      {activeWeeks.length > 1 && (
        <div className="wg-week-strip" role="tablist" aria-label="Weeks">
          {activeWeeks.map((p, idx) => {
            const { done, total } = countPage(p);
            const isActive = p.id === activePage?.id;
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`wg-week-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => selectWeek(p.id)}
                title={p.title}
              >
                <span className="wg-week-chip-label">Wk {idx + 1}</span>
                <span className="wg-week-chip-pct">{pct}%</span>
              </button>
            );
          })}
        </div>
      )}

      <section className="tt-goals-card" aria-label="Week goals checklist">
        <div className="tt-goals-main">
          <div className="tt-goals-card-head">
            <span className="tt-goals-card-title">Goals</span>
            <div className="wg-card-head-right">
              {stats.total > 0 && (
                <span className="tt-goals-counter">
                  {stats.done} of {stats.total}
                </span>
              )}
              <button
                type="button"
                className={`tt-goal-icon-btn ${docSyncStatus === 'syncing' ? 'is-spinning' : ''}`}
                aria-label="Sync with Google Doc"
                title="Sync tabs with Google Doc"
                onClick={() => void onSyncFromDoc()}
                disabled={docSyncStatus === 'syncing'}
              >
                {docSyncStatus === 'synced' ? <Cloud size={16} /> : <RefreshCw size={15} />}
              </button>
              {activePage && (
                <button
                  type="button"
                  className="tt-goal-icon-btn"
                  aria-label="Week options"
                  onClick={() => setPageMenuOpen(true)}
                >
                  <MoreHorizontal size={18} />
                </button>
              )}
            </div>
          </div>

          {stats.total > 0 && (
            <div className="tt-goals-progress" aria-hidden="true">
              <span
                className="tt-goals-progress-fill"
                style={{ width: `${Math.round((stats.done / stats.total) * 100)}%` }}
              />
            </div>
          )}

          {!activePage ? (
            <div className="tt-goals-empty">
              No week goals yet — tap <strong>New Week</strong> to paste goals or sync
              from your connected Google Doc.
            </div>
          ) : (
            <div className="tt-goals-list">
              {activePage.categories.map((cat, idx) => {
                const theme = CATEGORY_THEMES[idx % CATEGORY_THEMES.length];
                const isCollapsed = collapsedCats.has(cat.id);
                const catDone = cat.items.filter((i) => i.done).length;
                const catDescOpen = expandedCatDescs.has(cat.id);
                const isAddingHere = addingInCatId === cat.id;

                return (
                  <div
                    key={cat.id}
                    className="tt-goal-group"
                    style={{
                      backgroundColor: theme.bg,
                      borderColor: theme.border,
                      borderLeftColor: theme.accent,
                    }}
                  >
                    <div className="tt-goal-group-head">
                      <button
                        type="button"
                        className="tt-goal-group-toggle"
                        style={{ color: theme.title }}
                        onClick={() => toggleInSet(setCollapsedCats, cat.id)}
                        aria-expanded={!isCollapsed}
                      >
                        {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                        <span className="tt-goal-group-title" style={{ color: theme.title }}>
                          {cat.name}
                        </span>
                        <span className="tt-goal-group-count">
                          {catDone}/{cat.items.length}
                        </span>
                      </button>
                    </div>

                    {!isCollapsed && (
                      <div className="tt-goal-group-items">
                        {cat.description && (
                          <button
                            type="button"
                            className={`wg-cat-desc ${catDescOpen ? 'is-open' : ''}`}
                            onClick={() => toggleInSet(setExpandedCatDescs, cat.id)}
                            aria-expanded={catDescOpen}
                          >
                            {cat.description}
                          </button>
                        )}

                        {cat.items.map((item) => {
                          const hasDetails = Boolean(item.description || item.criteria);
                          const isOpen = expandedGoals.has(item.id);
                          const isEditingThis =
                            editingGoal?.categoryId === cat.id &&
                            editingGoal?.itemId === item.id;

                          if (isEditingThis && editingGoal) {
                            return (
                              <form
                                key={item.id}
                                className="wg-inline-form"
                                onSubmit={handleSaveEditGoal}
                              >
                                <AutoGrowInput
                                  className="wg-inline-input"
                                  placeholder="Goal title"
                                  value={editingGoal.title}
                                  onChange={(val) =>
                                    setEditingGoal({ ...editingGoal, title: val })
                                  }
                                  autoFocus
                                  moveCursorToEndOnMount
                                />
                                <AutoGrowInput
                                  multiline
                                  className="wg-inline-textarea"
                                  placeholder="Description (optional)"
                                  value={editingGoal.description}
                                  onChange={(val) =>
                                    setEditingGoal({
                                      ...editingGoal,
                                      description: val,
                                    })
                                  }
                                />
                                <AutoGrowInput
                                  multiline
                                  className="wg-inline-textarea"
                                  placeholder="To achieve (optional)"
                                  value={editingGoal.criteria}
                                  onChange={(val) =>
                                    setEditingGoal({
                                      ...editingGoal,
                                      criteria: val,
                                    })
                                  }
                                />
                                <div className="wg-inline-form-actions">
                                  <button
                                    type="button"
                                    className="tt-goal-cancel-btn"
                                    onClick={() => setEditingGoal(null)}
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="submit"
                                    className="tt-polish-btn"
                                    disabled={!editingGoal.title.trim()}
                                  >
                                    Save
                                  </button>
                                </div>
                              </form>
                            );
                          }

                          return (
                            <div
                              key={item.id}
                              className={`tt-goal-item ${item.done ? 'is-done' : ''}`}
                            >
                              <div className="tt-goal-row">
                                <button
                                  type="button"
                                  className={`tt-goal-check ${item.done ? 'is-checked' : ''}`}
                                  onClick={() => onToggleItem(activePage.id, cat.id, item.id)}
                                  aria-label={item.done ? 'Mark not done' : 'Mark done'}
                                >
                                  {item.done && <Check size={13} strokeWidth={3} />}
                                </button>

                                <div className="tt-goal-content">
                                  <button
                                    type="button"
                                    className="tt-goal-text-btn"
                                    onClick={() => toggleInSet(setExpandedGoals, item.id)}
                                    aria-expanded={isOpen}
                                  >
                                    <span className="tt-goal-text">{item.title}</span>
                                  </button>
                                </div>

                                <div className="tt-goal-actions">
                                  <button
                                    type="button"
                                    className={`tt-goal-icon-btn ${isOpen ? 'is-active' : ''}`}
                                    onClick={() => toggleInSet(setExpandedGoals, item.id)}
                                    aria-label={isOpen ? 'Hide details' : 'Show details'}
                                    aria-expanded={isOpen}
                                  >
                                    <ChevronDown
                                      size={16}
                                      className={`wg-expand-chev ${isOpen ? 'is-open' : ''}`}
                                    />
                                  </button>
                                </div>
                              </div>

                              {isOpen && (
                                <div className="wg-goal-details">
                                  {item.description && (
                                    <p className="wg-goal-desc">{item.description}</p>
                                  )}
                                  {item.criteria && (
                                    <div
                                      className="wg-goal-criteria"
                                      style={{ borderLeftColor: theme.accent }}
                                    >
                                      <span
                                        className="wg-criteria-label"
                                        style={{ color: theme.title }}
                                      >
                                        To achieve
                                      </span>
                                      <span>{item.criteria}</span>
                                    </div>
                                  )}
                                  {!hasDetails && (
                                    <p className="wg-goal-desc wg-goal-empty-desc">
                                      No description yet.
                                    </p>
                                  )}
                                  <div className="wg-goal-detail-actions">
                                    <button
                                      type="button"
                                      className="wg-detail-btn is-accent"
                                      onClick={() =>
                                        setScheduleGoal({ itemId: item.id, title: item.title })
                                      }
                                    >
                                      {addedFeedback?.itemId === item.id ? (
                                        <>
                                          <Check size={12} />
                                          <span>Added · {addedFeedback.label}</span>
                                        </>
                                      ) : (
                                        <>
                                          <CalendarPlus size={12} />
                                          <span>Add to Day</span>
                                        </>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      className="wg-detail-btn"
                                      onClick={() =>
                                        setEditingGoal({
                                          categoryId: cat.id,
                                          itemId: item.id,
                                          title: item.title,
                                          description: item.description || '',
                                          criteria: item.criteria || '',
                                        })
                                      }
                                    >
                                      <Pencil size={12} />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="wg-detail-btn is-danger"
                                      onClick={() =>
                                        onDeleteItem(activePage.id, cat.id, item.id)
                                      }
                                    >
                                      <Trash2 size={12} />
                                      <span>Delete</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {isAddingHere ? (
                          <form
                            className="wg-inline-form"
                            onSubmit={(e) => handleSaveNewGoal(e, cat.id)}
                          >
                            <AutoGrowInput
                              className="wg-inline-input"
                              placeholder="New goal title..."
                              value={newGoalTitle}
                              onChange={setNewGoalTitle}
                              autoFocus
                            />
                            <AutoGrowInput
                              multiline
                              className="wg-inline-textarea"
                              placeholder="Description (optional)"
                              value={newGoalDesc}
                              onChange={setNewGoalDesc}
                            />
                            <AutoGrowInput
                              multiline
                              className="wg-inline-textarea"
                              placeholder="To achieve (optional)"
                              value={newGoalCriteria}
                              onChange={setNewGoalCriteria}
                            />
                            <div className="wg-inline-form-actions">
                              <button
                                type="button"
                                className="tt-goal-cancel-btn"
                                onClick={() => {
                                  setAddingInCatId(null);
                                  setNewGoalTitle('');
                                  setNewGoalDesc('');
                                  setNewGoalCriteria('');
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="tt-polish-btn"
                                disabled={!newGoalTitle.trim()}
                              >
                                <Plus size={14} />
                                <span>Add Goal</span>
                              </button>
                            </div>
                          </form>
                        ) : (
                          <button
                            type="button"
                            className="wg-add-in-cat-btn"
                            onClick={() => {
                              setAddingInCatId(cat.id);
                              setNewGoalTitle('');
                              setNewGoalDesc('');
                              setNewGoalCriteria('');
                            }}
                          >
                            <Plus size={13} />
                            <span>Add goal</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {addingCategory && (
                <form className="wg-inline-form" onSubmit={handleSaveNewCategory}>
                  <input
                    type="text"
                    className="wg-inline-input"
                    placeholder="Category name (e.g. Routine, Health)"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    autoFocus
                  />
                  <AutoGrowInput
                    multiline
                    className="wg-inline-textarea"
                    placeholder="Category description (optional)"
                    value={newCatDesc}
                    onChange={setNewCatDesc}
                  />
                  <div className="wg-inline-form-actions">
                    <button
                      type="button"
                      className="tt-goal-cancel-btn"
                      onClick={() => {
                        setAddingCategory(false);
                        setNewCatName('');
                        setNewCatDesc('');
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="tt-polish-btn"
                      disabled={!newCatName.trim()}
                    >
                      <FolderPlus size={14} />
                      <span>Add Category</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        <div className="tt-goals-footer">
          <div className={`tt-goals-action-row ${activePage ? '' : 'is-single'}`}>
            {activePage ? (
              <button
                type="button"
                className="tt-goals-action-btn is-draft"
                onClick={() => openPaste({ kind: 'update', pageId: activePage.id })}
              >
                <RefreshCw size={15} />
                <span>Update Week</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`tt-goals-action-btn ${activePage ? '' : 'is-draft'}`}
              onClick={() => openPaste({ kind: 'new' })}
            >
              {activePage ? <Plus size={15} /> : <Sparkles size={15} />}
              <span>New Week</span>
            </button>
          </div>
          {archivedWeeks.length > 0 && (
            <button
              type="button"
              className="tt-goals-missed-btn"
              onClick={() => setArchiveModalOpen(true)}
            >
              <Archive size={14} />
              <span>Archived Weeks</span>
              <span className="tt-goals-missed-count">{archivedWeeks.length}</span>
            </button>
          )}
        </div>
      </section>

      {/* Week options */}
      {pageMenuOpen && activePage && (
        <ActionSheet
          title={activePage.title}
          subtitle={`${stats.done} of ${stats.total} goals done`}
          actions={[
            {
              label: 'Sync from Google Doc',
              icon: <Cloud size={18} />,
              onSelect: () => void onSyncFromDoc(),
            },
            {
              label: 'Add category',
              icon: <FolderPlus size={18} />,
              onSelect: () => setAddingCategory(true),
            },
            {
              label: 'Update from pasted goals',
              icon: <RefreshCw size={18} />,
              onSelect: () => openPaste({ kind: 'update', pageId: activePage.id }),
            },
            {
              label: 'Rename week',
              icon: <Pencil size={18} />,
              onSelect: () => {
                setRenameDraft(activePage.title);
                setRenaming(true);
              },
            },
            {
              label: 'Archive week',
              icon: <Archive size={18} />,
              onSelect: () => onSetArchived(activePage.id, true),
            },
            {
              label: 'Delete week',
              icon: <Trash2 size={18} />,
              danger: true,
              onSelect: () => setConfirmDeleteId(activePage.id),
            },
          ]}
          onClose={() => setPageMenuOpen(false)}
        />
      )}

      {confirmDeletePage && (
        <ActionSheet
          title={`Delete "${confirmDeletePage.title}"?`}
          subtitle="This can't be undone. Archive it instead to keep it."
          actions={[
            {
              label: 'Delete permanently',
              icon: <Trash2 size={18} />,
              danger: true,
              onSelect: () => onDeletePage(confirmDeletePage.id),
            },
          ]}
          onClose={() => setConfirmDeleteId(null)}
        />
      )}

      {scheduleGoal && (() => {
        const todayIso = getLocalDateIso();
        const dayOptions = Array.from({ length: 7 }, (_, offset) => {
          const dateIso = addDaysIso(todayIso, offset);
          const shortDate = formatShortDateHeader(dateIso);
          const shortLabel = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : shortDate;
          const fullLabel =
            offset === 0
              ? `Today · ${shortDate}`
              : offset === 1
              ? `Tomorrow · ${shortDate}`
              : shortDate;
          return {
            label: fullLabel,
            icon: <CalendarPlus size={18} />,
            onSelect: () => {
              onAddToDay(dateIso, scheduleGoal.title);
              const itemId = scheduleGoal.itemId;
              setAddedFeedback({ itemId, label: shortLabel });
              window.setTimeout(() => {
                setAddedFeedback((prev) => (prev?.itemId === itemId ? null : prev));
              }, 2600);
            },
          };
        });
        return (
          <ActionSheet
            title={scheduleGoal.title}
            subtitle="Add to Day Goals"
            actions={dayOptions}
            onClose={() => setScheduleGoal(null)}
          />
        );
      })()}

      {/* Archived weeks */}
      {archiveModalOpen && (
        <div
          className="tt-missed-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Archived weeks"
          onClick={(e) => {
            if (e.target === e.currentTarget) setArchiveModalOpen(false);
          }}
        >
          <div className="tt-missed-modal">
            <div className="tt-missed-modal-head">
              <div className="tt-missed-modal-title-wrap">
                <h2 className="tt-missed-modal-title">Archived Weeks</h2>
                <span className="tt-missed-modal-sub">
                  {archivedWeeks.length} {archivedWeeks.length === 1 ? 'week' : 'weeks'}
                </span>
              </div>
              <button
                type="button"
                className="tt-goal-icon-btn"
                onClick={() => setArchiveModalOpen(false)}
                aria-label="Close archived weeks"
              >
                <X size={18} />
              </button>
            </div>
            <div className="tt-missed-modal-body">
              {archivedWeeks.length === 0 ? (
                <div className="tt-missed-empty">No archived weeks.</div>
              ) : (
                <div className="tt-missed-date-items">
                  {archivedWeeks.map((p) => {
                    const { done, total } = countPage(p);
                    return (
                      <div key={p.id} className="tt-missed-item">
                        <div className="tt-missed-item-main">
                          <span className="tt-missed-item-text">{p.title}</span>
                          <div className="tt-missed-item-meta">
                            <span className="tt-missed-day-pill">
                              {done}/{total} done
                            </span>
                            <span className="tt-missed-day-pill">
                              {formatShortDate(p.createdAtMs)}
                            </span>
                          </div>
                        </div>
                        <div className="tt-missed-item-actions">
                          <button
                            type="button"
                            className="tt-missed-action-btn is-add"
                            onClick={() => {
                              onSetArchived(p.id, false);
                              setSelectedPageId(p.id);
                              if (archivedWeeks.length <= 1) setArchiveModalOpen(false);
                            }}
                          >
                            <ArchiveRestore size={13} />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            className="tt-missed-action-btn is-archive"
                            onClick={() => setConfirmDeleteId(p.id)}
                          >
                            <Trash2 size={13} />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Paste composer — same full-screen feel as Draft Notes */}
      {pasteMode && (
        <div
          className="tt-draft-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={pasteTargetTitle ? `Update ${pasteTargetTitle}` : 'New week goals'}
        >
          <div className="tt-draft-fullscreen-bar">
            <button type="button" className="tt-goal-cancel-btn" onClick={closePaste}>
              Cancel
            </button>
            <span className="tt-draft-fullscreen-title">
              {pasteTargetTitle ? `Update · ${pasteTargetTitle}` : 'New Week'}
            </span>
            <button
              type="button"
              className="tt-polish-btn"
              disabled={!pasteText.trim() || importing}
              onClick={() => void handleSubmitPaste()}
            >
              <Sparkles size={14} />
              <span>{importing ? 'Organizing...' : pasteTargetTitle ? 'Update' : 'Import'}</span>
            </button>
          </div>
          {importError && (
            <div className="tt-draft-fullscreen-err">
              <div className="tt-polish-error">{importError}</div>
            </div>
          )}
          <textarea
            aria-label="Paste week goals"
            className="tt-draft-fullscreen-textarea"
            value={pasteText}
            autoFocus
            placeholder={
              pasteTargetTitle
                ? 'Paste your updated week goals. Checkmarks on matching goals are kept.'
                : 'Paste your week goals from Google Docs. AI will organize them into categories with checkmarks.'
            }
            onChange={(e) => setPasteText(e.target.value)}
          />
        </div>
      )}
    </div>
  );
};
