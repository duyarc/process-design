import { useEffect, useRef } from 'react';
import { AlertCircle, RefreshCw, Save } from 'lucide-react';
import type { AutoSaveStatus } from '../../hooks/useAutoSave';

interface AutoSaveButtonProps {
  saveState: AutoSaveStatus;
  isDirty: boolean;
  errorMessage?: string | null;
  disabled?: boolean;
  shortcutEnabled?: boolean;
  onSave: () => void;
}

/**
 * Word-inspired combined Auto-Save + Manual Save icon button with Ctrl+S / Cmd+S shortcut.
 */
export default function AutoSaveButton({
  saveState,
  isDirty,
  errorMessage,
  disabled = false,
  shortcutEnabled = true,
  onSave
}: AutoSaveButtonProps) {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    if (!shortcutEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!disabled && saveState !== 'saving') {
          onSaveRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disabled, saveState, shortcutEnabled]);

  const title =
    saveState === 'saving'
      ? 'Saving...'
      : saveState === 'error'
        ? `${errorMessage ? `${errorMessage} · ` : 'Save failed · '}Retry (Ctrl+S)`
        : isDirty
          ? 'Save (Ctrl+S)'
          : 'Auto-save on · Save (Ctrl+S)';

  const iconColor =
    saveState === 'error'
      ? 'var(--danger)'
      : saveState === 'saving'
        ? 'var(--primary)'
        : isDirty
          ? 'var(--text-primary)'
          : 'var(--text-secondary)';

  return (
    <button
      type="button"
      className="header-icon-btn"
      disabled={disabled || saveState === 'saving'}
      title={title}
      aria-label={title}
      onClick={() => {
        if (!disabled && saveState !== 'saving') {
          onSave();
        }
      }}
      style={{ position: 'relative' }}
    >
      <Save size={15} style={{ color: iconColor }} />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          right: '3px',
          bottom: '3px',
          width: '12px',
          height: '12px',
          borderRadius: '50%',
          background: '#ffffff',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none'
        }}
      >
        {saveState === 'saving' ? (
          <RefreshCw
            size={9}
            strokeWidth={2.5}
            style={{ color: 'var(--primary)', animation: 'spin 0.9s linear infinite' }}
          />
        ) : saveState === 'error' ? (
          <AlertCircle size={10} strokeWidth={2.4} style={{ color: 'var(--danger)' }} />
        ) : isDirty ? (
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              border: '1.5px solid var(--warning)',
              background: '#ffffff'
            }}
          />
        ) : (
          <RefreshCw size={9} strokeWidth={2.5} style={{ color: 'var(--primary)' }} />
        )}
      </span>
    </button>
  );
}
