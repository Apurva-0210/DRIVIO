import React, { useState, useEffect, useMemo } from 'react';
import api from '../utils/api';
import { resolveMediaUrl, DEFAULT_GALLERY } from '../utils/mediaUrl';
import LazyImage from '../components/LazyImage';
import EmptyState from '../components/EmptyState';
import { useDebounce } from '../hooks/useDebounce';
import { Search, Camera } from 'lucide-react';

export default function Gallery() {
  const [files, setFiles] = useState(DEFAULT_GALLERY);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);

  useEffect(() => {
    api
      .get('/gallery')
      .then((r) => {
        const arr = Array.isArray(r.data?.files) ? r.data.files : [];
        if (arr.length) {
          setFiles(
            arr.map((x) => ({
              name: x.name,
              title: x.title || x.name,
              url: x.url,
              source: x.source,
            }))
          );
        }
      })
      .catch(() => {
        setFiles(DEFAULT_GALLERY);
      });
  }, []);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => `${f.title} ${f.name}`.toLowerCase().includes(q));
  }, [files, debouncedSearch]);

  return (
    <div className="container py-5 gallery-page">
      <div
        className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4 pb-3 border-bottom"
        style={{ borderColor: 'var(--fe-border)' }}
      >
        <div>
          <h2 className="mb-1" style={{ fontSize: '1.375rem' }}>
            Fleet & Vehicle Gallery
          </h2>
          <div className="text-muted small">
            High-standard intercity multi-axle coaches, sleeper cabins, and terminal hubs
          </div>
        </div>
        <div className="d-flex align-items-center gap-2">
          <div className="input-group input-group-sm" style={{ width: 220 }}>
            <span className="input-group-text bg-transparent">
              <Search size={13} />
            </span>
            <input
              type="search"
              className="form-control"
              placeholder="Filter gallery…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Filter gallery images"
            />
          </div>
          <span className="badge badge-subtle-primary tabular-nums">
            {filtered.length} records
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Camera}
          title="No matching fleet photos"
          description={`No gallery items matched "${debouncedSearch}".`}
          actionLabel="Clear search"
          onAction={() => setSearch('')}
        />
      ) : (
        <div className="row row-cols-1 row-cols-sm-2 row-cols-md-3 row-cols-lg-4 g-3">
          {filtered.map((item) => (
            <div className="col" key={item.name}>
              <div
                className="gallery-card h-100"
                style={{
                  background: 'var(--fe-surface)',
                  border: '1px solid var(--fe-border)',
                  borderRadius: 'var(--fe-radius-md)',
                  overflow: 'hidden',
                  boxShadow: 'var(--fe-shadow-xs)',
                }}
              >
                <LazyImage
                  src={resolveMediaUrl(item)}
                  alt={item.title}
                  aspectRatio="4 / 3"
                />
                <div className="p-3">
                  <div
                    className="fw-medium text-truncate"
                    style={{ fontSize: '0.8125rem', color: 'var(--fe-text-primary)' }}
                  >
                    {item.title}
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.6875rem' }}>
                    Verified cabin inspection standard
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
