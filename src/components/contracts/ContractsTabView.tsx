import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ReactDOM from 'react-dom';
import {
  FileText,
  MoreHorizontal,
  Edit2,
  Copy,
  Trash2,
  ChevronDown,
  ChevronRight,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import type { ContractTemplate, TrashEntityType } from '../../types';
import {
  compareTemplateVersions,
  buildContractTemplateTree,
  sortContractTemplateBranches,
  type ContractTemplateSortKey,
  type ContractTemplateSortState
} from '../../utils/contractUtils';
import { useAuth } from '../../context/AuthContext';
import { getAuthHeaders } from '../../utils/authHeaders';
import ConfirmModal from '../common/ConfirmModal';

const COLLAPSED_STORAGE_KEY = 'contracts_collapsed_groups';

interface ContractsTabViewProps {
  searchQuery: string;
  refreshTick: number;
  onClearSearch: () => void;
  onOpenBuilder: (templateId?: string, version?: string) => void;
  onTrashChanged?: () => void;
  onToast: (toast: {
    message: string;
    type: 'success' | 'error';
    undoItem?: { entityType: TrashEntityType; id: string; version?: string };
  }) => void;
}

interface GroupedTemplateNode {
  templateId: string;
  parentTemplateId: string | null;
  sortOrder: number;
  title: string;
  latestUpdatedMs: number;
  versions: ContractTemplate[];
  activeRow: ContractTemplate;
}

interface MenuState {
  key: string;
  template: ContractTemplate;
  hasChildren: boolean;
  top: number;
  right: number;
  openUpward: boolean;
}

const SWR_TEMPLATES_LIST_KEY = 'swr_contract_templates_list';

/**
 * 2-level editorial tree data sheet for Contract Templates (Parent Contract -> Appendix / Acceptance Minutes),
 * matching the Processes tree layout in Dashboard.tsx.
 */
export default function ContractsTabView({
  searchQuery,
  refreshTick,
  onClearSearch,
  onOpenBuilder,
  onTrashChanged,
  onToast
}: ContractsTabViewProps) {
  const { currentUser, hasPermission } = useAuth();
  const canEdit = hasPermission('design_contracts');

  const initialCachedTemplates = useMemo<ContractTemplate[] | null>(() => {
    try {
      const raw = sessionStorage.getItem(SWR_TEMPLATES_LIST_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }, []);

  const [templates, setTemplates] = useState<ContractTemplate[]>(() => initialCachedTemplates ?? []);
  const hasLoadedOnceRef = useRef<boolean>(Boolean(initialCachedTemplates));
  const [loading, setLoading] = useState<boolean>(() => !initialCachedTemplates);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedVersions, setSelectedVersions] = useState<Record<string, string>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(COLLAPSED_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [actionMenu, setActionMenu] = useState<MenuState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ tpl: ContractTemplate; hasChildren: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [sortState, setSortState] = useState<ContractTemplateSortState | null>(null);

  const handleToggleSort = (key: ContractTemplateSortKey) => {
    setSortState(prev => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };

  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const fetchTemplates = useCallback(async () => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true);
      }
      setFetchError(null);
      const res = await fetch('/api/contracts/templates?fields=list');
      if (!res.ok) {
        throw new Error(
          res.status === 404
            ? 'Contracts API route not found (404). Please restart the backend server (npm run dev).'
            : `Failed to load templates (HTTP ${res.status})`
        );
      }
      const data: ContractTemplate[] = await res.json();
      const safeTemplates = Array.isArray(data) ? data : [];
      setTemplates(safeTemplates);
      hasLoadedOnceRef.current = true;
      try {
        sessionStorage.setItem(SWR_TEMPLATES_LIST_KEY, JSON.stringify(safeTemplates));
      } catch {
        // ignore storage quota
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load templates';
      if (!hasLoadedOnceRef.current) {
        setFetchError(msg);
      }
      onToastRef.current({ message: msg, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates, refreshTick]);

  useEffect(() => {
    if (!actionMenu) return;
    const dismiss = () => setActionMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('click', dismiss);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [actionMenu]);

  const toggleGroup = (templateId: string) => {
    setCollapsedGroups(prev => {
      const next = { ...prev, [templateId]: !prev[templateId] };
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  const toggleAllGroups = (keys: string[], collapse: boolean) => {
    setCollapsedGroups(prev => {
      const next = { ...prev };
      keys.forEach(k => { next[k] = collapse; });
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Group versions per templateId
  const groupedTemplates = useMemo<GroupedTemplateNode[]>(() => {
    const map = new Map<string, ContractTemplate[]>();
    for (const t of templates) {
      if (!map.has(t.templateId)) map.set(t.templateId, []);
      map.get(t.templateId)!.push(t);
    }
    const groups: GroupedTemplateNode[] = [];
    for (const [templateId, rows] of map.entries()) {
      const sorted = [...rows].sort((a, b) => {
        const rank = (s: string) => (s === 'DRAFT' ? 0 : s === 'ACTIVE' ? 1 : 2);
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        const vDiff = compareTemplateVersions(a.version, b.version);
        if (vDiff !== 0) return vDiff;
        return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
      });
      const chosenVersion = selectedVersions[templateId];
      const activeRow = (chosenVersion && sorted.find(r => r.version === chosenVersion)) || sorted[0];
      const latestUpdatedMs = rows.reduce((max, r) => {
        const ts = new Date(r.updatedAt || r.createdAt || 0).getTime();
        return Number.isFinite(ts) && ts > max ? ts : max;
      }, 0);
      groups.push({
        templateId,
        parentTemplateId: activeRow.parentTemplateId || null,
        sortOrder: activeRow.sortOrder ?? 0,
        title: activeRow.name || '',
        latestUpdatedMs,
        versions: sorted,
        activeRow
      });
    }
    return groups;
  }, [templates, selectedVersions]);

  const fullTree = useMemo(
    () => sortContractTemplateBranches(buildContractTemplateTree(groupedTemplates), sortState),
    [groupedTemplates, sortState]
  );

  const visibleBranches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchesNode = (n: GroupedTemplateNode) => {
      const t = n.activeRow;
      const slotNames = (t.masterSlots || []).map(s => s.label).join(' ').toLowerCase();
      return (
        t.templateId.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        slotNames.includes(q)
      );
    };

    if (!q) {
      return fullTree.map(b => ({
        parent: b.parent,
        children: b.children,
        isExpanded: b.children.length > 0 && !collapsedGroups[b.parent.templateId]
      }));
    }

    const filtered: Array<{ parent: GroupedTemplateNode; children: GroupedTemplateNode[]; isExpanded: boolean }> = [];
    for (const b of fullTree) {
      const parentMatches = matchesNode(b.parent);
      const matchingChildren = b.children.filter(matchesNode);
      if (parentMatches || matchingChildren.length > 0) {
        const shownChildren = parentMatches ? b.children : matchingChildren;
        filtered.push({
          parent: b.parent,
          children: shownChildren,
          isExpanded: shownChildren.length > 0
        });
      }
    }
    return filtered;
  }, [fullTree, searchQuery, collapsedGroups]);

  const handleDuplicate = async (tpl: ContractTemplate) => {
    try {
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(tpl.templateId)}/duplicate`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ createdBy: currentUser?.full_name || currentUser?.username || null })
      });
      if (!res.ok) throw new Error('Duplicate failed');
      await fetchTemplates();
      onToast({ message: `Duplicated "${tpl.name}".`, type: 'success' });
    } catch (err) {
      onToast({ message: err instanceof Error ? err.message : 'Unable to duplicate template', type: 'error' });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      const deletedBy = currentUser?.full_name || currentUser?.username || null;
      const res = await fetch(`/api/contracts/templates/${encodeURIComponent(deleteTarget.tpl.templateId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ deletedBy })
      });
      if (!res.ok) throw new Error('Delete failed');
      const deleted = deleteTarget.tpl;
      setDeleteTarget(null);
      await fetchTemplates();
      onTrashChanged?.();
      onToast({
        message: `Moved "${deleted.name}" to Trash.`,
        type: 'success',
        undoItem: { entityType: 'contract_template', id: deleted.templateId }
      });
    } catch (err) {
      onToast({ message: err instanceof Error ? err.message : 'Unable to delete template', type: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const renderVersionCell = (grp: GroupedTemplateNode) => {
    const tpl = grp.activeRow;
    const isDraft = (tpl.status || 'DRAFT').toUpperCase() === 'DRAFT';
    const isArchived = (tpl.status || '').toUpperCase() === 'ARCHIVED';
    return (
      <div
        title={isDraft ? 'Draft' : undefined}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}
      >
        {grp.versions.length > 1 ? (
          <select
            value={tpl.version}
            onChange={(e) => setSelectedVersions(prev => ({ ...prev, [tpl.templateId]: e.target.value }))}
            style={{ width: 'auto', border: 'none', background: 'transparent', padding: 0, fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-secondary)', cursor: 'pointer', boxShadow: 'none' }}
          >
            {grp.versions.map(v => {
              const suffix = v.status === 'ARCHIVED' ? ' (Archived)' : '';
              return (
                <option key={v.version} value={v.version}>{v.version}{suffix}</option>
              );
            })}
          </select>
        ) : (
          <span>{tpl.version}</span>
        )}
        {isDraft && (
          <span
            aria-label="Draft"
            style={{
              width: '6px', height: '6px', borderRadius: '50%',
              border: '1.5px solid var(--warning)', opacity: 0.6,
              background: 'transparent', boxSizing: 'border-box', flexShrink: 0
            }}
          />
        )}
        {isArchived && grp.versions.length === 1 && (
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Archived</span>
        )}
      </div>
    );
  };

  const renderMoreTrigger = (tpl: ContractTemplate, hasChildren: boolean, subtleOnSubrow = false) => {
    if (!canEdit) return null;
    const menuKey = `ct_${tpl.templateId}_${tpl.version}`;
    const isMenuOpen = actionMenu?.key === menuKey;
    return (
      <button
        type="button"
        title="More"
        className={`dashboard-more-trigger ${isMenuOpen ? 'is-open' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          if (isMenuOpen) {
            setActionMenu(null);
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const openUpward = window.innerHeight - rect.bottom < 210;
          setActionMenu({
            key: menuKey,
            template: tpl,
            hasChildren,
            top: openUpward ? rect.top - 6 : rect.bottom + 6,
            right: Math.max(8, window.innerWidth - rect.right),
            openUpward
          });
        }}
        style={{
          width: '28px', height: '28px', borderRadius: '6px', border: 'none',
          background: isMenuOpen ? (subtleOnSubrow ? '#e2e8f0' : '#f1f5f9') : 'transparent',
          color: isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', margin: 0, padding: 0
        }}
        onMouseEnter={e => { e.currentTarget.style.background = subtleOnSubrow ? '#e2e8f0' : '#f1f5f9'; e.currentTarget.style.color = 'var(--text-primary)'; }}
        onMouseLeave={e => {
          e.currentTarget.style.background = isMenuOpen ? (subtleOnSubrow ? '#e2e8f0' : '#f1f5f9') : 'transparent';
          e.currentTarget.style.color = isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)';
        }}
      >
        <MoreHorizontal size={15} />
      </button>
    );
  };

  if (loading) {
    return (
      <div className="paper-card" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)', marginBottom: 0 }}>
        Loading templates...
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="paper-card" style={{ padding: '2.5rem', textAlign: 'center', marginBottom: 0 }}>
        <p style={{ color: 'var(--danger)', fontWeight: 600, margin: '0 0 1rem' }}>{fetchError}</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={fetchTemplates} style={{ margin: 0 }}>
          Retry
        </button>
      </div>
    );
  }

  if (visibleBranches.length === 0) {
    return (
      <div
        className="paper-card"
        style={{ padding: 0, overflow: 'hidden', borderRadius: '8px', border: '1px solid var(--neutral-border)', marginBottom: 0 }}
      >
        <div style={{ textAlign: 'center', padding: '4rem 1.5rem' }}>
          <FileText size={32} style={{ color: 'var(--text-muted)', marginBottom: '0.65rem', opacity: 0.45 }} />
          <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
            {searchQuery ? 'No matching templates' : 'No templates yet'}
          </div>
          {searchQuery ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClearSearch} style={{ margin: 0 }}>
              Clear
            </button>
          ) : (
            canEdit && (
              <button
                type="button"
                className="empty-state-action-link"
                onClick={() => onOpenBuilder()}
              >
                <FileText size={14} />
                <span>Upload .docx</span>
              </button>
            )
          )}
        </div>
      </div>
    );
  }

  const expandableKeys = !searchQuery.trim()
    ? fullTree.filter(b => b.children.length > 0).map(b => b.parent.templateId)
    : [];
  const hasAnyExpandable = visibleBranches.some(b => b.children.length > 0);
  const allExpandableCollapsed =
    expandableKeys.length > 0 && expandableKeys.every(k => Boolean(collapsedGroups[k]));

  return (
    <>
      <div
        className="paper-card"
        style={{ padding: 0, overflow: 'hidden', borderRadius: '8px', border: '1px solid var(--neutral-border)', marginBottom: 0 }}
      >
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                <th
                  aria-sort={sortState?.key === 'id' ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  style={{ padding: `0.6rem 0.5rem 0.6rem ${hasAnyExpandable ? '0.75rem' : '1rem'}`, textAlign: 'left', fontWeight: 600, width: '15%' }}
                >
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                    {hasAnyExpandable && (
                      expandableKeys.length > 0 ? (
                        <button
                          type="button"
                          title={allExpandableCollapsed ? 'Expand all' : 'Collapse all'}
                          onClick={() => toggleAllGroups(expandableKeys, !allExpandableCollapsed)}
                          style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            width: '18px', height: '18px', padding: 0, margin: 0,
                            border: 'none', borderRadius: '4px', background: 'transparent',
                            color: 'var(--text-muted)', cursor: 'pointer'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#e2e8f0'; e.currentTarget.style.color = 'var(--text-primary)'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                        >
                          {allExpandableCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                        </button>
                      ) : (
                        <span style={{ width: '18px', display: 'inline-block', flexShrink: 0 }} />
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => handleToggleSort('id')}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        padding: 0,
                        margin: 0,
                        border: 'none',
                        background: 'transparent',
                        font: 'inherit',
                        fontWeight: 600,
                        color: sortState?.key === 'id' ? 'var(--text-primary)' : 'inherit',
                        cursor: 'pointer'
                      }}
                      onMouseEnter={e => {
                        if (sortState?.key !== 'id') e.currentTarget.style.color = 'var(--text-primary)';
                      }}
                      onMouseLeave={e => {
                        if (sortState?.key !== 'id') e.currentTarget.style.color = 'inherit';
                      }}
                    >
                      <span>ID</span>
                      {sortState?.key === 'id' && (
                        sortState.dir === 'asc'
                          ? <ArrowUp size={12} style={{ color: 'var(--primary)' }} />
                          : <ArrowDown size={12} style={{ color: 'var(--primary)' }} />
                      )}
                    </button>
                  </div>
                </th>
                <th
                  aria-sort={sortState?.key === 'title' ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '43%' }}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('title')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      padding: 0,
                      margin: 0,
                      border: 'none',
                      background: 'transparent',
                      font: 'inherit',
                      fontWeight: 600,
                      color: sortState?.key === 'title' ? 'var(--text-primary)' : 'inherit',
                      cursor: 'pointer'
                    }}
                    onMouseEnter={e => {
                      if (sortState?.key !== 'title') e.currentTarget.style.color = 'var(--text-primary)';
                    }}
                    onMouseLeave={e => {
                      if (sortState?.key !== 'title') e.currentTarget.style.color = 'inherit';
                    }}
                  >
                    <span>Title</span>
                    {sortState?.key === 'title' && (
                      sortState.dir === 'asc'
                        ? <ArrowUp size={12} style={{ color: 'var(--primary)' }} />
                        : <ArrowDown size={12} style={{ color: 'var(--primary)' }} />
                    )}
                  </button>
                </th>
                <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '19%' }}>Master Data</th>
                <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '11%' }}>Version</th>
                <th style={{ padding: '0.6rem 1rem 0.6rem 0.75rem', textAlign: 'right', fontWeight: 600, width: '12%' }} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {visibleBranches.map(({ parent, children, isExpanded }, idx) => {
                const tpl = parent.activeRow;
                const hasChildren = children.length > 0;
                const showChildren = hasChildren && isExpanded;
                const slotNames = (tpl.masterSlots || []).map(s => s.label).filter(Boolean);
                const isLastBranch = idx === visibleBranches.length - 1;
                const rowPadTop = showChildren ? '0.8rem' : '0.75rem';
                const rowPadBottom = showChildren ? '0.45rem' : '0.75rem';

                return (
                  <React.Fragment key={parent.templateId}>
                    <tr
                      className="dashboard-tree-row"
                      onClick={() => {
                        if (hasChildren) {
                          toggleGroup(parent.templateId);
                        } else {
                          onOpenBuilder(tpl.templateId, tpl.version);
                        }
                      }}
                      style={{
                        borderBottom: showChildren || isLastBranch ? 'none' : '1px solid var(--neutral-border)',
                        cursor: 'pointer'
                      }}
                    >
                      <td style={{ padding: `${rowPadTop} 0.5rem ${rowPadBottom} ${hasAnyExpandable ? '0.75rem' : '1rem'}`, verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                          {hasAnyExpandable && (
                            hasChildren ? (
                              <span
                                aria-label={isExpanded ? 'Collapse documents' : 'Expand documents'}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                  width: '18px', height: '18px', color: 'var(--text-muted)', flexShrink: 0
                                }}
                              >
                                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                              </span>
                            ) : (
                              <span style={{ width: '18px', display: 'inline-block', flexShrink: 0 }} />
                            )
                          )}
                          <span
                            title={tpl.templateId}
                            style={{
                              fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', fontFamily: 'monospace',
                              maxWidth: '125px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block'
                            }}
                          >
                            {tpl.templateId}
                          </span>
                        </div>
                      </td>

                      <td style={{ padding: `${rowPadTop} 0.75rem ${rowPadBottom} 0.75rem`, verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="dashboard-title-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenBuilder(tpl.templateId, tpl.version);
                            }}
                            style={{ fontWeight: 600, fontSize: '0.9rem', letterSpacing: '-0.01em' }}
                          >
                            {tpl.name}
                          </button>
                          {hasChildren && (
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>
                              · {children.length}
                            </span>
                          )}
                        </div>
                      </td>

                      <td style={{ padding: `${rowPadTop} 0.75rem ${rowPadBottom} 0.75rem`, verticalAlign: 'middle', color: 'var(--text-secondary)', fontSize: '0.83rem' }}>
                        {slotNames.length > 0 ? slotNames.join(', ') : '—'}
                      </td>

                      <td style={{ padding: `${rowPadTop} 0.75rem ${rowPadBottom} 0.75rem`, verticalAlign: 'middle' }} onClick={e => e.stopPropagation()}>
                        {renderVersionCell(parent)}
                      </td>

                      <td
                        style={{ padding: `${showChildren ? '0.68rem' : '0.62rem'} 1rem ${showChildren ? '0.32rem' : '0.62rem'} 0.75rem`, textAlign: 'right', verticalAlign: 'middle' }}
                        onClick={e => e.stopPropagation()}
                      >
                        {renderMoreTrigger(tpl, hasChildren)}
                      </td>
                    </tr>

                    {showChildren && children.map((childNode, cIdx) => {
                      const child = childNode.activeRow;
                      const isFirstChild = cIdx === 0;
                      const isLastChild = cIdx === children.length - 1;
                      const isLastOverall = isLastBranch && isLastChild;
                      const lastCellClass = isLastChild ? 'dashboard-subrow-cell-last' : '';
                      const childSlots = (child.masterSlots || []).map(s => s.label).filter(Boolean);

                      return (
                        <tr
                          key={childNode.templateId}
                          className="dashboard-form-subrow"
                          onClick={() => onOpenBuilder(child.templateId, child.version)}
                          style={{
                            borderBottom: isLastOverall ? 'none' : isLastChild ? '1px solid var(--neutral-border)' : 'none',
                            cursor: 'pointer'
                          }}
                        >
                          <td className={lastCellClass} style={{ padding: '0.42rem 0.5rem 0.42rem 2.65rem', verticalAlign: 'middle' }}>
                            <span
                              title={child.templateId}
                              style={{
                                fontSize: '0.73rem', fontWeight: 400, color: 'var(--text-muted)', opacity: 0.85,
                                fontFamily: 'monospace', maxWidth: '125px', overflow: 'hidden', textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap', display: 'inline-block'
                              }}
                            >
                              {child.templateId}
                            </span>
                          </td>

                          <td className={`dashboard-form-spine-cell ${isFirstChild ? 'is-first' : ''} ${isLastChild ? 'is-last' : ''}`}>
                            <span style={{ fontWeight: 400, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                              {child.name}
                            </span>
                          </td>

                          <td className={lastCellClass} style={{ padding: '0.42rem 0.75rem', verticalAlign: 'middle', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                            {childSlots.length > 0 ? childSlots.join(', ') : '—'}
                          </td>

                          <td className={lastCellClass} style={{ padding: '0.42rem 0.75rem', verticalAlign: 'middle' }} onClick={e => e.stopPropagation()}>
                            {renderVersionCell(childNode)}
                          </td>

                          <td className={lastCellClass} style={{ padding: '0.35rem 1rem 0.35rem 0.75rem', textAlign: 'right', verticalAlign: 'middle' }} onClick={e => e.stopPropagation()}>
                            {renderMoreTrigger(child, false, true)}
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Row Action Menu Portal */}
      {actionMenu && ReactDOM.createPortal(
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: actionMenu.openUpward ? undefined : `${actionMenu.top}px`,
            bottom: actionMenu.openUpward ? `${window.innerHeight - actionMenu.top}px` : undefined,
            right: `${actionMenu.right}px`,
            background: '#ffffff',
            borderRadius: '8px',
            border: '1px solid var(--neutral-border)',
            boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.15)',
            minWidth: '148px',
            padding: '0.3rem',
            zIndex: 99999,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px'
          }}
        >
          <button
            type="button"
            onClick={() => {
              const t = actionMenu.template;
              setActionMenu(null);
              onOpenBuilder(t.templateId, t.version);
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%',
              padding: '0.45rem 0.65rem', border: 'none', borderRadius: '6px',
              background: 'transparent', color: 'var(--text-primary)', fontSize: '0.8rem',
              fontWeight: 500, textAlign: 'left', cursor: 'pointer', margin: 0
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
          >
            <Edit2 size={13} style={{ color: 'var(--text-secondary)' }} />
            <span>Edit</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const t = actionMenu.template;
              setActionMenu(null);
              handleDuplicate(t);
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%',
              padding: '0.45rem 0.65rem', border: 'none', borderRadius: '6px',
              background: 'transparent', color: 'var(--text-primary)', fontSize: '0.8rem',
              fontWeight: 500, textAlign: 'left', cursor: 'pointer', margin: 0
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
          >
            <Copy size={13} style={{ color: 'var(--text-secondary)' }} />
            <span>Duplicate</span>
          </button>

          <div style={{ height: '1px', background: 'var(--neutral-border)', margin: '3px 4px' }} />

          <button
            type="button"
            onClick={() => {
              const t = actionMenu.template;
              const hasKids = actionMenu.hasChildren;
              setActionMenu(null);
              setDeleteTarget({ tpl: t, hasChildren: hasKids });
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%',
              padding: '0.45rem 0.65rem', border: 'none', borderRadius: '6px',
              background: 'transparent', color: 'var(--danger)', fontSize: '0.8rem',
              fontWeight: 500, textAlign: 'left', cursor: 'pointer', margin: 0
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </button>
        </div>,
        document.body
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete template?"
        message={
          deleteTarget ? (
            <div>
              Are you sure you want to delete <strong>{deleteTarget.tpl.name}</strong> (<code>{deleteTarget.tpl.templateId}</code>)?
              <p style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {deleteTarget.hasChildren
                  ? 'Attached child documents will be detached and preserved as standalone templates. This template can be restored from Trash anytime.'
                  : 'This template will be stored in Trash and can be restored anytime.'}
              </p>
            </div>
          ) : ''
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="warning"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
