import { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { X, Upload } from 'lucide-react';

interface NewVersionModalProps {
  isOpen: boolean;
  fromVersion: string;
  busy: boolean;
  busyLabel?: string;
  onClose: () => void;
  onUploadDocx: (file: File) => Promise<void>;
  onCreateCopy: () => Promise<void>;
}

/**
 * Word-first modal for creating a new draft version from a Legal-revised .docx (80% primary path)
 * or cloning the current version directly for minor in-editor edits (20% fallback).
 */
export default function NewVersionModal({
  isOpen,
  fromVersion,
  busy,
  busyLabel,
  onClose,
  onUploadDocx,
  onCreateCopy
}: NewVersionModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isOpen) setIsDragging(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  const handleFile = (file: File | undefined | null) => {
    if (!file || busy) return;
    onUploadDocx(file);
  };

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
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '430px',
          background: 'var(--neutral-card)',
          borderRadius: '10px',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 20px 38px -8px rgba(15, 23, 42, 0.22)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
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
            New Version
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: busy ? 'not-allowed' : 'pointer',
              padding: '0.2rem',
              display: 'flex',
              margin: 0
            }}
          >
            <X size={17} />
          </button>
        </div>

        <div style={{ padding: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".docx"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFile(f);
            }}
          />

          <div
            role="button"
            tabIndex={0}
            aria-disabled={busy}
            onClick={() => !busy && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (!busy && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            style={{
              background: 'var(--neutral-bg)',
              borderRadius: '8px',
              border: `1.5px dashed ${isDragging ? 'var(--primary)' : 'var(--text-muted)'}`,
              padding: '2rem 1.25rem',
              textAlign: 'center',
              cursor: busy ? 'wait' : 'pointer',
              transition: 'border-color 0.15s ease'
            }}
          >
            <Upload
              size={24}
              style={{
                color: isDragging ? 'var(--primary)' : 'var(--text-muted)',
                marginBottom: '0.55rem'
              }}
            />
            <div style={{ fontSize: '0.88rem', fontWeight: 500, color: 'var(--text-primary)' }}>
              {busy ? (busyLabel || 'Importing .docx...') : 'Drop updated .docx, or click to browse'}
            </div>
          </div>

          <div style={{ textAlign: 'center' }}>
            <button
              type="button"
              disabled={busy}
              onClick={onCreateCopy}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-secondary)',
                fontSize: '0.79rem',
                fontWeight: 500,
                cursor: busy ? 'not-allowed' : 'pointer',
                padding: '0.2rem 0.4rem',
                margin: 0
              }}
              onMouseEnter={(e) => {
                if (!busy) e.currentTarget.style.color = 'var(--primary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--text-secondary)';
              }}
            >
              Or edit a copy of {fromVersion} directly &rarr;
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
