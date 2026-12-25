import React, { useState } from 'react';

const FALLBACK_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="100%" height="100%" fill="#e6e9f2"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#64748b" font-family="sans-serif" font-size="14">DRIVIO Fleet</text></svg>'
  );

/**
 * CLS-safe, lazy-loaded image component with automatic WebP <picture> negotiation.
 */
export default function LazyImage({
  src,
  alt,
  aspectRatio = '4 / 3',
  className = '',
  style = {},
  imgStyle = {},
}) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);

  const safeSrc = error ? FALLBACK_SVG : src;
  const webpSrc =
    !error && typeof src === 'string' && /\.(jpe?g|png)(\?.*)?$/i.test(src)
      ? src.replace(/\.(jpe?g|png)(\?.*)?$/i, '.webp$2')
      : null;

  return (
    <div
      className={`lazy-img-shell ${className}`}
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio,
        overflow: 'hidden',
        background: 'var(--fe-surface-raised)',
        ...style,
      }}
    >
      {!loaded && (
        <div
          className="skeleton"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 0 }}
        />
      )}
      <picture>
        {webpSrc && <source srcSet={webpSrc} type="image/webp" />}
        <img
          src={safeSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setError(true);
            setLoaded(true);
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: loaded ? 1 : 0,
            transition: 'opacity 220ms ease',
            ...imgStyle,
          }}
        />
      </picture>
    </div>
  );
}
