import { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { Sparkles, X } from 'lucide-react';
import DateInput from '../common/DateInput';

interface FormPublishModalProps {
  isOpen: boolean;
  versionLabel: string;
  effectiveDate: string;
  onChangeEffectiveDate: (isoDate: string) => void;
  changeSummary: string;
  onChangeSummary: (value: string) => void;
  onAutoSuggest: () => void;
  saving: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Focused modal dialog triggered by the FormBuilder header Publish CTA,
 * capturing release effective date and change summary before locking the version.
 */
export default function FormPublishModal({
  isOpen,
  versionLabel,
  effectiveDate,
  onChangeEffectiveDate,
  changeSummary,
  onChangeSummary,
  onAutoSuggest,
  saving,
  onConfirm,
  onClose
}: FormPublishModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 999999,
        padding: '1rem'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div
        className="paper-card"
        style={{
          width: '100%',
          maxWidth: '460px',
          padding: 0,
          borderRadius: '12px',
          background: '#ffffff',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15)',
          overflow: 'hidden',
          margin: 0
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.9rem 1.25rem',
            borderBottom: '1px solid var(--neutral-border)'
          }}
        >
          <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            Publish {versionLabel}
          </h3>
          {!saving && (
            <button
              type="button"
              className="header-icon-btn"
              style={{ width: '28px', height: '28px' }}
              onClick={onClose}
              title="Close"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Body */}
        <div style={{ padding: '1.15rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Release date
            </label>
            <DateInput
              aria-label="Release date"
              value={effectiveDate}
              onChange={onChangeEffectiveDate}
              style={{
                padding: '0.45rem 0.65rem',
                fontSize: '0.84rem',
                border: '1px solid var(--neutral-border)',
                borderRadius: '6px',
                outline: 'none'
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Change summary
              </label>
              <button
                type="button"
                onClick={onAutoSuggest}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--primary)',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.25rem',
                  padding: 0,
                  margin: 0
                }}
              >
                <Sparkles size={12} />
                <span>Auto-suggest</span>
              </button>
            </div>
            <textarea
              rows={4}
              value={changeSummary}
              onChange={(e) => onChangeSummary(e.target.value)}
              placeholder="Summarize key changes in this release..."
              style={{
                width: '100%',
                padding: '0.5rem 0.65rem',
                fontFamily: 'inherit',
                fontSize: '0.83rem',
                border: '1px solid var(--neutral-border)',
                borderRadius: '6px',
                resize: 'vertical',
                boxSizing: 'border-box',
                margin: 0
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '0.6rem',
            padding: '0.85rem 1.25rem',
            borderTop: '1px solid var(--neutral-border)',
            background: '#fafafa'
          }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
            onClick={onClose}
            style={{ padding: '0.45rem 1rem', fontSize: '0.84rem', margin: 0 }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={onConfirm}
            style={{
              padding: '0.45rem 1.15rem',
              fontSize: '0.84rem',
              fontWeight: 600,
              backgroundColor: 'var(--primary)',
              border: 'none',
              margin: 0
            }}
          >
            {saving ? 'Publishing...' : 'Publish'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
