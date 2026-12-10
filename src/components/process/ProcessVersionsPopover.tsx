import { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { Check, Trash2 } from 'lucide-react';
import type { ProcessVersionSummary } from '../../types';
import { formatDateBySetting, type SystemDateFormat } from '../../utils/dateFormatUtils';

interface ProcessVersionsPopoverProps {
  isOpen: boolean;
  anchorRect: DOMRect | null;
  version: string;
  major: number;
  minor: number;
  canEditVersion: boolean;
  onChangeVersion: (nextVersion: string) => void;
  allVersions: ProcessVersionSummary[];
  currentProcessId: string | null;
  dateFormat: SystemDateFormat;
  onSelectVersion: (id: string) => void;
  onClose: () => void;
  onRetire?: () => void;
  onDelete?: () => void;
  actionLoading?: boolean;
}

function normalizeProcessVersionLabel(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'v1.0';
  return clean.replace(/^[vV]/, 'v').startsWith('v') ? clean.replace(/^[vV]/, 'v') : `v${clean}`;
}

/**
 * Anchored 296px Versions popover beneath the ProcessEditor header version trigger,
 * housing inline Draft major/minor editing and hairline revision selection.
 */
export default function ProcessVersionsPopover({
  isOpen,
  anchorRect,
  major,
  minor,
  canEditVersion,
  onChangeVersion,
  allVersions,
  currentProcessId,
  dateFormat,
  onSelectVersion,
  onClose,
  onRetire,
  onDelete,
  actionLoading = false
}: ProcessVersionsPopoverProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const top = Math.min(window.innerHeight - 120, (anchorRect?.bottom ?? 52) + 6);
  const left = Math.max(12, Math.min(anchorRect?.left ?? 220, window.innerWidth - 312));

  return ReactDOM.createPortal(
    <>
      <div
        onClick={onClose}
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
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {canEditVersion && (
          <div
            style={{
              padding: '0.65rem 0.85rem',
              borderBottom: '1px solid var(--neutral-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem'
            }}
          >
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Version
            </span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>v</span>
              <input
                type="number"
                min={0}
                aria-label="Major version"
                value={major}
                onChange={(e) => onChangeVersion(`v${Math.max(0, parseInt(e.target.value, 10) || 0)}.${minor}`)}
                style={{
                  width: '44px',
                  padding: '0.18rem 0.25rem',
                  fontSize: '0.78rem',
                  fontFamily: 'monospace',
                  fontWeight: 600,
                  textAlign: 'center',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '5px',
                  margin: 0
                }}
              />
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>.</span>
              <input
                type="number"
                min={0}
                aria-label="Minor version"
                value={minor}
                onChange={(e) => onChangeVersion(`v${major}.${Math.max(0, parseInt(e.target.value, 10) || 0)}`)}
                style={{
                  width: '44px',
                  padding: '0.18rem 0.25rem',
                  fontSize: '0.78rem',
                  fontFamily: 'monospace',
                  fontWeight: 600,
                  textAlign: 'center',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '5px',
                  margin: 0
                }}
              />
            </div>
          </div>
        )}

        <div style={{ flex: 1, overflowY: 'auto' }}>
          {allVersions.length === 0 ? (
            <div style={{ padding: '1rem', fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center' }}>
              No saved versions yet.
            </div>
          ) : (
            allVersions.map((v, idx) => {
              const vStatus = v.status || 'Active';
              const isCurrent = v.id === currentProcessId;
              const dateRaw = v.sopSignoffs?.effectiveDate || v.lastUpdated || '';
              const dateDisplay = dateRaw ? formatDateBySetting(dateRaw, dateFormat) : '';

              return (
                <div
                  key={v.id}
                  onClick={() => {
                    if (!isCurrent) {
                      onSelectVersion(v.id);
                      onClose();
                    }
                  }}
                  style={{
                    padding: '0.6rem 0.85rem',
                    borderTop: idx > 0 ? '1px solid rgba(15, 23, 42, 0.06)' : 'none',
                    background: isCurrent ? 'rgba(16, 163, 163, 0.06)' : 'transparent',
                    cursor: isCurrent ? 'default' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    transition: 'background 0.12s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (!isCurrent) e.currentTarget.style.background = 'var(--neutral-bg)';
                  }}
                  onMouseLeave={(e) => {
                    if (!isCurrent) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                    {vStatus === 'Draft' ? (
                      <span
                        title="Draft"
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          border: '1.5px solid var(--warning)',
                          flexShrink: 0
                        }}
                      />
                    ) : vStatus === 'Pending Review' ? (
                      <span
                        title="Pending Review"
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          background: '#3b82f6',
                          flexShrink: 0
                        }}
                      />
                    ) : (
                      <span style={{ width: '7px', flexShrink: 0 }} />
                    )}

                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.8rem',
                        fontWeight: isCurrent ? 700 : 500,
                        color: vStatus === 'Retired' || vStatus === 'Superseded' ? 'var(--text-muted)' : 'var(--text-primary)'
                      }}
                    >
                      {normalizeProcessVersionLabel(v.version)}
                    </span>

                    {(vStatus === 'Retired' || vStatus === 'Superseded') && (
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {vStatus}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                    {dateDisplay && (
                      <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {dateDisplay}
                      </span>
                    )}
                    {isCurrent && <Check size={13} style={{ color: 'var(--primary)' }} />}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {(onRetire || onDelete) && (
          <div
            style={{
              borderTop: '1px solid var(--neutral-border)',
              padding: '0.35rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.15rem',
              flexShrink: 0
            }}
          >
            {onRetire && (
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => {
                  onClose();
                  onRetire();
                }}
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  borderRadius: '6px',
                  padding: '0.45rem 0.6rem',
                  margin: 0,
                  textAlign: 'left',
                  fontSize: '0.79rem',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  cursor: actionLoading ? 'not-allowed' : 'pointer',
                  opacity: actionLoading ? 0.6 : 1,
                  transition: 'background 0.12s ease, color 0.12s ease'
                }}
                onMouseEnter={(e) => {
                  if (!actionLoading) {
                    e.currentTarget.style.background = 'var(--neutral-bg)';
                    e.currentTarget.style.color = 'var(--text-primary)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--text-secondary)';
                }}
              >
                Retire
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => {
                  onClose();
                  onDelete();
                }}
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  borderRadius: '6px',
                  padding: '0.45rem 0.6rem',
                  margin: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  textAlign: 'left',
                  fontSize: '0.79rem',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  cursor: actionLoading ? 'not-allowed' : 'pointer',
                  opacity: actionLoading ? 0.6 : 1,
                  transition: 'background 0.12s ease, color 0.12s ease'
                }}
                onMouseEnter={(e) => {
                  if (!actionLoading) {
                    e.currentTarget.style.background = 'rgba(239, 68, 68, 0.08)';
                    e.currentTarget.style.color = 'var(--danger)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--text-muted)';
                }}
              >
                <Trash2 size={13} />
                <span>Delete</span>
              </button>
            )}
          </div>
        )}
      </div>
    </>,
    document.body
  );
}
