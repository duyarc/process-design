import { useState, useEffect, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { X, AlertTriangle } from 'lucide-react';
import { computeNextTemplateVersion, parseTemplateVersion } from '../../utils/contractUtils';
import DateInput from '../common/DateInput';

interface PublishTemplateModalProps {
  isOpen: boolean;
  currentVersion: string;
  existingVersions: string[];
  unmappedCount: number;
  publishing: boolean;
  onClose: () => void;
  onConfirm: (opts: { bumpType: 'minor' | 'major'; effectiveDate: string; changeNote: string }) => Promise<void>;
}

/**
 * Compact modal confirming version increment (Minor/Major), effective date, and change summary before publishing.
 */
export default function PublishTemplateModal({
  isOpen,
  currentVersion,
  existingVersions,
  unmappedCount,
  publishing,
  onClose,
  onConfirm
}: PublishTemplateModalProps) {
  const [bumpType, setBumpType] = useState<'minor' | 'major'>('minor');
  const [effectiveDate, setEffectiveDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [changeNote, setChangeNote] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setBumpType('minor');
      setEffectiveDate(new Date().toISOString().slice(0, 10));
      setChangeNote('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !publishing) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, publishing, onClose]);

  const isFirstPublish = useMemo(() => {
    return (
      parseTemplateVersion(currentVersion).major === 0 &&
      existingVersions.every(v => parseTemplateVersion(v).major === 0)
    );
  }, [currentVersion, existingVersions]);

  const minorTarget = useMemo(
    () =>
      computeNextTemplateVersion({
        currentVersion,
        existingVersions,
        mode: 'publish',
        bumpType: 'minor'
      }),
    [currentVersion, existingVersions]
  );

  const majorTarget = useMemo(
    () =>
      computeNextTemplateVersion({
        currentVersion,
        existingVersions,
        mode: 'publish',
        bumpType: 'major'
      }),
    [currentVersion, existingVersions]
  );

  if (!isOpen) return null;

  const selectedTarget = isFirstPublish || bumpType === 'minor' ? minorTarget : majorTarget;

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.32)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
        zIndex: 9995
      }}
      onClick={() => !publishing && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '420px',
          background: 'var(--neutral-card)',
          borderRadius: '10px',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 20px 38px -8px rgba(15, 23, 42, 0.22)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '0.9rem 1.15rem',
            borderBottom: '1px solid var(--neutral-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <span style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            Publish
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={publishing}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: publishing ? 'not-allowed' : 'pointer',
              padding: '0.2rem',
              display: 'flex',
              margin: 0
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1rem 1.15rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div>
            <label className="form-label" style={{ fontSize: '0.75rem', marginBottom: '0.3rem', display: 'block' }}>
              Version
            </label>
            {isFirstPublish ? (
              <div
                style={{
                  padding: '0.45rem 0.65rem',
                  borderRadius: '6px',
                  background: 'var(--neutral-bg)',
                  border: '1px solid var(--neutral-border)',
                  fontSize: '0.84rem',
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  fontVariantNumeric: 'tabular-nums'
                }}
              >
                {currentVersion} → <strong>{minorTarget}</strong>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setBumpType('minor')}
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    padding: '0.48rem 0.65rem',
                    borderRadius: '6px',
                    border: `1px solid ${bumpType === 'minor' ? 'var(--primary)' : 'var(--neutral-border)'}`,
                    background: bumpType === 'minor' ? 'var(--neutral-bg)' : 'transparent',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: bumpType === 'minor' ? 600 : 500,
                    cursor: 'pointer',
                    margin: 0
                  }}
                >
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      border: `2px solid ${bumpType === 'minor' ? 'var(--primary)' : 'var(--text-muted)'}`,
                      background: bumpType === 'minor' ? 'var(--primary)' : 'transparent',
                      flexShrink: 0
                    }}
                  />
                  <span>Minor · {minorTarget}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBumpType('major')}
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    padding: '0.48rem 0.65rem',
                    borderRadius: '6px',
                    border: `1px solid ${bumpType === 'major' ? 'var(--primary)' : 'var(--neutral-border)'}`,
                    background: bumpType === 'major' ? 'var(--neutral-bg)' : 'transparent',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: bumpType === 'major' ? 600 : 500,
                    cursor: 'pointer',
                    margin: 0
                  }}
                >
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      border: `2px solid ${bumpType === 'major' ? 'var(--primary)' : 'var(--text-muted)'}`,
                      background: bumpType === 'major' ? 'var(--primary)' : 'transparent',
                      flexShrink: 0
                    }}
                  />
                  <span>Major · {majorTarget}</span>
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="form-label" style={{ fontSize: '0.75rem', marginBottom: '0.25rem', display: 'block' }}>
              Effective Date
            </label>
            <DateInput
              value={effectiveDate}
              onChange={(iso) => setEffectiveDate(iso)}
              style={{ fontSize: '0.84rem', padding: '0.4rem 0.55rem' }}
            />
          </div>

          <div>
            <label className="form-label" style={{ fontSize: '0.75rem', marginBottom: '0.25rem', display: 'block' }}>
              Change Note
            </label>
            <input
              type="text"
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
              placeholder="Summary of changes (optional)..."
              style={{ fontSize: '0.84rem', padding: '0.4rem 0.55rem' }}
            />
          </div>

          {unmappedCount > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.45rem 0.6rem',
                borderRadius: '6px',
                background: 'var(--neutral-bg)',
                fontSize: '0.78rem',
                color: 'var(--warning)'
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>
                {unmappedCount} unmapped [...] {unmappedCount === 1 ? 'placeholder' : 'placeholders'} remaining
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '0.75rem 1.15rem',
            borderTop: '1px solid var(--neutral-border)',
            background: 'var(--neutral-bg)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '0.5rem'
          }}
        >
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={publishing}
            onClick={onClose}
            style={{ margin: 0 }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={publishing}
            onClick={() =>
              onConfirm({
                bumpType: isFirstPublish ? 'minor' : bumpType,
                effectiveDate,
                changeNote: changeNote.trim() || 'Published template'
              })
            }
            style={{ margin: 0 }}
          >
            {publishing ? 'Publishing...' : `Publish ${selectedTarget}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
