/* eslint-disable no-restricted-globals */
/**
 * Scroll Offline-First Service Worker (strictly same-origin).
 * - Precaches app shell, icons, manifest, and vendored `/pdfjs/*` runtime.
 * - `scripts/stamp-sw.mjs` appends exported `/_expo/static/*` bundles at build time.
 * - Never intercepts cross-origin requests or `/api/*` paths.
 */
const CACHE_NAME = 'scroll-shell-v1';
const EXTRA_PRECACHE = /* __SCROLL_PRECACHE__ */ [];

const CORE_PRECACHE = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/pdfjs/loader.mjs',
  '/pdfjs/pdf.min.mjs',
  '/pdfjs/pdf.worker.min.mjs',
];

function isCacheableResponse(response) {
  return Boolean(response && response.ok && response.type === 'basic');
}

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/_expo/static/') ||
    pathname.startsWith('/pdfjs/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/assets/') ||
    pathname === '/manifest.webmanifest'
  );
}

self.addEventListener('install', (event) => {
  const urls = Array.from(new Set([...CORE_PRECACHE, ...EXTRA_PRECACHE]));
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          urls.map((url) =>
            cache.add(url).catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('scroll-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly same-origin; leave external hosts and API paths untouched.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // Navigation requests: network-first with SPA shell (`/`) offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.match(request).then((hit) => hit || cache.match('/')))
            .then(
              (fallback) =>
                fallback ||
                new Response('Scroll is offline. Open once online to cache the app shell.', {
                  status: 503,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                }),
            ),
        ),
    );
    return;
  }

  // Immutable static bundles, icons, manifest, and vendored PDF.js runtime: cache-first.
  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) {
            return cached;
          }
          return fetch(request).then((response) => {
            if (isCacheableResponse(response)) {
              cache.put(request, response.clone());
            }
            return response;
          });
        }),
      ),
    );
    return;
  }

  // Other same-origin GET resources: stale-while-revalidate.
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (isCacheableResponse(response)) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      }),
    ),
  );
});
