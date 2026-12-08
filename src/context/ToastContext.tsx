import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

interface ToastState {
  message: string;
  variant: ToastVariant;
}

interface ToastContextType {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

/**
 * Provides global non-blocking floating toast notifications across all routes.
 */
export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.variant === 'error' || toast.variant === 'warning' ? 4500 : 3000;
    const timer = setTimeout(() => {
      setToast(null);
    }, duration);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((message: string, variant: ToastVariant = 'success') => {
    setToast({ message, variant });
  }, []);

  const getToastStyle = (variant: ToastVariant): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: 'fixed',
      bottom: '24px',
      right: '24px',
      color: '#ffffff',
      padding: '0.8rem 1.25rem',
      borderRadius: '8px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
      zIndex: 1000000,
      fontSize: '0.88rem',
      fontWeight: 500,
      display: 'flex',
      alignItems: 'center',
      gap: '0.55rem',
      maxWidth: '420px',
      animation: 'toast-slide-in 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards'
    };
    if (variant === 'error') {
      return { ...base, backgroundColor: '#1e293b', borderLeft: '3px solid var(--danger, #dc2626)' };
    }
    if (variant === 'warning') {
      return { ...base, backgroundColor: '#1e293b', borderLeft: '3px solid var(--warning, #d97706)' };
    }
    if (variant === 'info') {
      return { ...base, backgroundColor: '#1e293b', borderLeft: '3px solid var(--primary, #0d9488)' };
    }
    return { ...base, backgroundColor: '#0f4c81' };
  };

  const renderGlyph = (variant: ToastVariant) => {
    if (variant === 'error') {
      return <span style={{ fontWeight: 700, color: 'var(--danger, #ef4444)' }}>!</span>;
    }
    if (variant === 'warning') {
      return <span style={{ fontWeight: 700, color: 'var(--warning, #f59e0b)' }}>!</span>;
    }
    if (variant === 'info') {
      return <span style={{ fontWeight: 700, color: 'var(--primary, #2dd4bf)' }}>i</span>;
    }
    return <span style={{ fontSize: '1.05rem', fontWeight: 'bold' }}>✓</span>;
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <div style={getToastStyle(toast.variant)}>
          {renderGlyph(toast.variant)}
          <span>{toast.message}</span>
        </div>
      )}
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextType {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
