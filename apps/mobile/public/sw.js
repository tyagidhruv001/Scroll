/* eslint-disable no-restricted-globals */
/**
 * Scroll Offline-First Service Worker (strictly same-origin).
 * - Atomic fail-closed install for REQUIRED_PRECACHE + stamped essential JS bundles.
 * - Graceful best-effort install for OPTIONAL_PRECACHE (icons).
 * - PDF.js runtime (`/pdfjs/*`), fonts, and large images are cached on demand
 *   to keep initial installation fast and lightweight.
 * - Never intercepts cross-origin requests, `/api/*`, or `.pdf` files.
 */
const CACHE_NAME = 'scroll-shell-v1';
const EXTRA_REQUIRED_PRECACHE = /* __SCROLL_REQUIRED_PRECACHE__ */ [];

const REQUIRED_PRECACHE = ['/', '/manifest.webmanifest'];

const OPTIONAL_PRECACHE = [
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

function hasNoStoreHeader(response) {
  const cc = response.headers ? response.headers.get('cache-control') || '' : '';
  return /\bno-store\b/i.test(cc);
}

function isCacheableResponse(response) {
  return Boolean(
    response &&
      response.ok &&
      response.type === 'basic' &&
      !response.redirected &&
      !hasNoStoreHeader(response),
  );
}

function isHtmlNavigationResponse(response) {
  if (!isCacheableResponse(response)) {
    return false;
  }
  const ct = response.headers ? response.headers.get('content-type') || '' : '';
  return ct.toLowerCase().includes('text/html');
}

function isStaticAssetPath(pathname) {
  if (pathname.toLowerCase().endsWith('.pdf')) {
    return false;
  }
  return (
    pathname.startsWith('/_expo/static/') ||
    pathname.startsWith('/pdfjs/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/assets/') ||
    pathname === '/manifest.webmanifest'
  );
}

function isSameOriginFontPath(pathname) {
  return /\.(?:woff2?|ttf|otf|eot)$/i.test(pathname);
}

function offlineFallbackResponse() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Scroll — Offline</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#fff;font-family:system-ui,sans-serif;padding:24px;text-align:center}
  main{max-width:360px;border:1px solid #474646;border-radius:16px;padding:24px}
  h1{font-size:22px;margin:0 0 8px;font-weight:600}
  p{font-size:14px;line-height:1.5;color:#c8c6c5;margin:0 0 16px}
  a{display:inline-block;padding:10px 18px;border-radius:999px;background:#fff;color:#000;text-decoration:none;font-size:14px;font-weight:600}
</style>
</head>
<body>
<main>
  <h1>Scroll is offline</h1>
  <p>Open Scroll once while connected to finish caching the app shell for offline reading.</p>
  <a href="/">Retry</a>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

self.addEventListener('install', (event) => {
  const requiredUrls = Array.from(
    new Set([...REQUIRED_PRECACHE, ...EXTRA_REQUIRED_PRECACHE]),
  );
  const optionalUrls = Array.from(new Set(OPTIONAL_PRECACHE));

  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        // Mandatory shell + essential JS: ANY failure aborts install and deletes partial cache.
        cache
          .addAll(requiredUrls)
          .then(() =>
            // Optional assets may fail gracefully without breaking offline installation.
            Promise.allSettled(optionalUrls.map((url) => cache.add(url))),
          )
          .catch((err) =>
            caches.delete(CACHE_NAME).then(
              () => Promise.reject(err),
              () => Promise.reject(err),
            ),
          ),
      )
      .then(() => {
        // Activate immediately only on first install; updates wait for explicit SKIP_WAITING
        // or tab close so running tabs do not lose lazy chunks mid-session.
        if (!self.registration || !self.registration.active) {
          return self.skipWaiting();
        }
        return undefined;
      }),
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
  if (!event.data || event.data.type !== 'SKIP_WAITING') {
    return;
  }
  if (event.origin && event.origin !== self.location.origin) {
    return;
  }
  if (event.source && typeof event.source.url === 'string') {
    try {
      if (new URL(event.source.url).origin !== self.location.origin) {
        return;
      }
    } catch {
      return;
    }
  }
  self.skipWaiting();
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

  // Strictly same-origin; leave external hosts, API routes, and raw PDFs untouched.
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.toLowerCase().endsWith('.pdf')
  ) {
    return;
  }

  // Navigation requests (incl. deep links like /reader/123):
  // network-first, updating canonical SPA shell `/` ONLY for valid non-redirected HTML.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isHtmlNavigationResponse(response)) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .open(CACHE_NAME)
            .then((cache) =>
              cache
                .match('/', { ignoreSearch: true })
                .then((shell) => shell || cache.match(request, { ignoreSearch: true })),
            )
            .then((fallback) => fallback || offlineFallbackResponse()),
        ),
    );
    return;
  }

  // Immutable static bundles, on-demand PDF.js runtime, fonts, icons, manifest: cache-first.
  if (isStaticAssetPath(url.pathname) || isSameOriginFontPath(url.pathname)) {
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
});
