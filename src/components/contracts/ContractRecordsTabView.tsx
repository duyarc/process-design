import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ReactDOM from 'react-dom';
import {
  Ban,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  MoreHorizontal,
  Plus,
  Printer,
  Trash2
} from 'lucide-react';
import type {
  ContractRecord,
  ContractRecordStatus,
  ContractTemplate,
  MasterList,
  MasterRecord,
  TrashEntityType
} from '../../types';
import {
  buildContractRecordTree,
  computeContractNumericContext,
  normalizeSearchText,
  resolveContractChipValue
} from '../../utils/contractUtils';
import { getAuthHeaders } from '../../utils/authHeaders';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import { formatDateBySetting } from '../../utils/dateFormatUtils';
import ConfirmModal from '../common/ConfirmModal';

const COLLAPSED_RECORDS_STORAGE_KEY = 'contract_records_collapsed_groups';

interface ContractRecordsTabViewProps {
  searchQuery: string;
  statusFilter: 'ALL' | ContractRecordStatus;
  refreshTick: number;
  onClearSearch: () => void;
  onOpenRecord: (recordId: string, autoPrint?: boolean) => void;
  onRequestNewContract?: () => void;
  onCreateChildContract?: (opts: { parentRecord: ContractRecord; childTemplates: ContractTemplate[] }) => void;
  onTrashChanged?: () => void;
  onToast: (toast: {
    message: string;
    type: 'success' | 'error';
    undoItem?: { entityType: TrashEntityType; id: string };
  }) => void;
}

interface MenuState {
  record: ContractRecord;
  hasChildren: boolean;
  top: number;
  right: number;
  openUpward: boolean;
}

const SWR_RECORDS_KEY = 'swr_contract_records';
const SWR_TEMPLATES_LIST_KEY = 'swr_contract_templates_list';

function groupActiveChildrenByParent(tpls: ContractTemplate[]): Record<string, ContractTemplate[]> {
  const grouped: Record<string, ContractTemplate[]> = {};
  if (!Array.isArray(tpls)) return grouped;
  for (const t of tpls) {
    if (t.status === 'ACTIVE' && t.parentTemplateId) {
      if (!grouped[t.parentTemplateId]) grouped[t.parentTemplateId] = [];
      grouped[t.parentTemplateId].push(t);
    }
  }
  for (const key of Object.keys(grouped)) {
    grouped[key].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.templateId.localeCompare(b.templateId));
  }
  return grouped;
}

/**
 * 2-level tree data sheet for actual Contract Documents (Parent Contract -> Appendix / Minutes).
 */
export default function ContractRecordsTabView({
  searchQuery,
  statusFilter,
  refreshTick,
  onClearSearch,
  onOpenRecord,
  onRequestNewContract,
  onCreateChildContract,
  onTrashChanged,
  onToast
}: ContractRecordsTabViewProps) {
  const { currentUser, hasPermission } = useAuth();
  const { dateFormat, standardizeContractFooter } = useSettings();
  const canCreate = hasPermission('create_contract');
  const canIssue = hasPermission('issue_contract');

  const initialCachedRecords = useMemo<ContractRecord[] | null>(() => {
    try {
      const raw = sessionStorage.getItem(SWR_RECORDS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }, []);

  const [records, setRecords] = useState<ContractRecord[]>(() => initialCachedRecords ?? []);
  const [activeChildrenByParent, setActiveChildrenByParent] = useState<Record<string, ContractTemplate[]>>(() => {
    try {
      const raw = sessionStorage.getItem(SWR_TEMPLATES_LIST_KEY);
      if (!raw) return {};
      return groupActiveChildrenByParent(JSON.parse(raw));
    } catch {
      return {};
    }
  });
  const hasLoadedOnceRef = useRef<boolean>(Boolean(initialCachedRecords));
  const [loading, setLoading] = useState<boolean>(() => !initialCachedRecords);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(COLLAPSED_RECORDS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [actionMenu, setActionMenu] = useState<MenuState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ rec: ContractRecord; hasChildren: boolean } | null>(null);
  const [voidTarget, setVoidTarget] = useState<ContractRecord | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState('');
  const [processing, setProcessing] = useState(false);

  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const fetchRecords = useCallback(async () => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true);
      }
      setFetchError(null);
      const [recRes, tplRes] = await Promise.all([
        fetch('/api/contracts/records'),
        fetch('/api/contracts/templates?fields=list').catch(() => null)
      ]);
      if (!recRes.ok) {
        throw new Error(
          recRes.status === 404
            ? 'Contracts records API not found (404). Please restart backend server.'
            : `Failed to load contracts (HTTP ${recRes.status})`
        );
      }
      const data: ContractRecord[] = await recRes.json();
      const safeRecords = Array.isArray(data) ? data : [];
      setRecords(safeRecords);
      hasLoadedOnceRef.current = true;
      try {
        sessionStorage.setItem(SWR_RECORDS_KEY, JSON.stringify(safeRecords));
      } catch {
        // ignore storage quota
      }
      if (tplRes && tplRes.ok) {
        const tpls: ContractTemplate[] = await tplRes.json();
        const safeTpls = Array.isArray(tpls) ? tpls : [];
        setActiveChildrenByParent(groupActiveChildrenByParent(safeTpls));
        try {
          sessionStorage.setItem(SWR_TEMPLATES_LIST_KEY, JSON.stringify(safeTpls));
        } catch {
          // ignore storage quota
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load contracts';
      if (!hasLoadedOnceRef.current) {
        setFetchError(msg);
      }
      onToastRef.current({ message: msg, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRecords();
  }, [fetchRecords, refreshTick]);

  useEffect(() => {
    if (!actionMenu) return;
    const dismiss = () => setActionMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('click', dismiss);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [actionMenu]);

  const toggleGroup = (recordId: string) => {
    setCollapsedGroups(prev => {
      const next = { ...prev, [recordId]: !prev[recordId] };
      try {
        localStorage.setItem(COLLAPSED_RECORDS_STORAGE_KEY, JSON.stringify(next));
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
        localStorage.setItem(COLLAPSED_RECORDS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const fullTree = useMemo(() => buildContractRecordTree(records), [records]);

  const visibleBranches = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    const matchesRec = (r: ContractRecord) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        normalizeSearchText(r.documentNumber || 'draft').includes(q) ||
        normalizeSearchText(r.title).includes(q) ||
        normalizeSearchText(r.counterpartyName || '').includes(q)
      );
    };

    if (!q && statusFilter === 'ALL') {
      return fullTree.map(b => ({
        parent: b.parent,
        children: b.children,
        isExpanded: b.children.length > 0 && !collapsedGroups[b.parent.id]
      }));
    }

    const filtered: Array<{ parent: ContractRecord; children: ContractRecord[]; isExpanded: boolean }> = [];
    for (const b of fullTree) {
      const matchingChildren = b.children.filter(matchesRec);
      if (matchesRec(b.parent) || matchingChildren.length > 0) {
        const shownChildren = matchesRec(b.parent) && matchingChildren.length === 0 ? [] : matchingChildren;
        filtered.push({
          parent: b.parent,
          children: shownChildren,
          isExpanded: shownChildren.length > 0
        });
      }
    }
    return filtered;
  }, [fullTree, searchQuery, statusFilter, collapsedGroups]);

  const handleDownloadRowDocx = async (rec: ContractRecord) => {
    try {
      setDownloadingId(rec.id);
      const recRes = await fetch(`/api/contracts/records/${encodeURIComponent(rec.id)}`);
      if (!recRes.ok) throw new Error('Unable to load contract data');
      const fullRec: ContractRecord = await recRes.json();

      let sourceDocxKey = fullRec.snapshot?.sourceDocxKey || null;
      let contentJson = fullRec.snapshot?.contentJson || null;
      let resolveFn: (attrs: any) => { text: string; isMissing?: boolean };

      if (fullRec.status !== 'DRAFT' && fullRec.snapshot) {
        const snap = fullRec.snapshot;
        resolveFn = (attrs) => {
          const val = snap.resolvedChipValues?.[attrs.chipId];
          return val !== undefined
            ? { text: val, isMissing: false }
            : { text: `[${attrs.label}]`, isMissing: true };
        };
      } else {
        const [tplRes, listsRes, recsRes] = await Promise.all([
          fetch(`/api/contracts/templates/${encodeURIComponent(fullRec.templateId)}?version=${encodeURIComponent(fullRec.templateVersion)}`),
          fetch('/api/master-data/lists'),
          fetch('/api/master-data/records')
        ]);
        if (!tplRes.ok) throw new Error('Template version not found');
        const tpl: ContractTemplate = await tplRes.json();
        const masterLists: MasterList[] = listsRes.ok ? await listsRes.json() : [];
        const masterRecs: MasterRecord[] = recsRes.ok ? await recsRes.json() : [];

        const recordsByListCode: Record<string, MasterRecord[]> = {};
        const listIdToCode = new Map(masterLists.map(l => [l.id, l.code.toLowerCase()]));
        for (const r of masterRecs) {
          const code = listIdToCode.get(r.listId);
          if (!code) continue;
          if (!recordsByListCode[code]) recordsByListCode[code] = [];
          recordsByListCode[code].push(r);
        }

        sourceDocxKey = tpl.sourceDocxKey || null;
        contentJson = tpl.contentJson;
        const docDateIso = fullRec.documentDate || new Date().toISOString().slice(0, 10);
        const refDate = new Date(`${docDateIso}T00:00:00`);
        const numericContext = computeContractNumericContext(
          tpl.fields || [],
          tpl.autoFields || [],
          fullRec.fieldValues || {},
          docDateIso
        );

        resolveFn = (attrs) =>
          resolveContractChipValue(attrs, {
            numberingRule: tpl.numberingRule,
            documentNumber: fullRec.manualDocumentNumber ? fullRec.documentNumber : undefined,
            documentDateIso: docDateIso,
            refDate: Number.isNaN(refDate.getTime()) ? new Date() : refDate,
            masterSlots: tpl.masterSlots || [],
            masterLists,
            recordsByListCode,
            slotSelections: fullRec.slotSelections || {},
            fields: tpl.fields || [],
            autoFields: tpl.autoFields || [],
            numericContext,
            parentDocumentNumber: fullRec.parentDocumentNumber || fullRec.fieldValues?.parent_document_number || '',
            parentDocumentDate: fullRec.parentDocumentDate || fullRec.fieldValues?.parent_document_date || '',
            allowSampleFallback: false
          });
      }

      if (!sourceDocxKey || !contentJson) {
        onToast({ message: 'Original .docx binary is not attached; open contract and use Print.', type: 'error' });
        return;
      }

      const binRes = await fetch(`/api/contracts/templates/docx-file?key=${encodeURIComponent(sourceDocxKey)}`);
      if (!binRes.ok) throw new Error('Original .docx file could not be loaded');
      const [buffer, { patchOriginalDocx }] = await Promise.all([
        binRes.arrayBuffer(),
        import('../../utils/docxPatchUtils')
      ]);
      const blob = await patchOriginalDocx({
        originalBuffer: buffer,
        contentJson,
        resolveChip: resolveFn,
        standardFooter:
          standardizeContractFooter && fullRec.templateId
            ? {
                templateId: fullRec.templateId,
                version: fullRec.templateVersion || fullRec.snapshot?.templateVersion || ''
              }
            : null
      });

      const baseName = (fullRec.documentNumber || fullRec.title || 'contract')
        .replace(/[^a-zA-Z0-9._-\u00C0-\u1EF9 ]/g, '_')
        .trim() || 'contract';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast({ message: err instanceof Error ? err.message : 'Download .docx failed', type: 'error' });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    try {
      setProcessing(true);
      const res = await fetch(`/api/contracts/records/${encodeURIComponent(voidTarget.id)}/void`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          reason: voidReasonInput.trim(),
          voidedBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Void failed');
      const docLabel = voidTarget.documentNumber || voidTarget.title;
      setVoidTarget(null);
      setVoidReasonInput('');
      await fetchRecords();
      onToast({ message: `Voided "${docLabel}".`, type: 'success' });
    } catch (err) {
      onToast({ message: err instanceof Error ? err.message : 'Unable to void contract', type: 'error' });
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setProcessing(true);
      const deletedBy = currentUser?.full_name || currentUser?.username || null;
      const res = await fetch(`/api/contracts/records/${encodeURIComponent(deleteTarget.rec.id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ deletedBy })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Delete failed');

      const deleted = deleteTarget.rec;
      setDeleteTarget(null);
      await fetchRecords();
      onTrashChanged?.();
      onToast({
        message: `Moved "${deleted.documentNumber || deleted.title}" to Trash.`,
        type: 'success',
        undoItem: { entityType: 'contract_record', id: deleted.id }
      });
    } catch (err) {
      onToast({ message: err instanceof Error ? err.message : 'Unable to delete contract', type: 'error' });
    } finally {
      setProcessing(false);
    }
  };

  const renderDateCell = (rec: ContractRecord) => {
    if (rec.status === 'VOID') {
      return <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Void</span>;
    }
    const formatted = formatDateBySetting(rec.documentDate, dateFormat) || '—';
    if (rec.status === 'DRAFT') {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
          <span>{formatted}</span>
          <span
            title="Draft"
            aria-label="Draft"
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              border: '1.5px solid var(--warning)',
              background: 'transparent',
              display: 'inline-block',
              flexShrink: 0
            }}
          />
        </span>
      );
    }
    return (
      <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
        {formatted}
      </span>
    );
  };

  const renderRowActions = (rec: ContractRecord, hasChildren: boolean, isChild = false) => {
    const isMenuOpen = actionMenu?.record.id === rec.id;
    const isDownloading = downloadingId === rec.id;
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px' }}>
        <button
          type="button"
          className="dashboard-more-trigger"
          title="Download"
          aria-label="Download"
          disabled={isDownloading}
          onClick={(e) => {
            e.stopPropagation();
            handleDownloadRowDocx(rec);
          }}
          style={{
            width: isChild ? '26px' : '28px',
            height: isChild ? '26px' : '28px',
            padding: 0,
            margin: 0,
            cursor: isDownloading ? 'wait' : 'pointer',
            opacity: isDownloading ? 0.85 : undefined
          }}
        >
          <Download size={14} />
        </button>

        <button
          type="button"
          className={`dashboard-more-trigger${isMenuOpen ? ' is-open' : ''}`}
          aria-label="Actions"
          onClick={(e) => {
            e.stopPropagation();
            if (isMenuOpen) {
              setActionMenu(null);
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const openUpward = window.innerHeight - rect.bottom < 190;
            setActionMenu({
              record: rec,
              hasChildren,
              top: openUpward ? rect.top - 6 : rect.bottom + 6,
              right: Math.max(8, window.innerWidth - rect.right),
              openUpward
            });
          }}
          style={{ width: isChild ? '26px' : '28px', height: isChild ? '26px' : '28px', padding: 0, margin: 0 }}
        >
          <MoreHorizontal size={isChild ? 15 : 16} />
        </button>
      </div>
    );
  };

  if (loading && records.length === 0) {
    return (
      <div className="paper-card" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)', marginBottom: 0 }}>
        Loading contracts...
      </div>
    );
  }

  if (fetchError && records.length === 0) {
    return (
      <div className="paper-card" style={{ padding: '3rem 1.5rem', textAlign: 'center', marginBottom: 0 }}>
        <div style={{ fontSize: '0.92rem', color: 'var(--danger)', fontWeight: 500, marginBottom: '0.75rem' }}>
          {fetchError}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={fetchRecords} style={{ margin: 0 }}>
          Retry
        </button>
      </div>
    );
  }

  if (visibleBranches.length === 0) {
    const hasFilter = Boolean(searchQuery.trim()) || statusFilter !== 'ALL';
    return (
      <div className="paper-card" style={{ padding: '4rem 1.5rem', textAlign: 'center', marginBottom: 0 }}>
        <FileText size={32} style={{ color: 'var(--text-muted)', opacity: 0.45, marginBottom: '0.65rem' }} />
        <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
          {hasFilter ? 'No matching contracts' : 'No contracts yet'}
        </div>
        {hasFilter ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClearSearch} style={{ margin: 0 }}>
            Clear
          </button>
        ) : (
          canCreate && onRequestNewContract && (
            <button
              type="button"
              className="empty-state-action-link"
              onClick={onRequestNewContract}
            >
              <Plus size={14} />
              <span>New</span>
            </button>
          )
        )}
      </div>
    );
  }

  const isFiltered = Boolean(searchQuery.trim()) || statusFilter !== 'ALL';
  const expandableKeys = !isFiltered
    ? fullTree.filter(b => b.children.length > 0).map(b => b.parent.id)
    : [];
  const hasAnyExpandable = visibleBranches.some(b => b.children.length > 0);
  const allExpandableCollapsed =
    expandableKeys.length > 0 && expandableKeys.every(k => Boolean(collapsedGroups[k]));

  const canDeleteRecord = (rec: ContractRecord) =>
    rec.status === 'DRAFT' ? canCreate || canIssue : canIssue;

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
                <th style={{ padding: `0.6rem 0.5rem 0.6rem ${hasAnyExpandable ? '0.75rem' : '1rem'}`, textAlign: 'left', fontWeight: 600, width: '17%' }}>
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
                    <span>No.</span>
                  </div>
                </th>
                <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '38%' }}>Title</th>
                <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '21%' }}>Counterparty</th>
                <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '12%' }}>Date</th>
                <th style={{ padding: '0.6rem 1rem 0.6rem 0.75rem', textAlign: 'right', fontWeight: 600, width: '12%' }} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {visibleBranches.map(({ parent, children, isExpanded }, idx) => {
                const hasChildren = children.length > 0;
                const showChildren = hasChildren && isExpanded;
                const isLastBranch = idx === visibleBranches.length - 1;
                const rowPadTop = showChildren ? '0.8rem' : '0.75rem';
                const rowPadBottom = showChildren ? '0.45rem' : '0.75rem';
                const isVoid = parent.status === 'VOID';

                return (
                  <React.Fragment key={parent.id}>
                    <tr
                      className="dashboard-tree-row"
                      onClick={() => {
                        if (hasChildren) {
                          toggleGroup(parent.id);
                        } else {
                          onOpenRecord(parent.id);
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
                            title={parent.documentNumber || 'Draft'}
                            style={{
                              fontSize: '0.75rem',
                              fontWeight: parent.documentNumber ? 600 : 400,
                              color: 'var(--text-muted)',
                              fontFamily: parent.documentNumber ? 'monospace' : 'inherit',
                              maxWidth: '140px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              display: 'inline-block'
                            }}
                          >
                            {parent.documentNumber || 'Draft'}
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
                              onOpenRecord(parent.id);
                            }}
                            style={{
                              fontWeight: 600,
                              fontSize: '0.9rem',
                              letterSpacing: '-0.01em',
                              textDecoration: isVoid ? 'line-through' : undefined,
                              color: isVoid ? 'var(--text-muted)' : undefined
                            }}
                          >
                            {parent.title}
                          </button>
                          {hasChildren && (
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>
                              · {children.length}
                            </span>
                          )}
                        </div>
                      </td>

                      <td style={{ padding: `${rowPadTop} 0.75rem ${rowPadBottom} 0.75rem`, verticalAlign: 'middle', color: 'var(--text-secondary)', fontSize: '0.83rem' }}>
                        {parent.counterpartyName || '—'}
                      </td>

                      <td style={{ padding: `${rowPadTop} 0.75rem ${rowPadBottom} 0.75rem`, verticalAlign: 'middle' }}>
                        {renderDateCell(parent)}
                      </td>

                      <td
                        style={{ padding: `${showChildren ? '0.68rem' : '0.62rem'} 1rem ${showChildren ? '0.32rem' : '0.62rem'} 0.75rem`, textAlign: 'right', verticalAlign: 'middle' }}
                        onClick={e => e.stopPropagation()}
                      >
                        {renderRowActions(parent, hasChildren)}
                      </td>
                    </tr>

                    {showChildren && children.map((child, cIdx) => {
                      const isFirstChild = cIdx === 0;
                      const isLastChild = cIdx === children.length - 1;
                      const isLastOverall = isLastBranch && isLastChild;
                      const lastCellClass = isLastChild ? 'dashboard-subrow-cell-last' : '';
                      const isChildVoid = child.status === 'VOID';

                      return (
                        <tr
                          key={child.id}
                          className="dashboard-form-subrow"
                          onClick={() => onOpenRecord(child.id)}
                          style={{
                            borderBottom: isLastOverall ? 'none' : isLastChild ? '1px solid var(--neutral-border)' : 'none',
                            cursor: 'pointer'
                          }}
                        >
                          <td className={lastCellClass} style={{ padding: '0.42rem 0.5rem 0.42rem 2.65rem', verticalAlign: 'middle' }}>
                            <span
                              title={child.documentNumber || 'Draft'}
                              style={{
                                fontSize: '0.73rem',
                                fontWeight: 400,
                                color: 'var(--text-muted)',
                                opacity: 0.85,
                                fontFamily: child.documentNumber ? 'monospace' : 'inherit',
                                maxWidth: '140px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                display: 'inline-block'
                              }}
                            >
                              {child.documentNumber || 'Draft'}
                            </span>
                          </td>

                          <td className={`dashboard-form-spine-cell ${isFirstChild ? 'is-first' : ''} ${isLastChild ? 'is-last' : ''}`}>
                            <span
                              style={{
                                fontWeight: 400,
                                fontSize: '0.84rem',
                                color: isChildVoid ? 'var(--text-muted)' : 'var(--text-secondary)',
                                textDecoration: isChildVoid ? 'line-through' : undefined
                              }}
                            >
                              {child.title}
                            </span>
                          </td>

                          <td className={lastCellClass} style={{ padding: '0.42rem 0.75rem', verticalAlign: 'middle', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                            {child.counterpartyName || '—'}
                          </td>

                          <td className={lastCellClass} style={{ padding: '0.42rem 0.75rem', verticalAlign: 'middle' }}>
                            {renderDateCell(child)}
                          </td>

                          <td
                            className={lastCellClass}
                            style={{ padding: '0.35rem 1rem 0.35rem 0.75rem', textAlign: 'right', verticalAlign: 'middle' }}
                            onClick={e => e.stopPropagation()}
                          >
                            {renderRowActions(child, false, true)}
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
      {actionMenu && ReactDOM.createPortal((() => {
        const childTemplatesForRow =
          !actionMenu.record.parentRecordId && actionMenu.record.status !== 'VOID' && canCreate && onCreateChildContract
            ? (activeChildrenByParent[actionMenu.record.templateId] || [])
            : [];
        return (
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
              minWidth: '150px',
              padding: '0.3rem',
              zIndex: 99999,
              display: 'flex',
              flexDirection: 'column',
              gap: '2px'
            }}
          >
            {childTemplatesForRow.length > 0 && (
              <>
                <button
                  type="button"
                  title={childTemplatesForRow.length === 1 ? childTemplatesForRow[0].name : 'Add document'}
                  onClick={() => {
                    const target = actionMenu.record;
                    setActionMenu(null);
                    onCreateChildContract?.({ parentRecord: target, childTemplates: childTemplatesForRow });
                  }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%',
                    padding: '0.45rem 0.65rem', border: 'none', borderRadius: '6px',
                    background: 'transparent', color: 'var(--primary)', fontSize: '0.8rem',
                    fontWeight: 600, textAlign: 'left', cursor: 'pointer', margin: 0
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#f0fdfa'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <Plus size={13} />
                  <span>Add</span>
                </button>
                <div style={{ height: '1px', background: 'var(--neutral-border)', margin: '0.2rem 0' }} />
              </>
            )}

            <button
            type="button"
            onClick={() => {
              const r = actionMenu.record;
              setActionMenu(null);
              handleDownloadRowDocx(r);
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
            <Download size={13} style={{ color: 'var(--text-secondary)' }} />
            <span>Download</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const r = actionMenu.record;
              setActionMenu(null);
              onOpenRecord(r.id, true);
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
            <Printer size={13} style={{ color: 'var(--text-secondary)' }} />
            <span>Print</span>
          </button>

          {actionMenu.record.status === 'ISSUED' && canIssue && (
            <button
              type="button"
              onClick={() => {
                const r = actionMenu.record;
                setActionMenu(null);
                setVoidReasonInput('');
                setVoidTarget(r);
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
              <Ban size={13} style={{ color: 'var(--text-secondary)' }} />
              <span>Void</span>
            </button>
          )}

          {canDeleteRecord(actionMenu.record) && (
            <>
              <div style={{ height: '1px', background: 'var(--neutral-border)', margin: '0.2rem 0' }} />
              <button
                type="button"
                onClick={() => {
                  const target = { rec: actionMenu.record, hasChildren: actionMenu.hasChildren };
                  setActionMenu(null);
                  setDeleteTarget(target);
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
            </>
          )}
        </div>
        );
      })(),
        document.body
      )}

      {/* Void Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(voidTarget)}
        title="Void contract?"
        message={
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            <div>The frozen snapshot stays archived for audit history.</div>
            <input
              type="text"
              value={voidReasonInput}
              onChange={(e) => setVoidReasonInput(e.target.value)}
              placeholder="Reason (optional)"
              style={{ fontSize: '0.84rem', padding: '0.45rem 0.6rem' }}
            />
          </div>
        }
        confirmText="Void"
        cancelText="Cancel"
        variant="warning"
        loading={processing}
        onConfirm={handleConfirmVoid}
        onCancel={() => !processing && setVoidTarget(null)}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete contract?"
        message={
          deleteTarget?.hasChildren
            ? `"${deleteTarget.rec.documentNumber || deleteTarget.rec.title}" will be moved to Trash, and its attached child documents will remain standalone.`
            : `"${deleteTarget?.rec.documentNumber || deleteTarget?.rec.title}" will be moved to Trash.`
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={processing}
        onConfirm={handleConfirmDelete}
        onCancel={() => !processing && setDeleteTarget(null)}
      />
    </>
  );
}
