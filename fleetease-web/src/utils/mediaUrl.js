import { API_ORIGIN } from '../config/env';

const CDN_URL = (process.env.REACT_APP_CDN_URL || '').replace(/\/$/, '');

const ASSET_FILES = new Set([
  'Sameer1.jpg', 'Sameer2.jpg', 'Sameer3.jpg', 'Sameer4.jpg',
  'Sameer5.jpg', 'Sameer6.jpg', 'Sameer7.jpg', 'Sameer8.jpg',
  'Sameer1.webp', 'Sameer2.webp', 'Sameer3.webp', 'Sameer4.webp',
  'Sameer5.webp', 'Sameer6.webp', 'Sameer7.webp', 'Sameer8.webp',
  'sameer1.svg', 'sameer2.svg', 'sameer3.svg', 'sameer4.svg',
  'sameer5.svg', 'sameer6.svg', 'sameer7.svg', 'sameer8.svg',
  'sameer9.svg', 'sameer10.svg', 'sameer11.svg',
]);

function withCdn(pathStr) {
  if (!CDN_URL) return pathStr;
  return `${CDN_URL}${pathStr.startsWith('/') ? pathStr : '/' + pathStr}`;
}

/** Resolve gallery/bus image URL with optional CDN prefix and WebP preference. */
export function resolveMediaUrl(file) {
  if (!file) return '';
  const name = file.name || '';
  let url = file.url || '';

  if (!url && name) {
    url = ASSET_FILES.has(name) || /\.(jpg|jpeg|png|svg|webp)$/i.test(name)
      ? `/assets/${name}`
      : `/gallery/${name}`;
  }

  if (url.startsWith('http')) return url;

  if (url.startsWith('/assets/') || ASSET_FILES.has(name)) {
    const assetPath = url.startsWith('/assets/') ? url : `/assets/${name}`;
    return withCdn(assetPath);
  }

  if (url.startsWith('/gallery/')) {
    return CDN_URL ? withCdn(url) : `${API_ORIGIN}${url}`;
  }

  return withCdn(url.startsWith('/') ? url : `/assets/${url}`);
}

export const DEFAULT_GALLERY = [
  { name: 'Sameer1.webp', title: 'Fleet coach exterior', url: '/assets/Sameer1.webp', source: 'assets' },
  { name: 'Sameer2.webp', title: 'Sleeper coach interior', url: '/assets/Sameer2.webp', source: 'assets' },
  { name: 'Sameer3.webp', title: 'Highway journey', url: '/assets/Sameer3.webp', source: 'assets' },
  { name: 'Sameer4.webp', title: 'Comfort seating', url: '/assets/Sameer4.webp', source: 'assets' },
  { name: 'Sameer5.webp', title: 'Premium AC fleet', url: '/assets/Sameer5.webp', source: 'assets' },
  { name: 'Sameer6.webp', title: 'Night travel service', url: '/assets/Sameer6.webp', source: 'assets' },
  { name: 'Sameer7.webp', title: 'Clean and sanitized', url: '/assets/Sameer7.webp', source: 'assets' },
  { name: 'Sameer8.webp', title: 'Corporate charter bus', url: '/assets/Sameer8.webp', source: 'assets' },
  { name: 'sameer9.svg', title: 'Driver cabin', url: '/assets/sameer9.svg', source: 'assets' },
  { name: 'sameer10.svg', title: 'Bus terminal', url: '/assets/sameer10.svg', source: 'assets' },
  { name: 'sameer11.svg', title: 'Onboard amenities', url: '/assets/sameer11.svg', source: 'assets' },
];
