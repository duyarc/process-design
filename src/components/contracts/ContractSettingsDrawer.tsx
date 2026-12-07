import { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ContractTemplateVersionSummary } from '../../types';
import { useSettings } from '../../context/SettingsContext';
import { formatDateBySetting, type SystemDateFormat } from '../../utils/dateFormatUtils';
import ConfirmModal from '../common/ConfirmModal';

interface ContractSettingsDrawerProps {
  isOpen: boolean;
  anchorRect: DOMRect | null;
  versions: ContractTemplateVersionSummary[];
  currentVersion: string;
  currentStatus: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  loading?: boolean;
  onClose: () => void;
  onSelectVersion: (version: string) => void;
  onRestoreVersion: (version: string) => Promise<void>;
  onDiscardDraft: (version: string) => Promise<void>;
  onDeleteVersion: (version: string) => Promise<void>;
  onCreateNewVersion?: () => void;
}

type PendingVersionAction = {
  kind: 'discard' | 'delete' | 'restore';
  version: string;
} | null;

function formatSummaryDate(v: ContractTemplateVersionSummary, dateFormat: SystemDateFormat): string {
  const raw = v.effectiveDate || v.updatedAt || '';
  if (!raw) return '';
  return formatDateBySetting(raw, dateFormat) || raw.slice(0, 10);
}

/**
 * Anchored floating Versions popover displaying a quiet hairline list with hover-to-reveal
 * restore, discard, and soft-delete controls directly beneath the version trigger.
 */
export default function ContractSettingsDrawer({
  isOpen,
  anchorRect,
  versions,
  currentVersion,
  currentStatus,
  loading = false,
  onClose,
  onSelectVersion,
  onRestoreVersion,
  onDiscardDraft,
  onDeleteVersion,
  onCreateNewVersion
}: ContractSettingsDrawerProps) {
  const { dateFormat } = useSettings();
  const [processing, setProcessing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingVersionAction>(null);

  useEffect(() => {
    if (!isOpen) {
      setProcessing(false);
      setConfirmAction(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !processing && !confirmAction) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, processing, confirmAction, onClose]);

  if (!isOpen) return null;

  const hasDraft = versions.some(v => v.status === 'DRAFT');
  const top = Math.min(window.innerHeight - 120, (anchorRect?.bottom ?? 52) + 6);
  const left = Math.max(12, Math.min(anchorRect?.left ?? 220, window.innerWidth - 312));

  const handleConfirmPending = async () => {
    if (!confirmAction) return;
    const action = confirmAction;
    try {
      setProcessing(true);
      if (action.kind === 'discard') {
        await onDiscardDraft(action.version);
      } else if (action.kind === 'delete') {
        await onDeleteVersion(action.version);
      } else if (action.kind === 'restore') {
        await onRestoreVersion(action.version);
      }
      setConfirmAction(null);
    } finally {
      setProcessing(false);
    }
  };

  return ReactDOM.createPortal(
    <>
      <div
        onClick={() => !processing && !confirmAction && onClose()}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 9989,
          background: 'transparent'
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: '296px',
          maxHeight: '380px',
          background: 'var(--neutral-card)',
          border: '1px solid var(--neutral-border)',
          borderRadius: '10px',
          boxShadow: '0 12px 30px -6px rgba(15, 23, 42, 0.16)',
          zIndex: 9990,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {loading ? (
            <div style={{ padding: '0.75rem 0.9rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Loading versions...
            </div>
          ) : versions.length === 0 ? (
            <div style={{ padding: '0.75rem 0.9rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {currentStatus === 'DRAFT'
                ? 'Save draft to track versions.'
                : 'No saved versions found.'}
            </div>
          ) : (
            versions.map((v, idx) => {
              const isViewing = v.version === currentVersion;
              const isDraft = v.status === 'DRAFT';
              const isActive = v.status === 'ACTIVE';
              const isArchived = v.status === 'ARCHIVED';
              const dateStr = formatSummaryDate(v, dateFormat);
              const actor = v.author || v.createdBy || '';
              const canRestore = isArchived || (isActive && hasDraft && !isViewing);
              const canDelete = isArchived && !isViewing;
              const hasActions = isDraft || canRestore || canDelete;

              return (
                <div
                  key={v.version}
                  className="contract-version-row"
                  onClick={() => {
                    if (!isViewing && !processing) onSelectVersion(v.version);
                  }}
                  style={{
                    padding: '0.58rem 0.75rem',
                    borderTop: idx > 0 ? '1px solid var(--neutral-border)' : 'none',
                    cursor: isViewing ? 'default' : 'pointer',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.4rem'
                  }}
                >
                  {/* Active check slot */}
                  <span
                    style={{
                      width: '14px',
                      height: '18px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-primary)',
                      flexShrink: 0
                    }}
                  >
                    {isViewing && <Check size={13} />}
                  </span>

                  {/* Version & quiet metadata */}
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.16rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.38rem' }}>
                      <span
                        style={{
                          fontSize: '0.82rem',
                          fontWeight: 600,
                          fontVariantNumeric: 'tabular-nums',
                          color: isArchived && !isViewing ? 'var(--text-muted)' : 'var(--text-primary)'
                        }}
                      >
                        {v.version}
                      </span>
                      {isDraft && (
                        <span
                          title="Draft"
                          aria-label="Draft"
                          style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            border: '1.5px solid var(--warning)',
                            background: 'transparent',
                            display: 'inline-block',
                            flexShrink: 0
                          }}
                        />
                      )}
                      {isActive && versions.length > 1 && (
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                          Active
                        </span>
                      )}
                    </div>

                    {(dateStr || actor) && (
                      <div
                        style={{
                          fontSize: '0.72rem',
                          color: 'var(--text-muted)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {[dateStr, actor].filter(Boolean).join(' · ')}
                      </div>
                    )}

                    {v.change && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                        {v.change}
                      </div>
                    )}
                  </div>

                  {/* Hover-to-reveal icon actions */}
                  {hasActions && (
                    <div
                      className="contract-version-row-actions"
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        flexShrink: 0
                      }}
                    >
                      {canRestore && (
                        <button
                          type="button"
                          title="Restore"
                          aria-label="Restore"
                          disabled={processing}
                          onClick={() => setConfirmAction({ kind: 'restore', version: v.version })}
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '5px',
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--text-secondary)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: processing ? 'not-allowed' : 'pointer',
                            padding: 0,
                            margin: 0
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--primary)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-secondary)'; }}
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}

                      {isDraft && (
                        <button
                          type="button"
                          title="Discard"
                          aria-label="Discard"
                          disabled={processing}
                          onClick={() => setConfirmAction({ kind: 'discard', version: v.version })}
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '5px',
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: processing ? 'not-allowed' : 'pointer',
                            padding: 0,
                            margin: 0
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}

                      {canDelete && (
                        <button
                          type="button"
                          title="Delete"
                          aria-label="Delete"
                          disabled={processing}
                          onClick={() => setConfirmAction({ kind: 'delete', version: v.version })}
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '5px',
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: processing ? 'not-allowed' : 'pointer',
                            padding: 0,
                            margin: 0
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {!loading && !hasDraft && currentStatus !== 'DRAFT' && onCreateNewVersion && (
          <button
            type="button"
            disabled={processing}
            onClick={() => {
              onClose();
              onCreateNewVersion();
            }}
            style={{
              width: '100%',
              border: 'none',
              borderTop: '1px solid var(--neutral-border)',
              background: 'transparent',
              padding: '0.58rem 0.85rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              fontSize: '0.78rem',
              fontWeight: 500,
              color: 'var(--text-secondary)',
              cursor: processing ? 'not-allowed' : 'pointer',
              margin: 0
            }}
            onMouseEnter={(e) => {
              if (!processing) {
                e.currentTarget.style.background = 'var(--neutral-bg)';
                e.currentTarget.style.color = 'var(--primary)';
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-secondary)';
            }}
          >
            <Plus size={13} />
            <span>New Version</span>
          </button>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(confirmAction)}
        title={
          confirmAction?.kind === 'discard'
            ? 'Discard draft?'
            : confirmAction?.kind === 'delete'
              ? 'Delete version?'
              : 'Restore version?'
        }
        message={
          confirmAction?.kind === 'discard' ? (
            <span>
              Discard draft <strong>{confirmAction.version}</strong>? It will be moved to Trash and can be restored anytime.
            </span>
          ) : confirmAction?.kind === 'delete' ? (
            <span>
              Delete archived version <strong>{confirmAction.version}</strong>? It will be moved to Trash and can be restored anytime.
            </span>
          ) : confirmAction ? (
            <span>
              {hasDraft
                ? <>Replace the current draft content and fields with snapshot <strong>{confirmAction.version}</strong>?</>
                : <>Create a new draft from snapshot <strong>{confirmAction.version}</strong>?</>}
            </span>
          ) : ''
        }
        confirmText={
          confirmAction?.kind === 'discard'
            ? 'Discard'
            : confirmAction?.kind === 'delete'
              ? 'Delete'
              : 'Restore'
        }
        cancelText="Cancel"
        variant={confirmAction?.kind === 'restore' ? 'info' : 'warning'}
        loading={processing}
        onConfirm={handleConfirmPending}
        onCancel={() => setConfirmAction(null)}
      />
    </>,
    document.body
  );
}
