import React, { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import ReactDOM from 'react-dom';
import { useSearchParams } from 'react-router';
import { Plus, MoreHorizontal, Edit2, Copy, Trash2, Check, RotateCcw, Database } from 'lucide-react';
import type { MasterFieldDef, MasterList, MasterRecord, TrashEntityType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import DashboardToolbar from '../common/DashboardToolbar';
import ConfirmModal from '../common/ConfirmModal';
import { getTitleFieldDef, getVisibleTableFields, formatMasterFieldValue, sortMasterListsSmart } from '../../utils/masterDataUtils';
import { getAuthHeaders } from '../../utils/authHeaders';

const MasterListSchemaModal = lazy(() => import('./MasterListSchemaModal'));
const MasterRecordDrawer = lazy(() => import('./MasterRecordDrawer'));

const SWR_MASTER_LISTS_KEY = 'swr_master_lists';
const SWR_MASTER_RECORDS_KEY = 'swr_master_records';
const LAST_MASTER_LIST_KEY = 'last_master_list_id';

function readLastMasterListId(): string | null {
  try {
    return localStorage.getItem(LAST_MASTER_LIST_KEY);
  } catch {
    return null;
  }
}

function writeLastMasterListId(id: string) {
  try {
    localStorage.setItem(LAST_MASTER_LIST_KEY, id);
  } catch {
    // ignore storage errors
  }
}

function readCachedJsonArray<T>(key: string): T[] | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

interface MasterDataHubProps {
  onOpenTrash?: () => void;
  isEmbedded?: boolean;
  externalSearchQuery?: string;
  onClearExternalSearch?: () => void;
  externalSelectFilter?: string;
  onExternalSelectFilterChange?: (val: string) => void;
  onFilterMetaChange?: (meta: { label: string; options: string[] } | null) => void;
  onActiveListNameChange?: (name: string | null) => void;
  onTrashChanged?: () => void;
}

type MasterActionMenuState =
  | { key: string; kind: 'list'; list: MasterList; top: number; right: number; openUpward: boolean }
  | { key: string; kind: 'record'; record: MasterRecord; top: number; right: number; openUpward: boolean };

function isTabularMasterField(col: MasterFieldDef): boolean {
  return (
    col.type === 'number' ||
    col.type === 'currency' ||
    col.type === 'date' ||
    col.type === 'phone' ||
    /(tax|mst|code|account|bank|phone|id)/i.test(col.key)
  );
}

function getMasterColumnWidth(col: MasterFieldDef, idx: number, total: number): string | undefined {
  if (idx === 0) {
    if (total >= 4) return '42%';
    if (total === 3) return '50%';
    return undefined;
  }
  if (col.type === 'select' || col.type === 'date') return '14%';
  if (isTabularMasterField(col)) return '18%';
  return undefined;
}

/**
 * Full-width Single Hero Sheet workspace for managing dynamic Master Data lists (Companies, Partners, Services, etc.)
 * and their records, using an integrated Top List Strip (PA B) aligned with the Subtraction Design system.
 */
export default function MasterDataHub({
  onOpenTrash,
  isEmbedded = false,
  externalSearchQuery = '',
  onClearExternalSearch,
  externalSelectFilter,
  onExternalSelectFilterChange,
  onFilterMetaChange,
  onActiveListNameChange,
  onTrashChanged
}: MasterDataHubProps) {
  const { currentUser, hasPermission } = useAuth();
  const { dateFormat } = useSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = hasPermission('design_contracts');
  const canAccessTrash = canEdit || currentUser?.role_id === 'admin';

  const initialListParamRef = useRef<string | null>(searchParams.get('list'));
  const initialCachedLists = useMemo(() => readCachedJsonArray<MasterList>(SWR_MASTER_LISTS_KEY), []);
  const initialCachedRecords = useMemo(() => readCachedJsonArray<MasterRecord>(SWR_MASTER_RECORDS_KEY), []);
  const hasInitialCache = Boolean(initialCachedLists && initialCachedRecords);
  const hasLoadedOnceRef = useRef<boolean>(hasInitialCache);

  const [lists, setLists] = useState<MasterList[]>(() => initialCachedLists ?? []);
  const sortedLists = useMemo(() => sortMasterListsSmart(lists), [lists]);
  const [selectedListId, setSelectedListId] = useState<string | null>(() => {
    if (!initialCachedLists || initialCachedLists.length === 0) return null;
    const ordered = sortMasterListsSmart(initialCachedLists);
    const preferred = initialListParamRef.current;
    if (preferred && ordered.some(l => l.id === preferred)) return preferred;
    const lastVisited = readLastMasterListId();
    if (lastVisited && ordered.some(l => l.id === lastVisited)) return lastVisited;
    return ordered[0]?.id || null;
  });
  const [allRecords, setAllRecords] = useState<MasterRecord[]>(() => initialCachedRecords ?? []);
  const [loadingLists, setLoadingLists] = useState<boolean>(() => !hasInitialCache);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectFilterVal, setSelectFilterVal] = useState<string>('ALL');
  const [trashCount, setTrashCount] = useState(0);

  // Modals & Drawers
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<MasterList | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<MasterRecord | null>(null);
  const [drawerInitialValues, setDrawerInitialValues] = useState<Record<string, string> | undefined>(undefined);
  const [stickyBarStuck, setStickyBarStuck] = useState<boolean>(false);
  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);

  // Portal menus, Delete confirmation & Undo toast
  const [actionMenu, setActionMenu] = useState<MasterActionMenuState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    entityType: 'master_list' | 'master_record';
    id: string;
    title: string;
    note?: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error';
    undoItem?: { entityType: TrashEntityType; id: string };
  } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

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

  const fetchTrashCount = useCallback(async () => {
    if (isEmbedded) return;
    try {
      const res = await fetch('/api/trash/count');
      if (res.ok) {
        const data = await res.json();
        setTrashCount(Number(data?.total) || 0);
      }
    } catch {
      // ignore non-critical badge fetch
    }
  }, [isEmbedded]);

  const fetchListsAndRelations = useCallback(async (preferredListId?: string | null) => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoadingLists(true);
      }
      setError(null);

      let listsData: MasterList[] = [];
      let recsData: MasterRecord[] | null = null;

      const bootRes = await fetch('/api/master-data/bootstrap');
      if (bootRes.ok) {
        const boot = await bootRes.json();
        listsData = Array.isArray(boot?.lists) ? boot.lists : [];
        recsData = Array.isArray(boot?.records) ? boot.records : [];
      } else if (bootRes.status === 404) {
        const [listsRes, allRecsRes] = await Promise.all([
          fetch('/api/master-data/lists'),
          fetch('/api/master-data/records')
        ]);
        if (!listsRes.ok) throw new Error('Failed to load Master Data lists');
        const rawLists = await listsRes.json();
        listsData = Array.isArray(rawLists) ? rawLists : [];
        if (allRecsRes.ok) {
          const rawRecs = await allRecsRes.json();
          recsData = Array.isArray(rawRecs) ? rawRecs : [];
        }
      } else {
        throw new Error('Failed to load Master Data lists');
      }

      setLists(listsData);
      if (recsData !== null) {
        setAllRecords(recsData);
        try {
          sessionStorage.setItem(SWR_MASTER_RECORDS_KEY, JSON.stringify(recsData));
        } catch {
          // ignore storage quota
        }
      }
      try {
        sessionStorage.setItem(SWR_MASTER_LISTS_KEY, JSON.stringify(listsData));
      } catch {
        // ignore storage quota
      }
      hasLoadedOnceRef.current = true;

      setSelectedListId(prev => {
        const ordered = sortMasterListsSmart(listsData);
        const target = preferredListId !== undefined ? preferredListId : prev;
        if (target && ordered.some(l => l.id === target)) return target;
        const lastVisited = readLastMasterListId();
        if (lastVisited && ordered.some(l => l.id === lastVisited)) return lastVisited;
        return ordered[0]?.id || null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Master Data';
      if (!hasLoadedOnceRef.current) {
        setError(msg);
      } else {
        setToast({ message: msg, type: 'error' });
      }
    } finally {
      setLoadingLists(false);
    }
  }, []);

  useEffect(() => {
    fetchListsAndRelations(initialListParamRef.current);
    if (!isEmbedded) {
      fetchTrashCount();
    }
  }, [fetchListsAndRelations, fetchTrashCount, isEmbedded]);

  const records = useMemo<MasterRecord[]>(() => {
    if (!selectedListId) return [];
    return allRecords
      .filter(r => r.listId === selectedListId)
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
        return tb - ta;
      });
  }, [allRecords, selectedListId]);

  useEffect(() => {
    if (!selectedListId) return;
    writeLastMasterListId(selectedListId);
    if (searchParams.get('list') === selectedListId) return;
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.set('list', selectedListId);
        return next;
      },
      { replace: true }
    );
  }, [selectedListId, searchParams, setSearchParams]);

  const onExternalSelectFilterChangeRef = useRef(onExternalSelectFilterChange);
  onExternalSelectFilterChangeRef.current = onExternalSelectFilterChange;
  const prevSelectedListIdRef = useRef<string | null>(selectedListId);

  useEffect(() => {
    if (prevSelectedListIdRef.current !== null && prevSelectedListIdRef.current !== selectedListId) {
      setSearchQuery('');
      setSelectFilterVal('ALL');
      onExternalSelectFilterChangeRef.current?.('ALL');
    }
    prevSelectedListIdRef.current = selectedListId;
  }, [selectedListId]);

  const selectedList = useMemo(
    () => lists.find(l => l.id === selectedListId) || null,
    [lists, selectedListId]
  );

  const filterableSelectField = useMemo(() => {
    if (!selectedList) return null;
    return selectedList.fields.find(f => f.type === 'select' && f.showInTable && Array.isArray(f.options) && f.options.length > 0) || null;
  }, [selectedList]);

  const onFilterMetaChangeRef = useRef(onFilterMetaChange);
  onFilterMetaChangeRef.current = onFilterMetaChange;
  const onActiveListNameChangeRef = useRef(onActiveListNameChange);
  onActiveListNameChangeRef.current = onActiveListNameChange;

  useEffect(() => {
    onFilterMetaChangeRef.current?.(
      filterableSelectField
        ? { label: filterableSelectField.label, options: filterableSelectField.options || [] }
        : null
    );
  }, [filterableSelectField]);

  useEffect(() => {
    onActiveListNameChangeRef.current?.(selectedList?.name || null);
  }, [selectedList]);

  useEffect(() => {
    return () => {
      onFilterMetaChangeRef.current?.(null);
      onActiveListNameChangeRef.current?.(null);
    };
  }, []);

  // Build map of listCode -> MasterRecord[] and recordId -> title for relation resolution
  const allRecordsByListCode = useMemo(() => {
    const idToCode = new Map(lists.map(l => [l.id, l.code.toLowerCase()]));
    const grouped: Record<string, MasterRecord[]> = {};
    for (const rec of allRecords) {
      const code = idToCode.get(rec.listId);
      if (!code) continue;
      if (!grouped[code]) grouped[code] = [];
      grouped[code].push(rec);
    }
    return grouped;
  }, [lists, allRecords]);

  const relationTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const rec of allRecords) {
      map[rec.id] = rec.title;
    }
    return map;
  }, [allRecords]);

  const visibleColumns = useMemo<MasterFieldDef[]>(() => {
    if (!selectedList) return [];
    return getVisibleTableFields(selectedList.fields, 4);
  }, [selectedList]);

  const effectiveSearchQuery = isEmbedded ? externalSearchQuery : searchQuery;
  const effectiveSelectFilter = isEmbedded && externalSelectFilter !== undefined ? externalSelectFilter : selectFilterVal;

  const filteredRecords = useMemo(() => {
    const q = effectiveSearchQuery.trim().toLowerCase();
    return records.filter(rec => {
      if (filterableSelectField && effectiveSelectFilter !== 'ALL') {
        if ((rec.data?.[filterableSelectField.key] || '') !== effectiveSelectFilter) return false;
      }
      if (!q) return true;
      if ((rec.title || '').toLowerCase().includes(q)) return true;
      return Object.values(rec.data || {}).some(val =>
        String(val ?? '').toLowerCase().includes(q) ||
        (relationTitleMap[String(val ?? '')] || '').toLowerCase().includes(q)
      );
    });
  }, [records, effectiveSearchQuery, filterableSelectField, effectiveSelectFilter, relationTitleMap]);

  const openNewRecordDrawer = useCallback((prefillText?: string) => {
    setEditingRecord(null);
    const trimmed = (prefillText || '').trim();
    if (trimmed && selectedList) {
      const titleField = getTitleFieldDef(selectedList.fields);
      if (titleField && ['text', 'textarea', 'phone', 'email'].includes(titleField.type)) {
        setDrawerInitialValues({ [titleField.key]: trimmed });
      } else {
        setDrawerInitialValues(undefined);
      }
    } else {
      setDrawerInitialValues(undefined);
    }
    setDrawerOpen(true);
  }, [selectedList]);

  useEffect(() => {
    if (!canEdit || filteredRecords.length === 0) {
      setStickyBarStuck(false);
      return;
    }
    const updateStuck = () => {
      const el = bottomSentinelRef.current;
      if (!el) {
        setStickyBarStuck(false);
        return;
      }
      const rect = el.getBoundingClientRect();
      setStickyBarStuck(rect.top > window.innerHeight + 2);
    };
    const rafId = requestAnimationFrame(updateStuck);
    window.addEventListener('scroll', updateStuck, { passive: true });
    window.addEventListener('resize', updateStuck);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', updateStuck);
      window.removeEventListener('resize', updateStuck);
    };
  }, [filteredRecords.length, selectedListId, canEdit]);

  const openMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    payload: { key: string; kind: 'list'; list: MasterList } | { key: string; kind: 'record'; record: MasterRecord }
  ) => {
    e.stopPropagation();
    if (actionMenu?.key === payload.key) {
      setActionMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const openUpward = window.innerHeight - rect.bottom < 170;
    const top = openUpward ? rect.top - 6 : rect.bottom + 6;
    const right = Math.max(8, window.innerWidth - rect.right);
    setActionMenu({ ...payload, top, right, openUpward });
  };

  const handleSaveList = async (payload: {
    id?: string;
    name: string;
    code: string;
    description: string;
    fields: MasterFieldDef[];
  }) => {
    const isEdit = Boolean(payload.id);
    const url = isEdit ? `/api/master-data/lists/${encodeURIComponent(payload.id!)}` : '/api/master-data/lists';
    const res = await fetch(url, {
      method: isEdit ? 'PUT' : 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...payload,
        createdBy: currentUser?.full_name || currentUser?.username || null
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Unable to save list');
    await fetchListsAndRelations(data.id);
    setToast({ message: isEdit ? 'List updated.' : 'List created.', type: 'success' });
  };

  const handleSaveRecord = async (payload: { id?: string; data: Record<string, string> }) => {
    if (!selectedList) return;
    const isEdit = Boolean(payload.id);
    const url = isEdit
      ? `/api/master-data/records/${encodeURIComponent(payload.id!)}`
      : `/api/master-data/lists/${encodeURIComponent(selectedList.id)}/records`;
    const res = await fetch(url, {
      method: isEdit ? 'PUT' : 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        data: payload.data,
        createdBy: currentUser?.full_name || currentUser?.username || null
      })
    });
    const saved = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(saved.error || 'Unable to save record');
    await fetchListsAndRelations(selectedList.id);
    setToast({ message: isEdit ? 'Record updated.' : 'Record created.', type: 'success' });
  };

  const handleDuplicateRecord = async (rec: MasterRecord) => {
    if (!selectedList) return;
    try {
      const titleKey = selectedList.fields.find(f => f.isTitleField)?.key || selectedList.fields[0]?.key;
      const clonedData = { ...(rec.data || {}) };
      if (titleKey && clonedData[titleKey]) {
        clonedData[titleKey] = `${clonedData[titleKey]} (Copy)`;
      }
      const res = await fetch(`/api/master-data/lists/${encodeURIComponent(selectedList.id)}/records`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          data: clonedData,
          createdBy: currentUser?.full_name || currentUser?.username || null
        })
      });
      if (!res.ok) throw new Error('Unable to duplicate record');
      await fetchListsAndRelations(selectedList.id);
      setToast({ message: 'Record duplicated.', type: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to duplicate record', type: 'error' });
    }
  };

  const handleConfirmSoftDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      const deletedBy = currentUser?.full_name || currentUser?.username || null;
      const endpoint =
        deleteTarget.entityType === 'master_list'
          ? `/api/master-data/lists/${encodeURIComponent(deleteTarget.id)}`
          : `/api/master-data/records/${encodeURIComponent(deleteTarget.id)}`;
      const res = await fetch(endpoint, {
        method: 'DELETE',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ deletedBy })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Unable to delete');
      }
      const deleted = deleteTarget;
      setDeleteTarget(null);
      const nextPreferred = deleted.entityType === 'master_list' && deleted.id === selectedListId ? null : selectedListId;
      await Promise.all([
        fetchListsAndRelations(nextPreferred),
        fetchTrashCount()
      ]);
      onTrashChanged?.();
      setToast({
        message: `Moved "${deleted.title}" to Trash.`,
        type: 'success',
        undoItem: { entityType: deleted.entityType, id: deleted.id }
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const handleUndoSoftDelete = async () => {
    if (!toast?.undoItem) return;
    try {
      const res = await fetch('/api/trash/restore', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(toast.undoItem)
      });
      if (!res.ok) throw new Error('Unable to restore');
      const restoredId = toast.undoItem.entityType === 'master_list' ? toast.undoItem.id : selectedListId;
      setToast({ message: 'Restored.', type: 'success' });
      await Promise.all([
        fetchListsAndRelations(restoredId),
        fetchTrashCount()
      ]);
      onTrashChanged?.();
    } catch {
      setToast({ message: 'Unable to restore item', type: 'error' });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minHeight: isEmbedded ? 'auto' : 'calc(100vh - 145px)' }}>
      {error && (
        <div className="paper-card" style={{ borderColor: 'var(--danger)', color: 'var(--danger)', background: '#fee2e2', marginBottom: 0 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{error}</p>
        </div>
      )}

      {!isEmbedded && (
        <DashboardToolbar
          bare
          hideSearch={!selectedList}
          searchPlacement="right"
          filtersPlacement="right"
          searchWidth="220px"
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          placeholder={selectedList ? `Search ${selectedList.name.toLowerCase()}...` : 'Search...'}
          utilityActions={
            canAccessTrash && onOpenTrash ? (
              <button
                type="button"
                title="Trash"
                aria-label="Trash"
                onClick={onOpenTrash}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  height: '36px',
                  padding: '0 0.55rem',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-secondary)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  margin: 0
                }}
                onMouseEnter={e => { e.currentTarget.style.background = '#e2e8f0'; e.currentTarget.style.color = 'var(--text-primary)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
              >
                <Trash2 size={15} />
                {trashCount > 0 && (
                  <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.75rem', fontWeight: 600 }}>
                    {trashCount}
                  </span>
                )}
              </button>
            ) : undefined
          }
          filters={
            filterableSelectField ? (
              <select
                aria-label={`Filter by ${filterableSelectField.label}`}
                value={selectFilterVal}
                onChange={(e) => setSelectFilterVal(e.target.value)}
                style={{
                  width: 'auto',
                  height: '36px',
                  padding: '0 0.65rem',
                  fontSize: '0.8rem',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '8px',
                  background: '#fff',
                  boxSizing: 'border-box',
                  outline: 'none',
                  cursor: 'pointer'
                }}
              >
                <option value="ALL">All Types</option>
                {(filterableSelectField.options || []).map(opt => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            ) : undefined
          }
        />
      )}

      {/* Full-Width Single Hero Sheet with Integrated Top List Strip */}
      <div
        className="paper-card"
        style={{
          width: '100%',
          padding: 0,
          overflow: 'clip',
          borderRadius: '8px',
          border: '1px solid var(--neutral-border)',
          marginBottom: 0,
          minHeight: '340px',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {(loadingLists || lists.length > 0) && (
          <div
            role="tablist"
            aria-label="Master Data lists"
            style={{
              minHeight: '44px',
              padding: '0.375rem 0.9rem',
              borderBottom: '1px solid var(--neutral-border)',
              background: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem',
              overflowX: 'auto'
            }}
          >
            {loadingLists ? (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', padding: '0 0.25rem' }}>
                Loading lists...
              </span>
            ) : (
              <>
                {sortedLists.map(list => {
                  const isActive = list.id === selectedListId;
                  const menuKey = `ml_${list.id}`;
                  const isMenuOpen = actionMenu?.key === menuKey;
                  return (
                    <div
                      key={list.id}
                      role="tab"
                      aria-selected={isActive}
                      tabIndex={0}
                      className="master-strip-tab"
                      onClick={() => setSelectedListId(list.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedListId(list.id);
                        }
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        height: '30px',
                        padding: isActive && canEdit ? '0 0.35rem 0 0.65rem' : '0 0.65rem',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        background: isActive ? '#f1f5f9' : 'transparent',
                        color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontWeight: isActive ? 600 : 500,
                        fontSize: '0.82rem',
                        transition: 'background 0.12s ease, color 0.12s ease'
                      }}
                      onMouseEnter={e => {
                        if (!isActive) {
                          e.currentTarget.style.background = '#f8fafc';
                          e.currentTarget.style.color = 'var(--text-primary)';
                        }
                      }}
                      onMouseLeave={e => {
                        if (!isActive) {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.color = 'var(--text-secondary)';
                        }
                      }}
                    >
                      <span>{list.name}</span>
                      {isActive && canEdit && (
                        <button
                          type="button"
                          title="More"
                          aria-label={`More actions for ${list.name}`}
                          className={`dashboard-more-trigger ${isMenuOpen ? 'is-open' : ''}`}
                          onClick={(e) => openMenu(e, { key: menuKey, kind: 'list', list })}
                          style={{
                            background: isMenuOpen ? '#e2e8f0' : 'transparent',
                            border: 'none',
                            borderRadius: '5px',
                            width: '22px',
                            height: '22px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
                            cursor: 'pointer',
                            flexShrink: 0,
                            padding: 0,
                            margin: 0
                          }}
                        >
                          <MoreHorizontal size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}

                {canEdit && (
                  <button
                    type="button"
                    title="New list"
                    aria-label="New list"
                    onClick={() => { setEditingList(null); setSchemaModalOpen(true); }}
                    style={{
                      height: '28px',
                      padding: '0 0.5rem',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      fontSize: '0.78rem',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      flexShrink: 0,
                      margin: 0
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = 'var(--text-primary)'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                  >
                    <Plus size={12} />
                    <span>List</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {loadingLists && !hasLoadedOnceRef.current ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            Loading master data...
          </div>
        ) : !selectedList ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '4rem 2rem' }}>
            <Database size={44} style={{ color: 'var(--text-muted)', marginBottom: '0.85rem', opacity: 0.5 }} />
            <h3 style={{ marginBottom: '0.4rem' }}>No Master Data Lists</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.25rem' }}>
              Create a list to manage shared business entities across contracts and forms.
            </p>
            {canEdit && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => { setEditingList(null); setSchemaModalOpen(true); }}
              >
                <Plus size={15} />
                <span>New list</span>
              </button>
            )}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '4rem 1.5rem' }}>
            <Database size={32} style={{ color: 'var(--text-muted)', marginBottom: '0.65rem', opacity: 0.45 }} />
            <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
              {effectiveSearchQuery || effectiveSelectFilter !== 'ALL'
                ? 'No matching records'
                : `No ${selectedList.name.toLowerCase()} yet`}
            </div>
            {effectiveSearchQuery || effectiveSelectFilter !== 'ALL' ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                {effectiveSearchQuery.trim() && canEdit && (
                  <button
                    type="button"
                    className="empty-state-action-link"
                    onClick={() => openNewRecordDrawer(effectiveSearchQuery.trim())}
                  >
                    <Plus size={14} />
                    <span>Add &ldquo;{effectiveSearchQuery.trim()}&rdquo;</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ margin: 0 }}
                  onClick={() => {
                    if (isEmbedded) {
                      onClearExternalSearch?.();
                      onExternalSelectFilterChange?.('ALL');
                    } else {
                      setSearchQuery('');
                      setSelectFilterVal('ALL');
                    }
                  }}
                >
                  Clear
                </button>
              </div>
            ) : (
              canEdit && (
                <button
                  type="button"
                  className="empty-state-action-link"
                  onClick={() => openNewRecordDrawer()}
                >
                  <Plus size={14} />
                  <span>New</span>
                </button>
              )
            )}
          </div>
        ) : (
          <>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc', color: 'var(--text-muted)', fontSize: '0.72rem', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  {visibleColumns.map((col, cIdx) => {
                    const isNumeric = col.type === 'number' || col.type === 'currency';
                    return (
                      <th
                        key={col.id}
                        style={{
                          height: '40px',
                          padding: cIdx === 0 ? '0 0.75rem 0 1rem' : '0 0.75rem',
                          textAlign: isNumeric ? 'right' : 'left',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          width: getMasterColumnWidth(col, cIdx, visibleColumns.length)
                        }}
                      >
                        {col.label}
                      </th>
                    );
                  })}
                  <th style={{ height: '40px', padding: '0 1rem 0 0.5rem', width: '56px', textAlign: 'right' }} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filteredRecords.map(rec => {
                  const menuKey = `mr_${rec.id}`;
                  const isMenuOpen = actionMenu?.key === menuKey;
                  return (
                    <tr
                      key={rec.id}
                      className="dashboard-tree-row"
                      onClick={() => { setEditingRecord(rec); setDrawerInitialValues(undefined); setDrawerOpen(true); }}
                      style={{
                        borderBottom: '1px solid var(--neutral-border)',
                        cursor: 'pointer'
                      }}
                    >
                      {visibleColumns.map((col, cIdx) => {
                        const formatted = formatMasterFieldValue(col, rec.data?.[col.key], relationTitleMap, dateFormat);
                        const isNumeric = col.type === 'number' || col.type === 'currency';
                        return (
                          <td
                            key={col.id}
                            style={{
                              padding: cIdx === 0 ? '0.75rem 0.75rem 0.75rem 1rem' : '0.75rem 0.75rem',
                              textAlign: isNumeric ? 'right' : 'left',
                              verticalAlign: 'middle',
                              fontWeight: cIdx === 0 ? 600 : 400,
                              color: cIdx === 0 ? 'var(--text-primary)' : 'var(--text-secondary)',
                              fontVariantNumeric: isTabularMasterField(col) ? 'tabular-nums' : undefined
                            }}
                          >
                            {formatted}
                          </td>
                        );
                      })}
                      <td
                        style={{ padding: '0.62rem 1rem 0.62rem 0.5rem', textAlign: 'right', verticalAlign: 'middle' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canEdit && (
                          <button
                            type="button"
                            title="More"
                            aria-label="More actions"
                            className={`dashboard-more-trigger ${isMenuOpen ? 'is-open' : ''}`}
                            onClick={(e) => openMenu(e, { key: menuKey, kind: 'record', record: rec })}
                            style={{
                              background: isMenuOpen ? '#f1f5f9' : 'transparent',
                              border: 'none',
                              borderRadius: '6px',
                              width: '28px',
                              height: '28px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
                              cursor: 'pointer',
                              padding: 0,
                              margin: 0
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = 'var(--text-primary)'; }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = isMenuOpen ? '#f1f5f9' : 'transparent';
                              e.currentTarget.style.color = isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)';
                            }}
                          >
                            <MoreHorizontal size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <div className={`master-sticky-add-row${stickyBarStuck ? ' is-stuck' : ''}`}>
              <button
                type="button"
                className="master-sticky-add-btn"
                onClick={() => openNewRecordDrawer()}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Plus size={14} style={{ color: 'var(--primary)' }} />
                  <span>New</span>
                </span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>
                  {filteredRecords.length} {filteredRecords.length === 1 ? 'item' : 'items'}
                </span>
              </button>
            </div>
          )}
          </>
        )}
      </div>
      <div ref={bottomSentinelRef} style={{ height: '1px', width: '100%' }} aria-hidden="true" />

      {/* Portal Action Menu */}
      {actionMenu && ReactDOM.createPortal(
        <div
          onClick={(e) => e.stopPropagation()}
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
              if (actionMenu.kind === 'list') {
                setEditingList(actionMenu.list);
                setSchemaModalOpen(true);
              } else {
                setEditingRecord(actionMenu.record);
                setDrawerInitialValues(undefined);
                setDrawerOpen(true);
              }
              setActionMenu(null);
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

          {actionMenu.kind === 'record' && (
            <button
              type="button"
              onClick={() => {
                const target = actionMenu.record;
                setActionMenu(null);
                handleDuplicateRecord(target);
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
          )}

          <div style={{ height: '1px', background: 'var(--neutral-border)', margin: '3px 4px' }} />

          <button
            type="button"
            onClick={() => {
              if (actionMenu.kind === 'list') {
                setDeleteTarget({
                  entityType: 'master_list',
                  id: actionMenu.list.id,
                  title: actionMenu.list.name,
                  note: 'This list and its records will be moved to Trash and can be restored anytime.'
                });
              } else {
                setDeleteTarget({
                  entityType: 'master_record',
                  id: actionMenu.record.id,
                  title: actionMenu.record.title,
                  note: 'This record will be moved to Trash and can be restored anytime.'
                });
              }
              setActionMenu(null);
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

      {schemaModalOpen && (
        <Suspense fallback={null}>
          <MasterListSchemaModal
            isOpen={schemaModalOpen}
            editingList={editingList}
            availableLists={lists}
            onClose={() => setSchemaModalOpen(false)}
            onSave={handleSaveList}
          />
        </Suspense>
      )}

      {drawerOpen && (
        <Suspense fallback={null}>
          <MasterRecordDrawer
            isOpen={drawerOpen}
            list={selectedList}
            editingRecord={editingRecord}
            initialValues={drawerInitialValues}
            allRecordsByListCode={allRecordsByListCode}
            readOnly={!canEdit}
            onClose={() => { setDrawerOpen(false); setDrawerInitialValues(undefined); }}
            onSave={handleSaveRecord}
          />
        </Suspense>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete item?"
        message={
          deleteTarget ? (
            <div>
              Are you sure you want to delete <strong>{deleteTarget.title}</strong>?
              {deleteTarget.note && (
                <p style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {deleteTarget.note}
                </p>
              )}
            </div>
          ) : ''
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="warning"
        loading={deleting}
        onConfirm={handleConfirmSoftDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.5rem',
            right: '1.5rem',
            background: toast.type === 'success' ? '#0f172a' : '#991b1b',
            color: '#ffffff',
            padding: '0.65rem 1.25rem',
            borderRadius: '8px',
            boxShadow: '0 10px 15px -3px rgba(0,0,0,0.2)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            fontSize: '0.85rem',
            fontWeight: 500,
            zIndex: 9999
          }}
        >
          {toast.type === 'success' ? <Check size={16} style={{ color: '#34d399' }} /> : <span>⚠️</span>}
          <span>{toast.message}</span>
          {toast.undoItem && (
            <button
              type="button"
              onClick={handleUndoSoftDelete}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.25rem',
                background: 'rgba(255,255,255,0.14)',
                border: '1px solid rgba(255,255,255,0.28)',
                color: '#5eead4',
                borderRadius: '5px',
                padding: '0.2rem 0.55rem',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <RotateCcw size={12} />
              <span>Undo</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
