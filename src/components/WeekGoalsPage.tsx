import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ActionSheet } from './ActionSheet';
import type { WeekGoalPage } from '../types/tracker';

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
  onUpsertPage: (input: UpsertWeekGoalPageInput) => string;
  onToggleItem: (pageId: string, categoryId: string, itemId: string) => void;
  onDeletePage: (pageId: string) => void;
  onRenamePage: (pageId: string, title: string) => void;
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

const SELECTED_WEEK_PAGE_KEY = 'timetrack_selected_week_page_v1';

const CATEGORY_ACCENTS = [
  { border: 'rgba(245, 158, 11, 0.32)', bg: 'rgba(245, 158, 11, 0.06)', dot: '#f59e0b', pillBg: 'rgba(245, 158, 11, 0.14)', pillText: '#fbbf24' },
  { border: 'rgba(96, 165, 250, 0.30)', bg: 'rgba(96, 165, 250, 0.06)', dot: '#60a5fa', pillBg: 'rgba(96, 165, 250, 0.14)', pillText: '#93c5fd' },
  { border: 'rgba(52, 211, 153, 0.30)', bg: 'rgba(52, 211, 153, 0.06)', dot: '#34d399', pillBg: 'rgba(52, 211, 153, 0.14)', pillText: '#6ee7b7' },
  { border: 'rgba(167, 139, 250, 0.30)', bg: 'rgba(167, 139, 250, 0.06)', dot: '#a78bfa', pillBg: 'rgba(167, 139, 250, 0.14)', pillText: '#c4b5fd' },
  { border: 'rgba(251, 113, 133, 0.30)', bg: 'rgba(251, 113, 133, 0.06)', dot: '#fb7185', pillBg: 'rgba(251, 113, 133, 0.14)', pillText: '#fda4af' },
  { border: 'rgba(45, 212, 191, 0.30)', bg: 'rgba(45, 212, 191, 0.06)', dot: '#2dd4bf', pillBg: 'rgba(45, 212, 191, 0.14)', pillText: '#5eead4' },
];

function formatUpdatedAt(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export const WeekGoalsPage: React.FC<WeekGoalsPageProps> = ({
  pages,
  onUpsertPage,
  onToggleItem,
  onDeletePage,
  onRenamePage,
}) => {
  const [selectedPageId, setSelectedPageId] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem(SELECTED_WEEK_PAGE_KEY);
      if (saved && pages.some((p) => p.id === saved)) return saved;
    } catch {
      /* ignore */
    }
    return pages[0]?.id ?? null;
  });

  // Import / Update panel state
  const [composerOpen, setComposerOpen] = useState<boolean>(pages.length === 0);
  const [targetPageId, setTargetPageId] = useState<string | undefined>(undefined);
  const [rawText, setRawText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Collapsed categories & expanded goal descriptions
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(() => new Set());
  const [collapsedGoals, setCollapsedGoals] = useState<Set<string>>(() => new Set());

  // Rename & ActionSheet menu
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  // Keep selectedPageId synced when pages change
  useEffect(() => {
    if (pages.length === 0) {
      setSelectedPageId(null);
      return;
    }
    if (!selectedPageId || !pages.some((p) => p.id === selectedPageId)) {
      setSelectedPageId(pages[0].id);
    }
  }, [pages, selectedPageId]);

  useEffect(() => {
    if (!selectedPageId) return;
    try {
      localStorage.setItem(SELECTED_WEEK_PAGE_KEY, selectedPageId);
    } catch {
      /* ignore */
    }
  }, [selectedPageId]);

  const activePage = useMemo(
    () => pages.find((p) => p.id === selectedPageId) ?? pages[0] ?? null,
    [pages, selectedPageId]
  );

  const stats = useMemo(() => {
    if (!activePage) return { done: 0, total: 0 };
    let done = 0;
    let total = 0;
    for (const cat of activePage.categories) {
      for (const item of cat.items) {
        total += 1;
        if (item.done) done += 1;
      }
    }
    return { done, total };
  }, [activePage]);

  const openNewImport = () => {
    setTargetPageId(undefined);
    setRawText('');
    setImportError(null);
    setComposerOpen(true);
  };

  const openReupload = () => {
    if (!activePage) {
      openNewImport();
      return;
    }
    setTargetPageId(activePage.id);
    setRawText('');
    setImportError(null);
    setComposerOpen(true);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importing) return;

    const cleanText = rawText.trim();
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
        id: targetPageId,
        title: data.page.title,
        categories: data.page.categories,
      });

      setSelectedPageId(nextId);
      setComposerOpen(false);
      setTargetPageId(undefined);
      setRawText('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import week goals.');
    } finally {
      setImporting(false);
    }
  };

  const toggleCategoryCollapse = (catId: string) => {
    setCollapsedCats((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const toggleGoalDetails = (goalId: string) => {
    setCollapsedGoals((prev) => {
      const next = new Set(prev);
      if (next.has(goalId)) next.delete(goalId);
      else next.add(goalId);
      return next;
    });
  };

  const commitRename = () => {
    if (activePage && renameDraft.trim()) {
      onRenamePage(activePage.id, renameDraft.trim());
    }
    setRenaming(false);
  };

  const targetPageForLabel = targetPageId
    ? pages.find((p) => p.id === targetPageId) ?? null
    : null;

  const canSubmit = Boolean(rawText.trim());

  return (
    <div className="tt-page wg-page">
      {/* Header */}
      <header className="wg-header">
        <div className="wg-header-top">
          <div className="wg-header-title-wrap">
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
                />
              </form>
            ) : (
              <h1 className="wg-title">
                {activePage ? activePage.title : 'Week Goals'}
              </h1>
            )}
            <div className="wg-subtitle">
              {activePage ? (
                <>
                  <span className="wg-progress-pill">
                    {stats.done}/{stats.total} done
                  </span>
                  <span className="wg-updated">
                    Updated {formatUpdatedAt(activePage.updatedAtMs)}
                  </span>
                </>
              ) : (
                <span>Paste your week goals to organize them with AI</span>
              )}
            </div>
          </div>

          <div className="wg-header-actions">
            {activePage && (
              <button
                type="button"
                className="wg-action-btn is-secondary"
                onClick={openReupload}
                title="Paste updated goals to refresh this week page"
              >
                <RefreshCw size={15} />
                <span>Update</span>
              </button>
            )}
            <button
              type="button"
              className="wg-action-btn is-primary"
              onClick={openNewImport}
              title="Import a new week goals page"
            >
              <Plus size={16} />
              <span>New</span>
            </button>
            {activePage && (
              <button
                type="button"
                className="wg-icon-btn"
                aria-label="Page options"
                onClick={() => setPageMenuOpen(true)}
              >
                <MoreHorizontal size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Page switcher pills */}
        {pages.length > 0 && (
          <div className="wg-page-pills" role="tablist" aria-label="Week goal pages">
            {pages.map((p) => {
              const isSelected = activePage?.id === p.id;
              let done = 0;
              let total = 0;
              for (const c of p.categories) {
                for (const it of c.items) {
                  total += 1;
                  if (it.done) done += 1;
                }
              }
              return (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`wg-page-pill ${isSelected ? 'is-active' : ''}`}
                  onClick={() => {
                    setSelectedPageId(p.id);
                    setRenaming(false);
                  }}
                >
                  <span className="wg-page-pill-title">{p.title}</span>
                  <span className="wg-page-pill-count">
                    {done}/{total}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* AI Import / Re-upload Card */}
      {composerOpen && (
        <section className="wg-import-card" aria-label="Import Week Goals">
          <div className="wg-import-head">
            <div className="wg-import-head-text">
              <div className="wg-import-badge">
                <Sparkles size={13} />
                <span>AI Week Import</span>
              </div>
              <h2 className="wg-import-title">
                {targetPageForLabel
                  ? `Update "${targetPageForLabel.title}"`
                  : 'Paste Week Goals'}
              </h2>
              <p className="wg-import-hint">
                {targetPageForLabel
                  ? 'Paste your updated week goals to refresh all categories and goals at once while keeping your checkmarks.'
                  : 'Copy and paste your week goals from Google Docs and AI will organize them into categories and checkmarks.'}
              </p>
            </div>
            {pages.length > 0 && (
              <button
                type="button"
                className="wg-icon-btn"
                aria-label="Close import panel"
                onClick={() => setComposerOpen(false)}
              >
                <X size={18} />
              </button>
            )}
          </div>

          <form className="wg-import-form" onSubmit={handleImportSubmit}>
            <textarea
              className="wg-paste-input"
              rows={8}
              placeholder="Paste your week goals here..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              disabled={importing}
            />

            {importError && <div className="wg-error">{importError}</div>}

            <div className="wg-import-footer">
              <button
                type="submit"
                className="wg-submit-btn"
                disabled={importing || !canSubmit}
              >
                <Sparkles size={16} />
                <span>
                  {importing
                    ? 'Organizing with AI...'
                    : targetPageForLabel
                    ? 'Update Week Goals'
                    : 'Import Week Goals'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Active Page Categories & Checkmarks */}
      {activePage ? (
        <div className="wg-categories">
          {activePage.categories.map((cat, idx) => {
            const accent = CATEGORY_ACCENTS[idx % CATEGORY_ACCENTS.length];
            const isCollapsed = collapsedCats.has(cat.id);
            const catDone = cat.items.filter((i) => i.done).length;
            const catTotal = cat.items.length;

            return (
              <section
                key={cat.id}
                className="wg-cat-card"
                style={{
                  borderColor: accent.border,
                  background: `linear-gradient(180deg, ${accent.bg} 0%, var(--d-surface) 100%)`,
                }}
              >
                <button
                  type="button"
                  className="wg-cat-header"
                  onClick={() => toggleCategoryCollapse(cat.id)}
                  aria-expanded={!isCollapsed}
                >
                  <div className="wg-cat-header-left">
                    <span
                      className="wg-cat-dot"
                      style={{ backgroundColor: accent.dot }}
                      aria-hidden="true"
                    />
                    <span className="wg-cat-name">{cat.name}</span>
                  </div>
                  <div className="wg-cat-header-right">
                    <span
                      className="wg-cat-count"
                      style={{
                        backgroundColor: accent.pillBg,
                        color: accent.pillText,
                      }}
                    >
                      {catDone}/{catTotal}
                    </span>
                    {isCollapsed ? (
                      <ChevronRight size={16} className="wg-cat-chev" />
                    ) : (
                      <ChevronDown size={16} className="wg-cat-chev" />
                    )}
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="wg-cat-body">
                    {cat.description && (
                      <p className="wg-cat-desc">{cat.description}</p>
                    )}

                    <ul className="wg-goal-list">
                      {cat.items.map((item) => {
                        const detailsHidden = collapsedGoals.has(item.id);
                        const hasDetails = Boolean(item.description || item.criteria);

                        return (
                          <li
                            key={item.id}
                            className={`wg-goal-item ${item.done ? 'is-done' : ''}`}
                          >
                            <div className="wg-goal-row">
                              <button
                                type="button"
                                className={`tt-goal-check wg-goal-check ${item.done ? 'is-checked' : ''}`}
                                aria-label={
                                  item.done
                                    ? `Mark "${item.title}" incomplete`
                                    : `Mark "${item.title}" complete`
                                }
                                onClick={() =>
                                  onToggleItem(activePage.id, cat.id, item.id)
                                }
                              >
                                {item.done && <Check size={13} strokeWidth={3} />}
                              </button>

                              <button
                                type="button"
                                className="wg-goal-content"
                                onClick={() => {
                                  if (hasDetails) toggleGoalDetails(item.id);
                                }}
                              >
                                <span className="wg-goal-title">{item.title}</span>
                                {hasDetails && !detailsHidden && (
                                  <div className="wg-goal-details">
                                    {item.description && (
                                      <p className="wg-goal-desc">{item.description}</p>
                                    )}
                                    {item.criteria && (
                                      <div className="wg-goal-criteria">
                                        <span className="wg-criteria-label">
                                          To achieve:
                                        </span>{' '}
                                        <span>{item.criteria}</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                                {hasDetails && detailsHidden && (
                                  <span className="wg-goal-collapsed-hint">
                                    Tap to show details
                                  </span>
                                )}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        !composerOpen && (
          <div className="wg-empty">
            <Flag size={28} className="wg-empty-icon" />
            <p className="wg-empty-title">No week goals yet</p>
            <p className="wg-empty-sub">
              Copy and paste your weekly goals and AI will turn them into
              organized checkmarks with descriptions.
            </p>
            <button
              type="button"
              className="wg-submit-btn"
              onClick={openNewImport}
            >
              <Sparkles size={16} />
              <span>Import Week Goals</span>
            </button>
          </div>
        )
      )}

      {/* Page Actions Sheet */}
      {pageMenuOpen && activePage && (
        <ActionSheet
          title={activePage.title}
          subtitle={`${stats.done} of ${stats.total} goals completed`}
          actions={[
            {
              label: 'Paste updated goals',
              icon: <RefreshCw size={16} />,
              onSelect: openReupload,
            },
            {
              label: 'Rename page',
              icon: <Pencil size={16} />,
              onSelect: () => {
                setRenameDraft(activePage.title);
                setRenaming(true);
              },
            },
            {
              label: 'Delete page',
              icon: <Trash2 size={16} />,
              danger: true,
              onSelect: () => {
                onDeletePage(activePage.id);
              },
            },
          ]}
          onClose={() => setPageMenuOpen(false)}
        />
      )}
    </div>
  );
};
