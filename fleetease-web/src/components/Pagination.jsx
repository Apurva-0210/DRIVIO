import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function Pagination({ page, totalPages, total, onPageChange }) {
  if (!totalPages || totalPages <= 1) return null;

  return (
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3">
      <div className="small text-muted tabular-nums">
        Page {page} of {totalPages}
        {typeof total === 'number' ? ` • ${total} total` : ''}
      </div>
      <div className="btn-group btn-group-sm" role="group" aria-label="Pagination">
        <button
          type="button"
          className="btn btn-outline-secondary d-flex align-items-center gap-1"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={14} />
          Prev
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary d-flex align-items-center gap-1"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
