import React, { useState, useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X, Undo2 } from 'lucide-react';

export default function ToastHost() {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    const handler = (e) => {
      const detail = e.detail || {};
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const duration = detail.duration || (detail.onUndo ? 6000 : 3500);
      setToasts((ts) => [...ts, { id, ...detail }]);
      setTimeout(() => {
        setToasts((ts) => ts.filter((t) => t.id !== id));
      }, duration);
    };
    window.addEventListener('toast', handler);
    return () => window.removeEventListener('toast', handler);
  }, []);

  const remove = (id) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  };

  if (!toasts.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      style={{
        position: 'fixed',
        right: 20,
        bottom: 20,
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        maxWidth: 'min(400px, calc(100vw - 32px))',
      }}
    >
      {toasts.map((t) => {
        const isError = t.variant === 'error' || t.variant === 'danger';
        const isSuccess = t.variant === 'success';

        return (
          <div
            key={t.id}
            style={{
              background: 'var(--fe-surface)',
              border: `1px solid ${isError ? 'var(--fe-danger-border)' : isSuccess ? 'var(--fe-success-border)' : 'var(--fe-border)'}`,
              borderRadius: 'var(--fe-radius-md)',
              padding: '10px 14px',
              boxShadow: 'var(--fe-shadow-md)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: '0.875rem',
              color: 'var(--fe-text-primary)',
            }}
          >
            {isError ? (
              <AlertCircle size={18} color="var(--fe-danger)" style={{ flexShrink: 0 }} />
            ) : isSuccess ? (
              <CheckCircle2 size={18} color="var(--fe-success)" style={{ flexShrink: 0 }} />
            ) : (
              <Info size={18} color="var(--fe-accent)" style={{ flexShrink: 0 }} />
            )}
            <div style={{ flex: 1, lineHeight: 1.4 }}>{t.message || 'Notification'}</div>
            {typeof t.onUndo === 'function' && (
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 py-0 px-2"
                style={{ fontSize: '0.75rem', height: 26, flexShrink: 0 }}
                onClick={() => {
                  remove(t.id);
                  t.onUndo();
                }}
              >
                <Undo2 size={12} />
                <span>{t.undoLabel || 'Undo'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => remove(t.id)}
              style={{
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: 'var(--fe-text-muted)',
                padding: 0,
                display: 'flex',
              }}
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export const toast = (message, variant = 'success', duration = 3500) => {
  const ev = new CustomEvent('toast', { detail: { message, variant, duration } });
  window.dispatchEvent(ev);
};

export const toastUndo = (message, onUndo, options = {}) => {
  const ev = new CustomEvent('toast', {
    detail: {
      message,
      variant: options.variant || 'info',
      duration: options.duration || 6500,
      onUndo,
      undoLabel: options.undoLabel || 'Undo',
    },
  });
  window.dispatchEvent(ev);
};
