import React from 'react';
import { Inbox } from 'lucide-react';

export default function EmptyState({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  description = 'Try adjusting your search or filters to see results.',
  actionLabel = null,
  onAction = null,
}) {
  return (
    <div
      className="text-center py-5 px-3 rounded"
      style={{
        background: 'var(--fe-surface)',
        border: '1px solid var(--fe-border)',
        color: 'var(--fe-text-secondary)',
      }}
    >
      <div
        className="mx-auto mb-3 d-flex align-items-center justify-content-center rounded-circle"
        style={{
          width: 48,
          height: 48,
          background: 'var(--fe-surface-raised)',
          color: 'var(--fe-text-muted)',
        }}
      >
        <Icon size={22} />
      </div>
      <h5 className="mb-1" style={{ color: 'var(--fe-text-primary)', fontSize: '1rem' }}>
        {title}
      </h5>
      <p className="small mb-3 mx-auto" style={{ maxWidth: 420, color: 'var(--fe-text-secondary)' }}>
        {description}
      </p>
      {actionLabel && onAction && (
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
