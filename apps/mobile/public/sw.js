/* eslint-disable no-restricted-globals */
/**
 * Scroll Offline-First Service Worker (strictly same-origin).
 * - Atomic fail-closed install for REQUIRED_PRECACHE + stamped essential JS bundles.
 * - Separate bounded RUNTIME_CACHE_NAME with actual byte accounting and true LRU eviction.
 * - Safe update transitions: retains active/previous shell caches while clients execute old JS.
 * - Protects /pdfjs/ runtime entries while active PDF processing is reported.
 * - Never intercepts cross-origin requests, /api/*, or .pdf files.
 */
const CACHE_NAME = 'scroll-shell-v1';
const RUNTIME_CACHE_NAME = 'scroll-runtime-v1';
const RUNTIME_META_CACHE_NAME = 'scroll-runtime-meta-v1';
const RUNTIME_META_KEY = '/__scroll_runtime_meta__';
const SHELL_CACHE_PREFIX = 'scroll-shell-';
const MAX_RUNTIME_ENTRIES = 60;
const MAX_RUNTIME_BYTES = 16 * 1024 * 1024;
const EXTRA_REQUIRED_PRECACHE = /* __SCROLL_REQUIRED_PRECACHE__ */ [];

const REQUIRED_PRECACHE = ['/', '/manifest.webmanifest'];

const OPTIONAL_PRECACHE = [
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const clientVersions = new Map();
const runtimeMeta = new Map();
let runtimeMetaLoaded = false;
let accessTick = 0;
let pdfProcessingActive = false;

function nextAccessTick() {
  accessTick += 1;
  return Date.now() * 1000 + (accessTick % 1000);
}

function normalizeCacheKey(req) {
  const raw = typeof req === 'string' ? req : req && req.url ? req.url : '';
  try {
    const u = new URL(raw, self.location.origin);
    return u.pathname + u.search;
  } catch {
    return raw;
  }
}

function isPdfJsRuntimeKey(key) {
  return typeof key === 'string' && key.startsWith('/pdfjs/');
}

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
  if (!isCacheableResponse(response) || response.status !== 200) {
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

function isSameOriginMessage(event) {
  if (event.origin && event.origin !== self.location.origin) {
    return false;
  }
  if (event.source && typeof event.source.url === 'string') {
    try {
      if (new URL(event.source.url).origin !== self.location.origin) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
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

function parseContentLength(response) {
  const lenHeader = response && response.headers ? response.headers.get('content-length') : null;
  if (!lenHeader) {
    return null;
  }
  const parsed = parseInt(lenHeader, 10);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return null;
}

function measureResponseBytes(response) {
  if (!response) {
    return Promise.resolve(0);
  }
  const headerBytes = parseContentLength(response);
  if (headerBytes !== null) {
    return Promise.resolve(headerBytes);
  }
  // No Content-Length: measure actual payload bytes safely with a hard ceiling.
  try {
    const copy = typeof response.clone === 'function' ? response.clone() : response;
    if (copy.body && typeof copy.body.getReader === 'function') {
      const reader = copy.body.getReader();
      let total = 0;
      const readNext = () =>
        reader.read().then(({ value, done }) => {
          if (done) {
            return total;
          }
          total += value && typeof value.byteLength === 'number' ? value.byteLength : 0;
          if (total > MAX_RUNTIME_BYTES) {
            return Promise.resolve()
              .then(() => reader.cancel())
              .catch(() => undefined)
              .then(() => total);
          }
          return readNext();
        });
      return readNext().catch(() => 0);
    }
    if (typeof copy.arrayBuffer === 'function') {
      return copy.arrayBuffer().then(
        (buf) => (buf && typeof buf.byteLength === 'number' ? buf.byteLength : 0),
        () => 0,
      );
    }
    if (typeof copy.text === 'function') {
      return copy.text().then(
        (str) => (typeof str === 'string' ? str.length : 0),
        () => 0,
      );
    }
  } catch {
    return Promise.resolve(0);
  }
  return Promise.resolve(0);
}

function loadRuntimeMeta() {
  if (runtimeMetaLoaded) {
    return Promise.resolve();
  }
  runtimeMetaLoaded = true;
  if (typeof caches === 'undefined' || typeof caches.open !== 'function') {
    return Promise.resolve();
  }
  return caches
    .open(RUNTIME_META_CACHE_NAME)
    .then((metaCache) => metaCache.match(RUNTIME_META_KEY))
    .then((res) => (res && typeof res.text === 'function' ? res.text() : null))
    .then((raw) => {
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      Object.keys(parsed).forEach((key) => {
        const entry = parsed[key];
        if (
          entry &&
          typeof entry.bytes === 'number' &&
          Number.isFinite(entry.bytes) &&
          typeof entry.lastAccess === 'number'
        ) {
          if (!runtimeMeta.has(key)) {
            runtimeMeta.set(key, { bytes: entry.bytes, lastAccess: entry.lastAccess });
          }
        }
      });
    })
    .catch(() => undefined);
}

function persistRuntimeMeta() {
  if (typeof caches === 'undefined' || typeof caches.open !== 'function') {
    return Promise.resolve();
  }
  const obj = {};
  runtimeMeta.forEach((val, key) => {
    obj[key] = val;
  });
  return caches
    .open(RUNTIME_META_CACHE_NAME)
    .then((metaCache) =>
      metaCache.put(
        RUNTIME_META_KEY,
        new Response(JSON.stringify(obj), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    .catch(() => undefined);
}

function touchRuntimeEntry(req, knownBytes) {
  const key = normalizeCacheKey(req);
  const existing = runtimeMeta.get(key);
  const bytes =
    typeof knownBytes === 'number' && Number.isFinite(knownBytes)
      ? knownBytes
      : existing
        ? existing.bytes
        : 0;
  runtimeMeta.set(key, { bytes, lastAccess: nextAccessTick() });
}

function trimRuntimeCache(cache) {
  if (!cache || typeof cache.keys !== 'function' || typeof cache.delete !== 'function') {
    return Promise.resolve();
  }
  return loadRuntimeMeta()
    .then(() => cache.keys())
    .then((requests) => {
      if (!requests || requests.length === 0) {
        runtimeMeta.clear();
        return persistRuntimeMeta();
      }
      return Promise.all(
        requests.map((req, idx) => {
          const key = normalizeCacheKey(req);
          const meta = runtimeMeta.get(key);
          if (meta && meta.bytes > 0) {
            return Promise.resolve({ req, key, bytes: meta.bytes, lastAccess: meta.lastAccess });
          }
          return cache.match(req).then(
            (res) =>
              measureResponseBytes(res).then((bytes) => {
                // Unknown legacy entries default to insertion index (< Date.now()*1000) so newly
                // accessed/inserted entries are never mistakenly evicted ahead of older unindexed ones.
                const tick = meta ? meta.lastAccess : idx;
                runtimeMeta.set(key, { bytes, lastAccess: tick });
                return { req, key, bytes, lastAccess: tick };
              }),
            () => ({ req, key, bytes: 0, lastAccess: meta ? meta.lastAccess : 0 }),
          );
        }),
      ).then((entries) => {
        const liveKeys = new Set(entries.map((e) => e.key));
        Array.from(runtimeMeta.keys()).forEach((k) => {
          if (!liveKeys.has(k)) {
            runtimeMeta.delete(k);
          }
        });

        let totalBytes = 0;
        for (let i = 0; i < entries.length; i += 1) {
          totalBytes += entries[i].bytes;
        }

        // True LRU order (oldest lastAccess evicted first); protect /pdfjs/ assets while active.
        const sorted = entries.slice().sort((a, b) => {
          const aPinned = pdfProcessingActive && isPdfJsRuntimeKey(a.key) ? 1 : 0;
          const bPinned = pdfProcessingActive && isPdfJsRuntimeKey(b.key) ? 1 : 0;
          if (aPinned !== bPinned) {
            return aPinned - bPinned;
          }
          return a.lastAccess - b.lastAccess;
        });

        const deletions = [];
        let remainingCount = sorted.length;
        for (let i = 0; i < sorted.length; i += 1) {
          if (remainingCount <= MAX_RUNTIME_ENTRIES && totalBytes <= MAX_RUNTIME_BYTES) {
            break;
          }
          const victim = sorted[i];
          if (pdfProcessingActive && isPdfJsRuntimeKey(victim.key)) {
            continue;
          }
          remainingCount -= 1;
          totalBytes = Math.max(0, totalBytes - victim.bytes);
          runtimeMeta.delete(victim.key);
          deletions.push(cache.delete(victim.req).catch(() => false));
        }

        return Promise.all(deletions).then(() => persistRuntimeMeta());
      });
    })
    .catch(() => undefined);
}

function cleanupObsoleteShellCaches() {
  const activeClientsPromise =
    self.clients && typeof self.clients.matchAll === 'function'
      ? self.clients
          .matchAll({ includeUncontrolled: true, type: 'window' })
          .catch(() => [])
      : Promise.resolve([]);

  return Promise.all([caches.keys(), activeClientsPromise]).then(([keys, activeClients]) => {
    const shellKeys = keys.filter((key) => key.startsWith(SHELL_CACHE_PREFIX));
    const retained = new Set([CACHE_NAME]);

    const liveIds = new Set();
    let hasUntrackedOtherClient = false;
    for (let i = 0; i < activeClients.length; i += 1) {
      const client = activeClients[i];
      if (!client || !client.id) {
        hasUntrackedOtherClient = true;
        continue;
      }
      liveIds.add(client.id);
      const version = clientVersions.get(client.id);
      if (version && version.startsWith(SHELL_CACHE_PREFIX)) {
        retained.add(version);
      } else if (version !== CACHE_NAME) {
        hasUntrackedOtherClient = true;
      }
    }
    Array.from(clientVersions.keys()).forEach((cid) => {
      if (!liveIds.has(cid)) {
        clientVersions.delete(cid);
      }
    });

    if (hasUntrackedOtherClient) {
      const olderShells = shellKeys.filter((k) => k !== CACHE_NAME);
      if (olderShells.length > 0) {
        retained.add(olderShells[olderShells.length - 1]);
      }
    }

    return Promise.all(
      shellKeys
        .filter((key) => !retained.has(key))
        .map((key) => caches.delete(key).catch(() => false)),
    );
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
        cache
          .addAll(requiredUrls)
          .then(() =>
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
        if (!self.registration || !self.registration.active) {
          return self.skipWaiting();
        }
        return undefined;
      }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    cleanupObsoleteShellCaches().then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') {
    return;
  }
  if (!isSameOriginMessage(event)) {
    return;
  }
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'GET_VERSION') {
    if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage({ type: 'VERSION', cacheName: CACHE_NAME });
    }
    return;
  }
  if (event.data.type === 'PDF_PROCESSING_ACTIVE') {
    pdfProcessingActive = Boolean(event.data.active);
    return;
  }
  if (event.data.type === 'CLIENT_VERSION') {
    if (
      event.source &&
      typeof event.source.id === 'string' &&
      typeof event.data.cacheName === 'string' &&
      event.data.cacheName.startsWith(SHELL_CACHE_PREFIX)
    ) {
      clientVersions.set(event.source.id, event.data.cacheName);
    }
    return;
  }
  if (event.data.type === 'CLEANUP_OLD_CACHES' && typeof event.waitUntil === 'function') {
    event.waitUntil(cleanupObsoleteShellCaches());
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

  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.toLowerCase().endsWith('.pdf')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isHtmlNavigationResponse(response)) {
            const copy = response.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put('/', copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() =>
          caches
            .open(CACHE_NAME)
            .then((shellCache) =>
              shellCache
                .match('/', { ignoreSearch: true })
                .then((shell) => shell || shellCache.match(request, { ignoreSearch: true })),
            )
            .then((fallback) => fallback || offlineFallbackResponse()),
        ),
    );
    return;
  }

  if (isStaticAssetPath(url.pathname) || isSameOriginFontPath(url.pathname)) {
    const isShellBundle = url.pathname.startsWith('/_expo/static/js/') || url.pathname === '/manifest.webmanifest';
    const targetCacheName = isShellBundle ? CACHE_NAME : RUNTIME_CACHE_NAME;

    event.respondWith(
      caches.open(CACHE_NAME).then((shellCache) =>
        shellCache.match(request).then((shellHit) => {
          if (shellHit) {
            return shellHit;
          }
          return caches.open(RUNTIME_CACHE_NAME).then((runtimeCache) =>
            runtimeCache.match(request).then((runtimeHit) => {
              if (runtimeHit) {
                void loadRuntimeMeta()
                  .then(() => {
                    touchRuntimeEntry(request);
                    return persistRuntimeMeta();
                  })
                  .catch(() => undefined);
                return runtimeHit;
              }
              return fetch(request).then((response) => {
                if (isCacheableResponse(response)) {
                  const destCache = targetCacheName === CACHE_NAME ? shellCache : runtimeCache;
                  if (targetCacheName === RUNTIME_CACHE_NAME) {
                    const cacheCopy = response.clone();
                    void loadRuntimeMeta()
                      .then(() => measureResponseBytes(response))
                      .then((entryBytes) => {
                        if (entryBytes > MAX_RUNTIME_BYTES) {
                          return undefined;
                        }
                        return destCache.put(request, cacheCopy).then(() => {
                          touchRuntimeEntry(request, entryBytes);
                          return trimRuntimeCache(runtimeCache);
                        });
                      })
                      .catch(() => undefined);
                  } else {
                    void destCache.put(request, response.clone()).catch(() => undefined);
                  }
                }
                return response;
              });
            }),
          );
        }),
      ),
    );
  }
});
