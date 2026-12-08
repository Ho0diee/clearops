import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  DollarSign,
  FolderPlus,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ActionSheet } from './ActionSheet';
import { AutoGrowInput } from './AutoGrowInput';
import type {
  ArchiveOutcome,
  IdeaItem,
  IdeaResponsibilityType,
} from '../types/ideaSchema';
import { addDaysIso, formatShortDateHeader, getLocalDateIso } from '../utils/time';

type IdeasData = { ideas: IdeaItem[]; projects: string[] };

interface IdeasPageProps {
  ideas: IdeaItem[];
  projects: string[];
  onUpdateIdeasData: (updater: (prev: IdeasData) => IdeasData) => void;
  onAddToDay: (dateIso: string, title: string) => void;
  onBack?: () => void;
}

const LEGACY_IMPORTED_KEY = 'timetrack_legacy_ideas_checked_v2';
const COLLAPSED_FOLDERS_KEY = 'timetrack_ideas_collapsed_folders_v1';
const EXPANDED_IDEAS_KEY = 'timetrack_ideas_expanded_v1';

// Same palette as Day Goals folders / Week categories
const FOLDER_THEMES = [
  { bg: 'rgba(245, 158, 11, 0.08)', border: 'rgba(245, 158, 11, 0.25)', accent: '#f59e0b', title: '#fbbf24' },
  { bg: 'rgba(56, 189, 248, 0.09)', border: 'rgba(56, 189, 248, 0.28)', accent: '#38bdf8', title: '#7dd3fc' },
  { bg: 'rgba(52, 211, 153, 0.08)', border: 'rgba(52, 211, 153, 0.25)', accent: '#10b981', title: '#6ee7b7' },
  { bg: 'rgba(167, 139, 250, 0.09)', border: 'rgba(167, 139, 250, 0.26)', accent: '#a78bfa', title: '#c4b5fd' },
  { bg: 'rgba(251, 113, 133, 0.08)', border: 'rgba(251, 113, 133, 0.25)', accent: '#fb7185', title: '#fda4af' },
  { bg: 'rgba(45, 212, 191, 0.08)', border: 'rgba(45, 212, 191, 0.25)', accent: '#2dd4bf', title: '#5eead4' },
  { bg: 'rgba(251, 146, 60, 0.08)', border: 'rgba(251, 146, 60, 0.25)', accent: '#fb923c', title: '#fdba74' },
];

const RESPONSIBILITY_OPTIONS: Array<{ id: IdeaResponsibilityType | undefined; label: string }> = [
  { id: undefined, label: 'None' },
  { id: 'paid', label: 'Paid' },
  { id: 'cost', label: 'Cost' },
  { id: 'time-saving', label: 'Time-saving' },
];

function loadSavedSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveSet(key: string, values: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(values).slice(-400)));
  } catch {
    /* ignore */
  }
}

function getNoteBody(item: IdeaItem): string {
  if (item.notes !== undefined) return item.notes;
  if (item.startingStep && item.startingStep !== 'Define concrete 15-minute opening action') {
    return item.startingStep;
  }
  return '';
}

function responsibilityLabel(item: IdeaItem): string | null {
  if (item.responsibilityType === 'paid') {
    return typeof item.earnedAmountDollars === 'number'
      ? `Paid · $${item.earnedAmountDollars.toLocaleString('en-US')}`
      : 'Paid';
  }
  if (item.responsibilityType === 'cost') return 'Cost';
  if (item.responsibilityType === 'time-saving') return 'Time-saving';
  return null;
}

function makeIdeaId(): string {
  return `idea_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

type Composer =
  | { kind: 'new'; folder: string }
  | { kind: 'edit'; ideaId: string }
  | null;

export const IdeasPage: React.FC<IdeasPageProps> = ({
  ideas,
  projects,
  onUpdateIdeasData,
  onAddToDay,
  onBack,
}) => {
  const folders = projects.length > 0 ? projects : ['Personal'];

  // One-time restore of legacy Ideas from the previous app's cloud backup
  const importTriedRef = useRef(false);
  useEffect(() => {
    if (importTriedRef.current) return;
    importTriedRef.current = true;
    if (ideas.length > 0 || projects.length > 0) return;
    try {
      if (localStorage.getItem(LEGACY_IMPORTED_KEY) === '1') return;
    } catch {
      /* ignore */
    }
    void fetch('/api/legacy-ideas')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; ideas?: IdeaItem[]; projects?: string[] } | null) => {
        try {
          localStorage.setItem(LEGACY_IMPORTED_KEY, '1');
        } catch {
          /* ignore */
        }
        onUpdateIdeasData((prev) => {
          if (prev.ideas.length > 0 || prev.projects.length > 0) return prev;
          if (data?.ok && ((data.ideas?.length ?? 0) > 0 || (data.projects?.length ?? 0) > 0)) {
            return {
              ideas: data.ideas || [],
              projects: data.projects && data.projects.length > 0 ? data.projects : ['Personal'],
            };
          }
          return { ...prev, projects: ['Personal'] };
        });
      })
      .catch(() => {
        /* offline */
      });
  }, [ideas.length, projects.length, onUpdateIdeasData]);

  const [query, setQuery] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() =>
    loadSavedSet(COLLAPSED_FOLDERS_KEY)
  );
  const [expandedIdeas, setExpandedIdeas] = useState<Set<string>>(() =>
    loadSavedSet(EXPANDED_IDEAS_KEY)
  );
  useEffect(() => saveSet(COLLAPSED_FOLDERS_KEY, collapsedFolders), [collapsedFolders]);
  useEffect(() => saveSet(EXPANDED_IDEAS_KEY, expandedIdeas), [expandedIdeas]);

  const [composer, setComposer] = useState<Composer>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [draftFolder, setDraftFolder] = useState('');

  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [folderMenu, setFolderMenu] = useState<string | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);
  const [ideaMenu, setIdeaMenu] = useState<IdeaItem | null>(null);
  const [archiveSheet, setArchiveSheet] = useState<IdeaItem | null>(null);
  const [scheduleIdea, setScheduleIdea] = useState<IdeaItem | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [flash, setFlash] = useState<{ id: string; label: string } | null>(null);

  const activeIdeas = useMemo(() => ideas.filter((i) => i.status !== 'completed'), [ideas]);
  const archivedIdeas = useMemo(
    () =>
      ideas
        .filter((i) => i.status === 'completed')
        .sort((a, b) => (b.archivedAt || '').localeCompare(a.archivedAt || '')),
    [ideas]
  );

  const q = query.trim().toLowerCase();
  const ideasByFolder = useMemo(() => {
    const map = new Map<string, IdeaItem[]>();
    for (const f of folders) map.set(f, []);
    for (const idea of activeIdeas) {
      if (q && !`${idea.title} ${getNoteBody(idea)}`.toLowerCase().includes(q)) continue;
      const key = map.has(idea.project) ? idea.project : folders[0];
      map.get(key)!.push(idea);
    }
    for (const list of map.values()) list.sort((a, b) => a.priorityRank - b.priorityRank);
    return map;
  }, [activeIdeas, folders, q]);

  // ---------- data helpers ----------
  const patchIdea = (id: string, patch: Partial<IdeaItem>) => {
    const nowIso = new Date().toISOString();
    onUpdateIdeasData((prev) => ({
      ...prev,
      ideas: prev.ideas.map((i) => (i.id === id ? { ...i, ...patch, updatedAt: nowIso } : i)),
    }));
  };

  const deleteIdea = (id: string) => {
    onUpdateIdeasData((prev) => ({ ...prev, ideas: prev.ideas.filter((i) => i.id !== id) }));
  };

  const archiveIdea = (id: string, outcome: ArchiveOutcome) => {
    patchIdea(id, {
      status: 'completed',
      archivedAt: new Date().toISOString(),
      archivedOutcome: outcome,
    });
  };

  const restoreIdea = (id: string) => {
    const nowIso = new Date().toISOString();
    onUpdateIdeasData((prev) => {
      const target = prev.ideas.find((i) => i.id === id);
      if (!target) return prev;
      const maxRank = prev.ideas
        .filter((i) => i.project === target.project && i.status !== 'completed')
        .reduce((m, i) => Math.max(m, i.priorityRank), 0);
      return {
        ...prev,
        ideas: prev.ideas.map((i) => {
          if (i.id !== id) return i;
          const copy: IdeaItem = { ...i, status: 'active', priorityRank: maxRank + 1, updatedAt: nowIso };
          delete copy.archivedAt;
          delete copy.archivedOutcome;
          return copy;
        }),
      };
    });
  };

  const moveIdea = (idea: IdeaItem, dir: -1 | 1) => {
    onUpdateIdeasData((prev) => {
      const siblings = prev.ideas
        .filter((i) => i.project === idea.project && i.status !== 'completed')
        .sort((a, b) => a.priorityRank - b.priorityRank);
      const idx = siblings.findIndex((i) => i.id === idea.id);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return prev;
      [siblings[idx], siblings[swapIdx]] = [siblings[swapIdx], siblings[idx]];
      const rank = new Map(siblings.map((s, i) => [s.id, i + 1]));
      return {
        ...prev,
        ideas: prev.ideas.map((i) => (rank.has(i.id) ? { ...i, priorityRank: rank.get(i.id)! } : i)),
      };
    });
  };

  const addFolder = () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    onUpdateIdeasData((prev) =>
      prev.projects.some((p) => p.toLowerCase() === clean.toLowerCase())
        ? prev
        : { ...prev, projects: [...(prev.projects.length ? prev.projects : ['Personal']), clean] }
    );
    setNewFolderName('');
    setAddingFolder(false);
  };

  const renameFolder = (oldName: string) => {
    const clean = renameDraft.trim();
    setRenamingFolder(null);
    if (!clean || clean === oldName) return;
    if (folders.some((p) => p !== oldName && p.toLowerCase() === clean.toLowerCase())) return;
    onUpdateIdeasData((prev) => ({
      projects: (prev.projects.length ? prev.projects : ['Personal']).map((p) =>
        p === oldName ? clean : p
      ),
      ideas: prev.ideas.map((i) => (i.project === oldName ? { ...i, project: clean } : i)),
    }));
  };

  const deleteFolder = (name: string) => {
    onUpdateIdeasData((prev) => {
      const remaining = (prev.projects.length ? prev.projects : ['Personal']).filter((p) => p !== name);
      const nextProjects = remaining.length > 0 ? remaining : ['Personal'];
      const fallback = nextProjects[0];
      return {
        projects: nextProjects,
        ideas: prev.ideas.map((i) => (i.project === name ? { ...i, project: fallback } : i)),
      };
    });
  };

  const moveFolder = (name: string, dir: -1 | 1) => {
    onUpdateIdeasData((prev) => {
      const list = [...(prev.projects.length ? prev.projects : ['Personal'])];
      const idx = list.indexOf(name);
      const swap = idx + dir;
      if (idx < 0 || swap < 0 || swap >= list.length) return prev;
      [list[idx], list[swap]] = [list[swap], list[idx]];
      return { ...prev, projects: list };
    });
  };

  // ---------- composer ----------
  const openNew = (folder: string) => {
    setComposer({ kind: 'new', folder });
    setDraftTitle('');
    setDraftNotes('');
    setDraftFolder(folder);
  };

  const openEdit = (idea: IdeaItem) => {
    setComposer({ kind: 'edit', ideaId: idea.id });
    setDraftTitle(idea.title);
    setDraftNotes(getNoteBody(idea));
    setDraftFolder(idea.project);
  };

  const saveComposer = () => {
    if (!composer) return;
    const title = draftTitle.trim();
    const notes = draftNotes.trim();
    if (!title && !notes) {
      setComposer(null);
      return;
    }
    const finalTitle = title || notes.split('\n')[0].slice(0, 80);
    const folder = draftFolder || folders[0];
    const nowIso = new Date().toISOString();

    if (composer.kind === 'new') {
      onUpdateIdeasData((prev) => {
        const rank =
          prev.ideas.filter((i) => i.project === folder && i.status !== 'completed').length + 1;
        const created: IdeaItem = {
          id: makeIdeaId(),
          project: folder,
          priorityRank: rank,
          title: finalTitle,
          startingStep: '',
          notes,
          isBottleneck: false,
          status: 'active',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const baseProjects = prev.projects.length ? prev.projects : ['Personal'];
        return {
          ideas: [...prev.ideas, created],
          projects: baseProjects.includes(folder) ? baseProjects : [...baseProjects, folder],
        };
      });
      setCollapsedFolders((prev) => {
        const next = new Set(prev);
        next.delete(folder);
        return next;
      });
    } else {
      const existing = ideas.find((i) => i.id === composer.ideaId);
      const movingFolder = existing && existing.project !== folder;
      onUpdateIdeasData((prev) => {
        const rank = movingFolder
          ? prev.ideas.filter((i) => i.project === folder && i.status !== 'completed').length + 1
          : undefined;
        return {
          ...prev,
          ideas: prev.ideas.map((i) =>
            i.id === composer.ideaId
              ? {
                  ...i,
                  title: finalTitle,
                  notes,
                  project: folder,
                  ...(rank ? { priorityRank: rank } : {}),
                  updatedAt: nowIso,
                }
              : i
          ),
        };
      });
    }
    setComposer(null);
  };

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) =>
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // ---------- render ----------
  const totalActive = activeIdeas.length;
  const bottleneckCount = activeIdeas.filter((i) => i.isBottleneck).length;

  return (
    <div className="tt-page tt-morning-page wg-page id-page">
      {onBack && (
        <div className="tt-subpage-back-row">
          <button type="button" className="tt-subpage-back-btn" onClick={onBack}>
            <ChevronLeft size={16} />
            <span>Day Goals</span>
          </button>
        </div>
      )}
      <div className="tt-goals-nav">
        <div className="tt-goals-date-btn" style={{ flex: 1 }}>
          <h1 className="tt-morning-date">Ideas</h1>
          <span className="tt-goals-date-sub">
            {totalActive} {totalActive === 1 ? 'idea' : 'ideas'} · {folders.length}{' '}
            {folders.length === 1 ? 'folder' : 'folders'}
            {bottleneckCount > 0 ? ` · ${bottleneckCount} bottleneck${bottleneckCount === 1 ? '' : 's'}` : ''}
          </span>
        </div>
      </div>

      <div className="id-search">
        <Search size={15} className="id-search-icon" />
        <input
          type="search"
          className="id-search-input"
          placeholder="Search ideas"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" className="id-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
            <X size={14} />
          </button>
        )}
      </div>

      <section className="tt-goals-card" aria-label="Ideas">
        <div className="tt-goals-main">
          <div className="tt-goals-card-head">
            <span className="tt-goals-card-title">Folders</span>
            <span className="tt-goals-counter">{totalActive} open</span>
          </div>

          <div className="tt-goals-list">
            {folders.map((folder, idx) => {
              const theme = FOLDER_THEMES[idx % FOLDER_THEMES.length];
              const list = ideasByFolder.get(folder) || [];
              if (q && list.length === 0) return null;
              const isCollapsed = !q && collapsedFolders.has(folder);
              const isRenaming = renamingFolder === folder;

              return (
                <div
                  key={folder}
                  className="tt-goal-group"
                  style={{ backgroundColor: theme.bg, borderColor: theme.border, borderLeftColor: theme.accent }}
                >
                  <div className="tt-goal-group-head">
                    {isRenaming ? (
                      <form
                        className="tt-goal-group-rename-row"
                        style={{ width: '100%' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          renameFolder(folder);
                        }}
                      >
                        <input
                          type="text"
                          className="tt-goal-group-rename-input"
                          value={renameDraft}
                          autoFocus
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => renameFolder(folder)}
                          aria-label="Rename folder"
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="tt-goal-group-toggle"
                          style={{ color: theme.title }}
                          onClick={() => toggleSet(setCollapsedFolders, folder)}
                          aria-expanded={!isCollapsed}
                        >
                          {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                          <span className="tt-goal-group-title" style={{ color: theme.title }}>
                            {folder}
                          </span>
                          <span className="tt-goal-group-count">{list.length}</span>
                        </button>
                        <button
                          type="button"
                          className="tt-goal-icon-btn id-folder-more"
                          aria-label={`${folder} options`}
                          onClick={() => setFolderMenu(folder)}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </>
                    )}
                  </div>

                  {!isCollapsed && (
                    <div className="tt-goal-group-items">
                      {list.map((idea, i) => {
                        const isOpen = expandedIdeas.has(idea.id);
                        const body = getNoteBody(idea).trim();
                        const tag = responsibilityLabel(idea);
                        return (
                          <div key={idea.id} className="tt-goal-item id-item">
                            <div className="tt-goal-row">
                              <span className="id-rank" style={{ color: theme.title }}>
                                {i + 1}
                              </span>
                              <div className="tt-goal-content">
                                <button
                                  type="button"
                                  className="tt-goal-text-btn"
                                  onClick={() => toggleSet(setExpandedIdeas, idea.id)}
                                  aria-expanded={isOpen}
                                >
                                  <span className="tt-goal-text">{idea.title || 'Untitled idea'}</span>
                                </button>
                                {(idea.isBottleneck || tag) && (
                                  <div className="tt-goal-badges">
                                    {idea.isBottleneck && (
                                      <span className="id-badge is-bottleneck">
                                        <Lock size={10} />
                                        <span>{idea.blocksBelow ? 'Blocks below' : 'Bottleneck'}</span>
                                      </span>
                                    )}
                                    {tag && (
                                      <span className="id-badge">
                                        <DollarSign size={10} />
                                        <span>{tag}</span>
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="tt-goal-actions">
                                <button
                                  type="button"
                                  className={`tt-goal-icon-btn ${isOpen ? 'is-active' : ''}`}
                                  onClick={() => toggleSet(setExpandedIdeas, idea.id)}
                                  aria-label={isOpen ? 'Hide details' : 'Show details'}
                                >
                                  <ChevronDown size={16} className={`wg-expand-chev ${isOpen ? 'is-open' : ''}`} />
                                </button>
                              </div>
                            </div>

                            {isOpen && (
                              <div className="wg-goal-details">
                                {body ? (
                                  <p className="wg-goal-desc">{body}</p>
                                ) : (
                                  <p className="wg-goal-desc wg-goal-empty-desc">No notes yet.</p>
                                )}
                                <div className="wg-goal-detail-actions id-detail-actions">
                                  <button
                                    type="button"
                                    className="wg-detail-btn is-accent"
                                    onClick={() => setScheduleIdea(idea)}
                                  >
                                    {flash?.id === idea.id ? (
                                      <>
                                        <Check size={12} />
                                        <span>Added · {flash.label}</span>
                                      </>
                                    ) : (
                                      <>
                                        <CalendarPlus size={12} />
                                        <span>Add to Day</span>
                                      </>
                                    )}
                                  </button>
                                  <button type="button" className="wg-detail-btn" onClick={() => openEdit(idea)}>
                                    <Pencil size={12} />
                                    <span>Edit</span>
                                  </button>
                                  <button type="button" className="wg-detail-btn" onClick={() => setArchiveSheet(idea)}>
                                    <Archive size={12} />
                                    <span>Archive</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="wg-detail-btn"
                                    onClick={() => setIdeaMenu(idea)}
                                    aria-label="More options"
                                  >
                                    <MoreHorizontal size={12} />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {!q && (
                        <button type="button" className="wg-add-in-cat-btn" onClick={() => openNew(folder)}>
                          <Plus size={13} />
                          <span>Add idea</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {q && activeIdeas.every((i) => !`${i.title} ${getNoteBody(i)}`.toLowerCase().includes(q)) && (
              <div className="tt-goals-empty">No ideas match “{query}”.</div>
            )}

            {addingFolder && (
              <form
                className="wg-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  addFolder();
                }}
              >
                <input
                  type="text"
                  className="wg-inline-input"
                  placeholder="Folder name"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  autoFocus
                />
                <div className="wg-inline-form-actions">
                  <button
                    type="button"
                    className="tt-goal-cancel-btn"
                    onClick={() => {
                      setAddingFolder(false);
                      setNewFolderName('');
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="tt-polish-btn" disabled={!newFolderName.trim()}>
                    <FolderPlus size={14} />
                    <span>Add Folder</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <div className="tt-goals-footer">
          <div className="tt-goals-action-row">
            <button type="button" className="tt-goals-action-btn is-draft" onClick={() => openNew(folders[0])}>
              <Plus size={15} />
              <span>New Idea</span>
            </button>
            <button type="button" className="tt-goals-action-btn" onClick={() => setAddingFolder(true)}>
              <FolderPlus size={15} />
              <span>New Folder</span>
            </button>
          </div>
          {archivedIdeas.length > 0 && (
            <button type="button" className="tt-goals-missed-btn" onClick={() => setArchiveOpen(true)}>
              <Archive size={14} />
              <span>Archived Ideas</span>
              <span className="tt-goals-missed-count">{archivedIdeas.length}</span>
            </button>
          )}
        </div>
      </section>

      {/* Folder options */}
      {folderMenu && (
        <ActionSheet
          title={folderMenu}
          subtitle="Folder"
          actions={[
            {
              label: 'Add idea here',
              icon: <Plus size={18} />,
              onSelect: () => openNew(folderMenu),
            },
            {
              label: 'Rename folder',
              icon: <Pencil size={18} />,
              onSelect: () => {
                setRenameDraft(folderMenu);
                setRenamingFolder(folderMenu);
              },
            },
            ...(folders.indexOf(folderMenu) > 0
              ? [{ label: 'Move folder up', icon: <ArrowUp size={18} />, onSelect: () => moveFolder(folderMenu, -1) }]
              : []),
            ...(folders.indexOf(folderMenu) < folders.length - 1
              ? [{ label: 'Move folder down', icon: <ArrowDown size={18} />, onSelect: () => moveFolder(folderMenu, 1) }]
              : []),
            ...(folders.length > 1
              ? [
                  {
                    label: 'Delete folder',
                    icon: <Trash2 size={18} />,
                    danger: true,
                    onSelect: () => setConfirmDeleteFolder(folderMenu),
                  },
                ]
              : []),
          ]}
          onClose={() => setFolderMenu(null)}
        />
      )}

      {confirmDeleteFolder && (
        <ActionSheet
          title={`Delete "${confirmDeleteFolder}"?`}
          subtitle={`Its ideas move to "${folders.find((f) => f !== confirmDeleteFolder) || 'Personal'}"`}
          actions={[
            {
              label: 'Delete folder',
              icon: <Trash2 size={18} />,
              danger: true,
              onSelect: () => deleteFolder(confirmDeleteFolder),
            },
          ]}
          onClose={() => setConfirmDeleteFolder(null)}
        />
      )}

      {/* Idea more options */}
      {ideaMenu && (() => {
        const siblings = ideasByFolder.get(ideaMenu.project) || [];
        const pos = siblings.findIndex((s) => s.id === ideaMenu.id);
        return (
          <ActionSheet
            title={ideaMenu.title || 'Idea'}
            subtitle={ideaMenu.project}
            actions={[
              ...(pos > 0
                ? [{ label: 'Move up (higher priority)', icon: <ArrowUp size={18} />, onSelect: () => moveIdea(ideaMenu, -1) }]
                : []),
              ...(pos >= 0 && pos < siblings.length - 1
                ? [{ label: 'Move down', icon: <ArrowDown size={18} />, onSelect: () => moveIdea(ideaMenu, 1) }]
                : []),
              {
                label: ideaMenu.isBottleneck ? 'Remove bottleneck' : 'Mark as bottleneck',
                icon: <Lock size={18} />,
                onSelect: () =>
                  patchIdea(ideaMenu.id, {
                    isBottleneck: !ideaMenu.isBottleneck,
                    blocksBelow: ideaMenu.isBottleneck ? false : ideaMenu.blocksBelow,
                  }),
              },
              ...(ideaMenu.isBottleneck
                ? [
                    {
                      label: ideaMenu.blocksBelow ? 'Stop blocking ideas below' : 'Block ideas below it',
                      icon: <Lock size={18} />,
                      onSelect: () => patchIdea(ideaMenu.id, { blocksBelow: !ideaMenu.blocksBelow }),
                    },
                  ]
                : []),
              ...RESPONSIBILITY_OPTIONS.filter((o) => o.id !== ideaMenu.responsibilityType).map((o) => ({
                label: o.id ? `Tag as ${o.label}` : 'Remove tag',
                icon: <DollarSign size={18} />,
                onSelect: () => patchIdea(ideaMenu.id, { responsibilityType: o.id }),
              })),
              {
                label: 'Delete idea',
                icon: <Trash2 size={18} />,
                danger: true,
                onSelect: () => deleteIdea(ideaMenu.id),
              },
            ]}
            onClose={() => setIdeaMenu(null)}
          />
        );
      })()}

      {archiveSheet && (
        <ActionSheet
          title={archiveSheet.title || 'Idea'}
          subtitle="Archive idea"
          actions={[
            {
              label: 'Archive as complete',
              icon: <Check size={18} />,
              onSelect: () => archiveIdea(archiveSheet.id, 'completed'),
            },
            {
              label: 'Archive as not complete',
              icon: <Archive size={18} />,
              onSelect: () => archiveIdea(archiveSheet.id, 'not-completed'),
            },
          ]}
          onClose={() => setArchiveSheet(null)}
        />
      )}

      {scheduleIdea && (() => {
        const todayIso = getLocalDateIso();
        return (
          <ActionSheet
            title={scheduleIdea.title || 'Idea'}
            subtitle="Add to Day Goals"
            actions={Array.from({ length: 7 }, (_, offset) => {
              const dateIso = addDaysIso(todayIso, offset);
              const short = formatShortDateHeader(dateIso);
              const label = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : short;
              return {
                label: offset <= 1 ? `${label} · ${short}` : short,
                icon: <CalendarPlus size={18} />,
                onSelect: () => {
                  onAddToDay(dateIso, scheduleIdea.title || getNoteBody(scheduleIdea).split('\n')[0]);
                  const id = scheduleIdea.id;
                  setFlash({ id, label });
                  window.setTimeout(() => setFlash((p) => (p?.id === id ? null : p)), 2600);
                },
              };
            })}
            onClose={() => setScheduleIdea(null)}
          />
        );
      })()}

      {/* Archived ideas */}
      {archiveOpen && (
        <div
          className="tt-missed-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Archived ideas"
          onClick={(e) => {
            if (e.target === e.currentTarget) setArchiveOpen(false);
          }}
        >
          <div className="tt-missed-modal">
            <div className="tt-missed-modal-head">
              <div className="tt-missed-modal-title-wrap">
                <h2 className="tt-missed-modal-title">Archived Ideas</h2>
                <span className="tt-missed-modal-sub">{archivedIdeas.length} archived</span>
              </div>
              <button
                type="button"
                className="tt-goal-icon-btn"
                onClick={() => setArchiveOpen(false)}
                aria-label="Close archived ideas"
              >
                <X size={18} />
              </button>
            </div>
            <div className="tt-missed-modal-body">
              {archivedIdeas.length === 0 ? (
                <div className="tt-missed-empty">No archived ideas.</div>
              ) : (
                <div className="tt-missed-date-items">
                  {archivedIdeas.map((idea) => (
                    <div key={idea.id} className="tt-missed-item">
                      <div className="tt-missed-item-main">
                        <span className="tt-missed-item-text">{idea.title || 'Untitled idea'}</span>
                        <div className="tt-missed-item-meta">
                          <span className="tt-missed-day-pill">{idea.project}</span>
                          <span className="tt-missed-day-pill">
                            {idea.archivedOutcome === 'not-completed' ? 'Not complete' : 'Complete'}
                          </span>
                        </div>
                      </div>
                      <div className="tt-missed-item-actions">
                        <button
                          type="button"
                          className="tt-missed-action-btn is-add"
                          onClick={() => restoreIdea(idea.id)}
                        >
                          <ArchiveRestore size={13} />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          className="tt-missed-action-btn is-archive"
                          onClick={() => deleteIdea(idea.id)}
                        >
                          <Trash2 size={13} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-screen note composer — same feel as Draft Notes */}
      {composer && (
        <div className="tt-draft-fullscreen" role="dialog" aria-modal="true" aria-label="Idea note">
          <div className="tt-draft-fullscreen-bar">
            <button type="button" className="tt-goal-cancel-btn" onClick={() => setComposer(null)}>
              Cancel
            </button>
            <span className="tt-draft-fullscreen-title">
              {composer.kind === 'new' ? 'New Idea' : 'Edit Idea'}
            </span>
            <button
              type="button"
              className="tt-polish-btn"
              disabled={!draftTitle.trim() && !draftNotes.trim()}
              onClick={saveComposer}
            >
              <Check size={14} />
              <span>Save</span>
            </button>
          </div>
          <div className="id-composer-meta">
            <div className="id-folder-chips" role="radiogroup" aria-label="Folder">
              {folders.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={draftFolder === f}
                  className={`id-folder-chip ${draftFolder === f ? 'is-active' : ''}`}
                  onClick={() => setDraftFolder(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            <AutoGrowInput
              className="id-composer-title"
              placeholder="Title"
              value={draftTitle}
              onChange={setDraftTitle}
              autoFocus={composer.kind === 'new'}
            />
          </div>
          <textarea
            aria-label="Idea notes"
            className="tt-draft-fullscreen-textarea"
            value={draftNotes}
            placeholder="Just throw it down — thoughts, steps, links, anything."
            onChange={(e) => setDraftNotes(e.target.value)}
          />
        </div>
      )}
    </div>
  );
};
