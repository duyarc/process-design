import { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { Trash2 } from 'lucide-react';
import type { FormRevisionEntry } from '../../types';
import { formatDateBySetting, type SystemDateFormat } from '../../utils/dateFormatUtils';

export interface RevisionHistoryEntry {
  version: string;
  date: string;
  author: string;
  change: string;
  status?: string;
  layoutBlocks?: unknown[];
}

interface FormVersionsPopoverProps<T extends RevisionHistoryEntry = FormRevisionEntry> {
  isOpen: boolean;
  anchorRect: DOMRect | null;
  major: number;
  minor: number;
  canEditVersion: boolean;
  onChangeMajor: (nextMajor: number) => void;
  onChangeMinor: (nextMinor: number) => void;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  revisionHistory: T[];
  viewingRevisionVersion: string | null;
  dateFormat: SystemDateFormat;
  onSelectRevision: (entry: T) => void;
  onDeleteRevision: (version: string) => void;
  onClose: () => void;
}

/**
 * Anchored 296px Versions popover beneath FormBuilder/ReportBuilder's header version trigger,
 * housing inline Draft major/minor editing and revision history selection/deletion.
 */
export default function FormVersionsPopover<T extends RevisionHistoryEntry = FormRevisionEntry>({
  isOpen,
  anchorRect,
  major,
  minor,
  canEditVersion,
  onChangeMajor,
  onChangeMinor,
  status,
  revisionHistory,
  viewingRevisionVersion,
  dateFormat,
  onSelectRevision,
  onDeleteRevision,
  onClose
}: FormVersionsPopoverProps<T>) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const top = Math.min(window.innerHeight - 140, (anchorRect?.bottom ?? 52) + 6);
  const left = Math.max(12, Math.min(anchorRect?.left ?? 220, window.innerWidth - 312));
  const currentVerStr = `v${major}.${minor}`;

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
          maxHeight: '420px',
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
                onChange={(e) => onChangeMajor(Math.max(0, parseInt(e.target.value, 10) || 0))}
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
                onChange={(e) => onChangeMinor(Math.max(0, parseInt(e.target.value, 10) || 0))}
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

        <div
          style={{
            padding: '0.5rem 0.85rem 0.35rem',
            fontSize: '0.68rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            color: 'var(--text-muted)'
          }}
        >
          History
        </div>

        <div style={{ overflowY: 'auto', flex: 1 }}>
          {revisionHistory.length === 0 ? (
            <div style={{ padding: '1rem 0.85rem 1.25rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              No version history available.
            </div>
          ) : (
            revisionHistory.map((h, idx) => {
              const hasLayout = Boolean(h.layoutBlocks && h.layoutBlocks.length > 0);
              const isCurrentActive = h.version === currentVerStr && status === 'ACTIVE';
              const isCurrentDraft = h.version === currentVerStr && status === 'DRAFT';
              const itemStatus = isCurrentActive
                ? 'ACTIVE'
                : h.status === 'ACTIVE'
                ? 'ACTIVE'
                : isCurrentDraft || h.status === 'DRAFT'
                ? 'DRAFT'
                : 'RETIRED';
              const isViewing = viewingRevisionVersion === h.version;
              const formattedDate = h.date ? formatDateBySetting(h.date, dateFormat) : '';

              return (
                <div
                  key={`${h.version}_${idx}`}
                  className="process-hover-row"
                  onClick={() => {
                    if (hasLayout) {
                      onSelectRevision(h);
                      onClose();
                    }
                  }}
                  title={hasLayout ? 'View historical version' : undefined}
                  style={{
                    padding: '0.6rem 0.85rem',
                    borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)',
                    background: isViewing ? 'rgba(16, 163, 163, 0.06)' : undefined,
                    cursor: hasLayout ? 'pointer' : 'default'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
                      <span style={{ fontFamily: 'monospace', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {h.version}
                      </span>
                      {itemStatus === 'DRAFT' && <span className="process-draft-ring" aria-hidden="true" />}
                      <span
                        style={{
                          fontSize: '0.73rem',
                          fontWeight: isViewing ? 600 : 500,
                          color: isViewing
                            ? 'var(--primary)'
                            : itemStatus === 'ACTIVE'
                            ? 'var(--text-secondary)'
                            : 'var(--text-muted)'
                        }}
                      >
                        {isViewing ? 'Viewing' : itemStatus === 'ACTIVE' ? 'Active' : itemStatus === 'DRAFT' ? 'Draft' : 'Retired'}
                      </span>
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', flexShrink: 0 }}>
                      {formattedDate && (
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                          {formattedDate}
                        </span>
                      )}
                      {!isCurrentActive && !isCurrentDraft && (
                        <button
                          type="button"
                          className="header-icon-btn header-icon-btn--danger process-hover-reveal"
                          style={{ width: '24px', height: '24px' }}
                          title="Delete"
                          aria-label={`Delete ${h.version}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteRevision(h.version);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  {h.change && !h.change.startsWith('Draft snapshot') && (
                    <div
                      style={{
                        marginTop: '0.25rem',
                        fontSize: '0.73rem',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.35,
                        whiteSpace: 'pre-line',
                        wordBreak: 'break-word'
                      }}
                    >
                      {h.change}
                    </div>
                  )}

                  {h.author && (
                    <div style={{ marginTop: '0.2rem', fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                      {h.author}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
