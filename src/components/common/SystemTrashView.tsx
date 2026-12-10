import { useState, useEffect, useMemo, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import type { TrashEntityType, TrashItem } from '../../types';
import { useSettings } from '../../context/SettingsContext';
import { formatDateBySetting } from '../../utils/dateFormatUtils';
import { normalizeSearchText } from '../../utils/searchUtils';
import ConfirmModal from './ConfirmModal';

interface SystemTrashViewProps {
  searchQuery: string;
  isAdmin: boolean;
  typeFilter?: 'all' | TrashEntityType;
  onClearFilter?: () => void;
  onDataChanged: () => void;
  onToast: (toast: { message: string; type: 'success' | 'error' }) => void;
}

const ENTITY_LABELS: Record<TrashEntityType, string> = {
  process: 'Process',
  form: 'Form',
  submission: 'Submission',
  report: 'Report',
  master_list: 'Master List',
  master_record: 'Master Record',
  contract_template: 'Template',
  contract_record: 'Contract'
};

interface TrashActionMenuState {
  key: string;
  item: TrashItem;
  top: number;
  right: number;
  openUpward: boolean;
}

/**
 * Unified system-wide Recycle Bin sheet matching the Single Hero Sheet table system.
 */
export default function SystemTrashView({
  searchQuery,
  isAdmin,
  typeFilter = 'all',
  onClearFilter,
  onDataChanged,
  onToast
}: SystemTrashViewProps) {
  const { dateFormat } = useSettings();
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [actionMenu, setActionMenu] = useState<TrashActionMenuState | null>(null);
  const [permanentTarget, setPermanentTarget] = useState<TrashItem | null>(null);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [processingDanger, setProcessingDanger] = useState(false);

  const fetchTrash = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/trash');
      if (!res.ok) throw new Error('Unable to load Trash');
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      console.error(err);
      onToast({ message: err instanceof Error ? err.message : 'Failed to load Trash', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    fetchTrash();
  }, [fetchTrash]);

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

  const visibleItems = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    return items.filter(item => {
      if (!isAdmin && item.entityType === 'submission') return false;
      if (typeFilter !== 'all' && item.entityType !== typeFilter) return false;
      if (!q) return true;
      return (
        normalizeSearchText(item.id).includes(q) ||
        normalizeSearchText(item.title).includes(q) ||
        normalizeSearchText(item.subtitle || '').includes(q) ||
        normalizeSearchText(item.deletedBy || '').includes(q) ||
        normalizeSearchText(ENTITY_LABELS[item.entityType] || '').includes(q)
      );
    });
  }, [items, isAdmin, typeFilter, searchQuery]);

  const getItemKey = (item: TrashItem) => `${item.entityType}:${item.id}:${item.version || 'all'}`;

  const handleRestore = async (item: TrashItem) => {
    const key = getItemKey(item);
    try {
      setRestoringKey(key);
      const res = await fetch('/api/trash/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: item.entityType,
          id: item.id,
          version: item.isPartialVersion ? item.version : undefined
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to restore item');
      }
      onToast({ message: `Restored "${item.title}".`, type: 'success' });
      await fetchTrash();
      onDataChanged();
    } catch (err) {
      console.error(err);
      onToast({ message: err instanceof Error ? err.message : 'Error restoring selected item', type: 'error' });
    } finally {
      setRestoringKey(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!permanentTarget || !isAdmin) return;
    try {
      setProcessingDanger(true);
      const res = await fetch('/api/trash/permanent', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: permanentTarget.entityType,
          id: permanentTarget.id,
          version: permanentTarget.isPartialVersion ? permanentTarget.version : undefined
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Unable to delete permanently');
      }
      const deletedTitle = permanentTarget.title;
      setPermanentTarget(null);
      onToast({ message: `Permanently deleted "${deletedTitle}".`, type: 'success' });
      await fetchTrash();
      onDataChanged();
    } catch (err) {
      console.error(err);
      onToast({ message: err instanceof Error ? err.message : 'Error permanently deleting item', type: 'error' });
    } finally {
      setProcessingDanger(false);
    }
  };

  const handleEmptyTrash = async () => {
    if (!isAdmin) return;
    try {
      setProcessingDanger(true);
      const res = await fetch(`/api/trash/empty?type=${encodeURIComponent(typeFilter)}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Unable to empty Trash');
      }
      setConfirmEmptyOpen(false);
      onToast({ message: 'Trash emptied.', type: 'success' });
      await fetchTrash();
      onDataChanged();
    } catch (err) {
      console.error(err);
      onToast({ message: err instanceof Error ? err.message : 'Error emptying Trash', type: 'error' });
    } finally {
      setProcessingDanger(false);
    }
  };

  const getPermanentWarning = (item: TrashItem) => {
    if (item.entityType === 'process') {
      return 'Linked submissions will also be deleted. This cannot be undone.';
    }
    if (item.entityType === 'form') {
      return 'Links in related processes will be removed. This cannot be undone.';
    }
    if (item.entityType === 'submission') {
      return 'Attached photos will also be deleted. This cannot be undone.';
    }
    if (item.entityType === 'master_list') {
      return 'All records in this list will be deleted. This cannot be undone.';
    }
    return 'This cannot be undone.';
  };

  const hasActiveFilter = Boolean(searchQuery.trim() || typeFilter !== 'all');

  return (
    <>
      {loading ? (
        <div
          className="paper-card"
          style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)', borderRadius: '8px', border: '1px solid var(--neutral-border)', marginBottom: 0 }}
        >
          Loading trash...
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          className="paper-card"
          style={{ padding: 0, overflow: 'hidden', borderRadius: '8px', border: '1px solid var(--neutral-border)', marginBottom: 0 }}
        >
          <div style={{ textAlign: 'center', padding: '4rem 1.5rem' }}>
            <Trash2 size={32} style={{ color: 'var(--text-muted)', marginBottom: '0.65rem', opacity: 0.45 }} />
            <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: hasActiveFilter ? '0.75rem' : '0.35rem' }}>
              {hasActiveFilter ? 'No matching items' : 'Trash is empty'}
            </div>
            {hasActiveFilter ? (
              onClearFilter && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onClearFilter} style={{ margin: 0 }}>
                  Clear
                </button>
              )
            ) : (
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                Deleted items appear here for safe recovery.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div
          className="paper-card"
          style={{ padding: 0, overflow: 'hidden', borderRadius: '8px', border: '1px solid var(--neutral-border)', marginBottom: 0 }}
        >
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                  <th style={{ padding: '0.6rem 0.5rem 0.6rem 1rem', textAlign: 'left', fontWeight: 600, width: '16%' }}>ID</th>
                  <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '40%' }}>Title</th>
                  <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '14%' }}>Type</th>
                  <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '18%' }}>Deleted</th>
                  <th style={{ padding: '0.6rem 1rem 0.6rem 0.75rem', textAlign: 'right', fontWeight: 600, width: '12%' }} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item) => {
                  const itemKey = getItemKey(item);
                  const isRestoring = restoringKey === itemKey;
                  const isMenuOpen = actionMenu?.key === itemKey;
                  const deletedDate = formatDateBySetting(item.deletedAt, dateFormat) || '—';

                  return (
                    <tr key={itemKey} className="dashboard-tree-row">
                      <td style={{ padding: '0.75rem 0.5rem 0.75rem 1rem', verticalAlign: 'middle' }}>
                        <span
                          title={item.id}
                          style={{
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            color: 'var(--text-muted)',
                            fontFamily: 'monospace',
                            maxWidth: '145px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            display: 'inline-block'
                          }}
                        >
                          {item.id}
                        </span>
                      </td>

                      <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle' }}>
                        <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.12rem' }}>
                            {item.subtitle}
                          </div>
                        )}
                      </td>

                      <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle', fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-secondary)' }}>
                        {ENTITY_LABELS[item.entityType] || item.entityType}
                      </td>

                      <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-secondary)' }}>
                          {deletedDate}
                        </div>
                        {item.deletedBy && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.1rem' }}>
                            by {item.deletedBy}
                          </div>
                        )}
                      </td>

                      <td style={{ padding: '0.62rem 1rem 0.62rem 0.75rem', textAlign: 'right', verticalAlign: 'middle' }}>
                        <div style={{ display: 'inline-flex', gap: '0.2rem', justifyContent: 'flex-end', alignItems: 'center' }}>
                          <button
                            type="button"
                            disabled={isRestoring}
                            className="dashboard-fill-btn"
                            onClick={() => handleRestore(item)}
                          >
                            {isRestoring ? 'Restoring...' : 'Restore'}
                          </button>

                          {isAdmin && (
                            <button
                              type="button"
                              title="More"
                              aria-label="More actions"
                              className={`dashboard-more-trigger ${isMenuOpen ? 'is-open' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isMenuOpen) {
                                  setActionMenu(null);
                                  return;
                                }
                                const rect = e.currentTarget.getBoundingClientRect();
                                const openUpward = window.innerHeight - rect.bottom < 120;
                                setActionMenu({
                                  key: itemKey,
                                  item,
                                  top: openUpward ? rect.top - 4 : rect.bottom + 4,
                                  right: Math.max(8, window.innerWidth - rect.right),
                                  openUpward
                                });
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: '28px',
                                height: '28px',
                                padding: 0,
                                margin: 0,
                                border: 'none',
                                borderRadius: '6px',
                                background: isMenuOpen ? '#f1f5f9' : 'transparent',
                                color: isMenuOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
                                cursor: 'pointer'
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
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div
            style={{
              borderTop: '1px solid var(--neutral-border)',
              background: '#fafbfc',
              padding: '0.5rem 1rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem'
            }}
          >
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
              {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
            </span>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setConfirmEmptyOpen(true)}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  background: 'transparent',
                  color: 'var(--danger)',
                  fontFamily: 'inherit',
                  fontSize: '0.78rem',
                  fontWeight: 500,
                  padding: '0.28rem 0.55rem',
                  margin: 0,
                  cursor: 'pointer',
                  transition: 'background-color 0.14s ease'
                }}
                onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
              >
                Empty Trash
              </button>
            )}
          </div>
        </div>
      )}

      {actionMenu && ReactDOM.createPortal(
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: actionMenu.openUpward ? undefined : `${actionMenu.top}px`,
            bottom: actionMenu.openUpward ? `${window.innerHeight - actionMenu.top}px` : undefined,
            right: `${actionMenu.right}px`,
            zIndex: 9998,
            minWidth: '140px',
            background: '#ffffff',
            border: '1px solid var(--neutral-border)',
            borderRadius: '8px',
            boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.12), 0 4px 10px -2px rgba(15, 23, 42, 0.05)',
            padding: '4px',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px'
          }}
        >
          <button
            type="button"
            onClick={() => {
              const target = actionMenu.item;
              setActionMenu(null);
              setPermanentTarget(target);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              width: '100%',
              padding: '0.45rem 0.65rem',
              border: 'none',
              borderRadius: '6px',
              background: 'transparent',
              color: 'var(--danger)',
              fontSize: '0.8rem',
              fontWeight: 500,
              cursor: 'pointer',
              textAlign: 'left',
              margin: 0
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        </div>,
        document.body
      )}

      {/* Confirm Permanent Delete (Single Item - Admin Only) */}
      <ConfirmModal
        isOpen={Boolean(permanentTarget)}
        title={
          permanentTarget
            ? `Permanently delete "${['process', 'form', 'report'].includes(permanentTarget.entityType) ? permanentTarget.id : permanentTarget.title}"?`
            : 'Permanently delete?'
        }
        message={permanentTarget ? getPermanentWarning(permanentTarget) : ''}
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={processingDanger}
        onConfirm={handlePermanentDelete}
        onCancel={() => setPermanentTarget(null)}
      />

      {/* Confirm Empty Trash (Admin Only) */}
      <ConfirmModal
        isOpen={confirmEmptyOpen}
        title={`Empty Trash (${visibleItems.length})?`}
        message="All listed items, linked process references, and attached photos will be removed. This cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={processingDanger}
        onConfirm={handleEmptyTrash}
        onCancel={() => setConfirmEmptyOpen(false)}
      />
    </>
  );
}
