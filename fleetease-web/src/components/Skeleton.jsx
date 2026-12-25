import React from 'react';

export function SkeletonLine({ width = '100%', height = 14, className = '', style = {} }) {
  return (
    <div
      className={`skeleton ${className}`}
      aria-hidden="true"
      style={{ width, height, borderRadius: 6, ...style }}
    />
  );
}

export function SkeletonCard({ height = 120, lines = 3 }) {
  return (
    <div
      className="p-3 rounded"
      aria-hidden="true"
      style={{
        background: 'var(--fe-surface)',
        border: '1px solid var(--fe-border)',
        minHeight: height,
      }}
    >
      {Array.from({ length: lines }).map((_, idx) => (
        <SkeletonLine
          key={idx}
          width={idx === 0 ? '45%' : idx === lines - 1 ? '30%' : '75%'}
          height={idx === 0 ? 18 : 13}
          className={idx < lines - 1 ? 'mb-2' : ''}
        />
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 6 }) {
  return (
    <div className="table-responsive" aria-busy="true" aria-label="Loading table">
      <table className="table table-sm align-middle mb-0">
        <tbody>
          {Array.from({ length: rows }).map((_, rIdx) => (
            <tr key={rIdx}>
              {Array.from({ length: cols }).map((_, cIdx) => (
                <td key={cIdx}>
                  <SkeletonLine width={cIdx === 0 ? 64 : cIdx === cols - 1 ? 80 : '80%'} height={14} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="container py-4" aria-busy="true" aria-label="Loading page">
      <SkeletonLine width={240} height={26} className="mb-3" />
      <SkeletonLine width="60%" height={14} className="mb-4" />
      <div className="d-flex flex-column gap-3">
        <SkeletonCard height={110} lines={3} />
        <SkeletonCard height={110} lines={3} />
        <SkeletonCard height={110} lines={2} />
      </div>
    </div>
  );
}
