import { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { Upload, X } from 'lucide-react';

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
 * Calm, understated modal (75/25 visual weight): light outline Edit from vX.Y CTA
 * paired with a muted dashed Upload .docx dropzone supporting whole-modal drop.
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
  const uploadBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [activeAction, setActiveAction] = useState<'copy' | 'upload' | null>(null);
  const [copyHovered, setCopyHovered] = useState(false);
  const [uploadHovered, setUploadHovered] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setIsDragging(false);
      setActiveAction(null);
      setCopyHovered(false);
      setUploadHovered(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!busy) setActiveAction(null);
  }, [busy]);

  const handleCopy = useCallback(() => {
    if (busy) return;
    setActiveAction('copy');
    onCreateCopy();
  }, [busy, onCreateCopy]);

  const handleFile = useCallback((file: File | undefined | null) => {
    if (!file || busy) return;
    setActiveAction('upload');
    onUploadDocx(file);
  }, [busy, onUploadDocx]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
        return;
      }
      if (e.key === 'Enter' && !busy) {
        const activeEl = document.activeElement;
        if (activeEl === uploadBtnRef.current || activeEl === closeBtnRef.current) return;
        e.preventDefault();
        handleCopy();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, busy, onClose, handleCopy]);

  if (!isOpen) return null;

  const isCopyBusy = busy && activeAction === 'copy';
  const isUploadBusy = busy && activeAction === 'upload';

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
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
        style={{
          width: '100%',
          maxWidth: '336px',
          background: 'var(--neutral-card)',
          borderRadius: '10px',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 12px 28px -8px rgba(15, 23, 42, 0.16)',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
          boxSizing: 'border-box'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.92rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            New Version
          </span>
          <button
            ref={closeBtnRef}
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
            <X size={16} />
          </button>
        </div>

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

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <button
            type="button"
            disabled={busy}
            onClick={handleCopy}
            onMouseEnter={() => !busy && setCopyHovered(true)}
            onMouseLeave={() => setCopyHovered(false)}
            style={{
              width: '100%',
              height: '38px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '7px',
              border: '1px solid var(--border-focus)',
              background: copyHovered && !busy ? 'var(--neutral-bg)' : 'var(--neutral-card)',
              color: 'var(--text-primary)',
              fontSize: '0.84rem',
              fontWeight: 600,
              boxShadow: 'none',
              margin: 0,
              opacity: isUploadBusy || isDragging ? 0.4 : 1,
              cursor: busy ? 'wait' : 'pointer',
              transition: 'background-color 0.1s ease'
            }}
          >
            {isCopyBusy ? (busyLabel || 'Creating draft...') : `Edit from ${fromVersion}`}
          </button>

          <button
            ref={uploadBtnRef}
            type="button"
            disabled={busy}
            onClick={() => !busy && fileInputRef.current?.click()}
            onMouseEnter={() => !busy && setUploadHovered(true)}
            onMouseLeave={() => setUploadHovered(false)}
            style={{
              width: '100%',
              height: '38px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
              borderRadius: '7px',
              border: isDragging
                ? '1px dashed var(--primary)'
                : (uploadHovered && !busy ? '1px dashed var(--text-muted)' : '1px dashed var(--neutral-border)'),
              background: 'transparent',
              color: isDragging
                ? 'var(--primary)'
                : (uploadHovered && !busy ? 'var(--text-secondary)' : 'var(--text-muted)'),
              fontSize: '0.82rem',
              fontWeight: 400,
              boxShadow: 'none',
              margin: 0,
              opacity: isCopyBusy ? 0.4 : 1,
              cursor: busy ? 'wait' : 'pointer'
            }}
          >
            <Upload size={14} />
            <span>
              {isUploadBusy
                ? (busyLabel || 'Importing .docx...')
                : isDragging
                  ? 'Drop to import'
                  : 'Upload .docx'}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
