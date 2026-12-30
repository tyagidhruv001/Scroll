import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { stampServiceWorker } from './stamp-sw.mjs';

const ORIGIN = 'https://scroll.example';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SW_PATH = path.resolve(SCRIPT_DIR, '../public/sw.js');

function createSwHarness(swSource, options = {}) {
  const listeners = new Map();
  const stores = new Map(options.initialStores ?? []);
  let skipWaitingCalls = 0;
  let claimCalls = 0;

  const normalizeKey = (req) => {
    const raw = typeof req === 'string' ? req : req.url;
    const u = new URL(raw, ORIGIN);
    return u.pathname + u.search;
  };

  const makeCache = (name) => {
    if (!stores.has(name)) {
      stores.set(name, new Map());
    }
    const map = stores.get(name);
    return {
      async add(url) {
        const res = await fetchFn(url);
        if (!res || !res.ok) {
          throw new Error(`Failed to fetch ${url}`);
        }
        map.set(normalizeKey(url), res);
      },
      async addAll(urls) {
        for (const url of urls) {
          await this.add(url);
        }
      },
      async put(req, res) {
        map.set(normalizeKey(req), res);
      },
      async match(req, matchOpts) {
        const key = normalizeKey(req);
        if (matchOpts?.ignoreSearch) {
          const targetPath = key.split('?')[0];
          for (const [storedKey, val] of map.entries()) {
            if (storedKey.split('?')[0] === targetPath) {
              return val;
            }
          }
          return undefined;
        }
        return map.get(key);
      },
      async keys() {
        return Array.from(map.keys()).map((k) => ({ url: new URL(k, ORIGIN).href }));
      },
      async delete(req) {
        return map.delete(normalizeKey(req));
      },
    };
  };

  const caches = {
    async open(name) {
      return makeCache(name);
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name) {
      return stores.delete(name);
    },
  };

  const fetchFn =
    options.fetch ??
    (async (req) => {
      const key = normalizeKey(req);
      return makeResponse(key, 200, key === '/' || key.startsWith('/reader/') ? 'text/html' : 'application/javascript');
    });

  const self = {
    location: { origin: ORIGIN },
    registration: { active: options.hasActiveWorker ? {} : null },
    clients: {
      async claim() {
        claimCalls += 1;
      },
      async matchAll() {
        return options.clients ?? [];
      },
    },
    skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
  };

  class FakeResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type ?? 'basic';
      this.redirected = Boolean(init.redirected);
      const rawHeaders = new Map(
        Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
      );
      this.headers = {
        get: (name) => rawHeaders.get(name.toLowerCase()) ?? null,
      };
    }
    clone() {
      return new FakeResponse(this._body, {
        status: this.status,
        type: this.type,
        redirected: this.redirected,
        headers: {
          'content-type': this.headers.get('content-type') ?? '',
          'cache-control': this.headers.get('cache-control') ?? '',
          ...(this.headers.get('content-length')
            ? { 'content-length': this.headers.get('content-length') }
            : {}),
        },
      });
    }
    async text() {
      return String(this._body ?? '');
    }
  }

  vm.runInNewContext(swSource, {
    self,
    caches,
    fetch: fetchFn,
    URL,
    Response: FakeResponse,
    Promise,
    Set,
    Map,
    Array,
    Boolean,
    Number,
    Math,
    Object,
    parseInt,
    Date,
    JSON,
  });

  async function dispatchLifecycle(type, data) {
    const handler = listeners.get(type);
    assert.ok(handler, `Missing ${type} listener`);
    let waited = Promise.resolve();
    handler({
      data,
      waitUntil(p) {
        waited = p;
      },
    });
    await waited;
  }

  async function dispatchMessage(data, sourceUrl, origin, sourceId, postMessageSpy) {
    const handler = listeners.get('message');
    assert.ok(handler, 'Missing message listener');
    let waited = Promise.resolve();
    handler({
      data,
      origin,
      source: sourceUrl || sourceId || postMessageSpy ? { url: sourceUrl, id: sourceId, postMessage: postMessageSpy } : undefined,
      waitUntil(p) {
        waited = p;
      },
    });
    await waited;
  }

  function dispatchFetch(url, init = {}) {
    const handler = listeners.get('fetch');
    assert.ok(handler, 'Missing fetch listener');
    let respondedWith = null;
    handler({
      request: {
        url,
        method: init.method ?? 'GET',
        mode: init.mode ?? 'cors',
      },
      respondWith(p) {
        respondedWith = p;
      },
    });
    return respondedWith;
  }

  return {
    stores,
    dispatchLifecycle,
    dispatchMessage,
    dispatchFetch,
    makeResponse: (body, status = 200, contentType = 'text/html', extra = {}) =>
      new FakeResponse(body, {
        status,
        type: extra.type ?? 'basic',
        redirected: extra.redirected ?? false,
        headers: {
          'content-type': contentType,
          ...(extra.cacheControl ? { 'cache-control': extra.cacheControl } : {}),
          ...(extra.contentLength !== undefined ? { 'content-length': String(extra.contentLength) } : {}),
        },
      }),
    get skipWaitingCalls() {
      return skipWaitingCalls;
    },
    get claimCalls() {
      return claimCalls;
    },
  };
}

function makeResponse(body, status, contentType) {
  return {
    _body: body,
    status,
    ok: status >= 200 && status < 300,
    type: 'basic',
    redirected: false,
    headers: {
      get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    clone() {
      return makeResponse(body, status, contentType);
    },
    async text() {
      return String(body);
    },
  };
}

async function runTests() {
  const swTemplate = fs.readFileSync(SW_PATH, 'utf8');

  // 1. P0-1: Required asset failure MUST fail install, delete partial cache, and NOT call skipWaiting.
  {
    const stamped = swTemplate.replace(
      'const EXTRA_REQUIRED_PRECACHE = /* __SCROLL_REQUIRED_PRECACHE__ */ [];',
      'const EXTRA_REQUIRED_PRECACHE = ["/_expo/static/js/web/app.js"];',
    );
    const harness = createSwHarness(stamped, {
      fetch: async (url) => {
        if (String(url).includes('app.js')) {
          return makeResponse('boom', 500, 'application/javascript');
        }
        return makeResponse('ok', 200, 'text/html');
      },
    });
    await assert.rejects(() => harness.dispatchLifecycle('install'));
    assert.equal(harness.stores.has('scroll-shell-v1'), false, 'partial cache must be deleted');
    assert.equal(harness.skipWaitingCalls, 0, 'skipWaiting must not run on failed install');
  }

  // 2. P0-1: Optional icon failure must NOT fail install when all required assets succeed.
  {
    const harness = createSwHarness(swTemplate, {
      fetch: async (url) => {
        if (String(url).includes('/icons/')) {
          return makeResponse('missing', 404, 'text/plain');
        }
        return makeResponse('ok', 200, 'text/html');
      },
    });
    await harness.dispatchLifecycle('install');
    assert.equal(harness.stores.has('scroll-shell-v1'), true);
    assert.equal(harness.skipWaitingCalls, 1);
  }

  // 3. Update safety: existing active SW waits until explicit same-origin SKIP_WAITING.
  {
    const harness = createSwHarness(swTemplate, { hasActiveWorker: true });
    await harness.dispatchLifecycle('install');
    assert.equal(harness.skipWaitingCalls, 0);
    harness.dispatchMessage({ type: 'SKIP_WAITING' }, 'https://evil.example/frame');
    assert.equal(harness.skipWaitingCalls, 0, 'cross-origin source.url SKIP_WAITING must be ignored');
    harness.dispatchMessage({ type: 'SKIP_WAITING' }, undefined, 'https://evil.example');
    assert.equal(harness.skipWaitingCalls, 0, 'cross-origin event.origin SKIP_WAITING must be ignored');
    harness.dispatchMessage({ type: 'SKIP_WAITING' }, `${ORIGIN}/`, ORIGIN);
    assert.equal(harness.skipWaitingCalls, 1);
  }

  // 4. P1-2: Deep link navigation offline fallback, non-HTML / redirected guard, and uncached 503 HTML.
  {
    const harness = createSwHarness(swTemplate, {
      fetch: async (req) => {
        const u = typeof req === 'string' ? req : req.url;
        if (u.includes('/reader/bad-html')) {
          return harness.makeResponse('{"err":true}', 200, 'application/json');
        }
        if (u.includes('/reader/redir')) {
          return harness.makeResponse('<html>redir</html>', 200, 'text/html', { redirected: true });
        }
        if (u.includes('/reader/no-store')) {
          return harness.makeResponse('<html>secret</html>', 200, 'text/html', {
            cacheControl: 'no-store',
          });
        }
        if (u.includes('/reader/offline-deep')) {
          throw new Error('offline');
        }
        return harness.makeResponse('<html>shell</html>', 200, 'text/html');
      },
    });

    // Uncached navigation before `/` is cached returns styled 503 HTML.
    const coldOffline = await harness.dispatchFetch(`${ORIGIN}/reader/offline-deep`, {
      mode: 'navigate',
    });
    assert.equal(coldOffline.status, 503);
    assert.match(coldOffline.headers.get('content-type'), /text\/html/);

    // Install caches `/`, then invalid responses must NOT overwrite it.
    await harness.dispatchLifecycle('install');
    await harness.dispatchFetch(`${ORIGIN}/reader/bad-html`, { mode: 'navigate' });
    await harness.dispatchFetch(`${ORIGIN}/reader/redir`, { mode: 'navigate' });
    await harness.dispatchFetch(`${ORIGIN}/reader/no-store`, { mode: 'navigate' });
    const offlineDeep = await harness.dispatchFetch(`${ORIGIN}/reader/offline-deep?slide=4`, {
      mode: 'navigate',
    });
    assert.equal(offlineDeep.status, 200);
    assert.equal(await offlineDeep.text(), '<html>shell</html>');

    // Cross-origin, /api/, and raw .pdf/.PDF requests must bypass SW completely.
    assert.equal(harness.dispatchFetch('https://fonts.googleapis.com/css2?family=Inter'), null);
    assert.equal(harness.dispatchFetch(`${ORIGIN}/api/health`), null);
    assert.equal(harness.dispatchFetch(`${ORIGIN}/docs/secret.pdf`), null);
    assert.equal(harness.dispatchFetch(`${ORIGIN}/docs/BOOK.PDF`), null);
  }

  // 4b. Activate removes stale scroll-shell-* caches while keeping unrelated caches.
  {
    const harness = createSwHarness(swTemplate, {
      initialStores: [
        ['scroll-shell-old123', new Map()],
        ['other-app-cache', new Map()],
        ['scroll-shell-v1', new Map()],
      ],
    });
    await harness.dispatchLifecycle('activate');
    assert.equal(harness.stores.has('scroll-shell-old123'), false);
    assert.equal(harness.stores.has('scroll-shell-v1'), true);
    assert.equal(harness.stores.has('other-app-cache'), true);
    assert.equal(harness.claimCalls, 1);
  }

  // 5. P0-2 + P1-1: Content-based cache hash changes on same-filename edit; excludes pdfjs/fonts/media; enforces budget.
  {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-sw-a-'));
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-sw-b-'));
    try {
      const scaffold = (dir, appJsBody) => {
        fs.mkdirSync(path.join(dir, '_expo/static/js/web'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'pdfjs'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'sw.js'), swTemplate);
        fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
        fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), '{}');
        fs.writeFileSync(path.join(dir, '_expo/static/js/web/app.js'), appJsBody);
        fs.writeFileSync(path.join(dir, '_expo/static/js/web/app.js.map'), '{}');
        fs.writeFileSync(path.join(dir, '_expo/static/js/web/font.woff2'), 'font');
        fs.writeFileSync(path.join(dir, 'pdfjs/pdf.worker.min.mjs'), 'x'.repeat(100));
        fs.writeFileSync(path.join(dir, 'assets/hero.png'), 'img');
      };
      scaffold(tmpA, 'console.log(1);');
      scaffold(tmpB, 'console.log(2);');

      const resA = stampServiceWorker(tmpA);
      const resB = stampServiceWorker(tmpB);
      assert.notEqual(resA.cacheName, resB.cacheName, 'cache hash must change when bytes change');
      assert.deepEqual(resA.requiredJsUrls, ['/_expo/static/js/web/app.js']);

      // Updating an optional icon byte with identical filename must also change cacheName.
      fs.mkdirSync(path.join(tmpA, 'icons'), { recursive: true });
      fs.writeFileSync(path.join(tmpA, 'sw.js'), swTemplate);
      fs.writeFileSync(path.join(tmpA, 'icons/icon-192.png'), 'icon-v1');
      const resIcon1 = stampServiceWorker(tmpA);
      fs.writeFileSync(path.join(tmpA, 'sw.js'), swTemplate);
      fs.writeFileSync(path.join(tmpA, 'icons/icon-192.png'), 'icon-v2');
      const resIcon2 = stampServiceWorker(tmpA);
      assert.notEqual(resIcon1.cacheName, resIcon2.cacheName, 'icon byte edit must bust cache hash');

      // Verify oversizing required precache throws loudly.
      fs.writeFileSync(
        path.join(tmpB, '_expo/static/js/web/huge.js'),
        Buffer.alloc(2 * 1024 * 1024 + 10),
      );
      fs.writeFileSync(path.join(tmpB, 'sw.js'), swTemplate);
      assert.throws(() => stampServiceWorker(tmpB), /exceeds/);
    } finally {
      fs.rmSync(tmpA, { recursive: true, force: true });
      fs.rmSync(tmpB, { recursive: true, force: true });
    }
  }

  // 6. Phase 4: Retains active/previous shell cache while old client runs; keeps runtime cache.
  {
    const harness = createSwHarness(swTemplate, {
      clients: [{ id: 'tab-old' }],
      initialStores: [
        ['scroll-shell-veryold', new Map()],
        ['scroll-shell-prev123', new Map()],
        ['scroll-shell-v1', new Map()],
        ['scroll-runtime-v1', new Map([['/pdfjs/pdf.min.mjs', makeResponse('pdf', 200, 'application/javascript')]])],
      ],
    });
    await harness.dispatchMessage(
      { type: 'CLIENT_VERSION', cacheName: 'scroll-shell-prev123' },
      `${ORIGIN}/`,
      ORIGIN,
      'tab-old',
    );
    await harness.dispatchLifecycle('activate');
    assert.equal(harness.stores.has('scroll-shell-veryold'), false);
    assert.equal(harness.stores.has('scroll-shell-prev123'), true, 'active client shell cache must be retained');
    assert.equal(harness.stores.has('scroll-shell-v1'), true);
    assert.equal(harness.stores.has('scroll-runtime-v1'), true, 'runtime cache must survive shell updates');

    // Once tab-old migrates to current version, CLEANUP_OLD_CACHES deletes prev123 safely.
    await harness.dispatchMessage(
      { type: 'CLIENT_VERSION', cacheName: 'scroll-shell-v1' },
      `${ORIGIN}/`,
      ORIGIN,
      'tab-old',
    );
    await harness.dispatchMessage({ type: 'CLEANUP_OLD_CACHES' }, `${ORIGIN}/`, ORIGIN, 'tab-old');
    assert.equal(harness.stores.has('scroll-shell-prev123'), false);
  }

  // 7. Phase 4: Runtime cache is separate from shell cache and evicts oldest entries by count & bytes.
  {
    const runtimeEntries = new Map();
    for (let i = 0; i < 60; i += 1) {
      runtimeEntries.set(`/assets/img-${i}.png`, makeResponse('x', 200, 'image/png'));
    }
    const harness = createSwHarness(swTemplate, {
      initialStores: [
        ['scroll-shell-v1', new Map()],
        ['scroll-runtime-v1', runtimeEntries],
      ],
      fetch: async (req) => {
        const u = typeof req === 'string' ? req : req.url;
        if (u.includes('big.png')) {
          return harness.makeResponse('big', 200, 'image/png', { contentLength: 17 * 1024 * 1024 });
        }
        return harness.makeResponse('ok', 200, 'image/png', { contentLength: 128 });
      },
    });
    const res = await harness.dispatchFetch(`${ORIGIN}/assets/img-60.png`);
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    const rt = harness.stores.get('scroll-runtime-v1');
    assert.ok(rt.size <= 60, `expected <= 60 runtime entries, got ${rt.size}`);
    assert.equal(rt.has('/assets/img-0.png'), false, 'oldest runtime entry should be evicted');
    assert.equal(rt.has('/assets/img-60.png'), true, 'newest runtime entry should be retained');
    assert.equal(harness.stores.get('scroll-shell-v1').has('/assets/img-60.png'), false, 'runtime asset must not pollute shell cache');

    const bigRes = await harness.dispatchFetch(`${ORIGIN}/assets/big.png`);
    assert.equal(bigRes.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rt.has('/assets/big.png'), false, 'oversized runtime entry must be evicted immediately');
  }


  // 8. Missing Content-Length measures actual bytes & skips giant headerless response.
  {
    const harness = createSwHarness(swTemplate, {
      initialStores: [
        ['scroll-shell-v1', new Map()],
        ['scroll-runtime-v1', new Map()],
      ],
      fetch: async (req) => {
        const u = typeof req === 'string' ? req : req.url;
        if (u.includes('huge-nolength.png')) {
          return harness.makeResponse('x'.repeat(16 * 1024 * 1024 + 32), 200, 'image/png');
        }
        return harness.makeResponse('y'.repeat(2048), 200, 'image/png');
      },
    });
    const okRes = await harness.dispatchFetch(`${ORIGIN}/assets/measured.png`);
    assert.equal(okRes.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(harness.stores.get('scroll-runtime-v1').has('/assets/measured.png'), true);

    const metaRaw = await harness.stores.get('scroll-runtime-meta-v1')?.get('/__scroll_runtime_meta__')?.text();
    assert.ok(metaRaw, 'runtime metadata cache must persist byte accounting');
    assert.equal(JSON.parse(metaRaw)['/assets/measured.png']?.bytes, 2048, 'must measure actual bytes when Content-Length is missing');

    const hugeRes = await harness.dispatchFetch(`${ORIGIN}/assets/huge-nolength.png`);
    assert.equal(hugeRes.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(harness.stores.get('scroll-runtime-v1').has('/assets/huge-nolength.png'), false, 'oversized headerless response must not be stored');
  }

  // 9. True LRU eviction (accessing oldest entry keeps it alive and evicts next-oldest).
  {
    const runtimeEntries = new Map();
    const meta = {};
    for (let i = 0; i < 60; i += 1) {
      runtimeEntries.set(`/assets/lru-${i}.png`, makeResponse('x', 200, 'image/png'));
      meta[`/assets/lru-${i}.png`] = { bytes: 100, lastAccess: i + 1 };
    }
    const harness = createSwHarness(swTemplate, {
      initialStores: [
        ['scroll-shell-v1', new Map()],
        ['scroll-runtime-v1', runtimeEntries],
        ['scroll-runtime-meta-v1', new Map([['/__scroll_runtime_meta__', makeResponse(JSON.stringify(meta), 200, 'application/json')]])],
      ],
      fetch: async () => harness.makeResponse('new', 200, 'image/png', { contentLength: 100 }),
    });
    // Touch lru-0 so it becomes MRU; lru-1 becomes true LRU victim.
    await harness.dispatchFetch(`${ORIGIN}/assets/lru-0.png`);
    await new Promise((r) => setTimeout(r, 20));
    await harness.dispatchFetch(`${ORIGIN}/assets/lru-60.png`);
    await new Promise((r) => setTimeout(r, 30));
    const rt = harness.stores.get('scroll-runtime-v1');
    assert.equal(rt.has('/assets/lru-0.png'), true, 'recently accessed entry must survive LRU eviction');
    assert.equal(rt.has('/assets/lru-1.png'), false, 'least recently used entry must be evicted');
  }

  // 10. Protects /pdfjs/ runtime entries during active PDF processing & replies to GET_VERSION.
  {
    const runtimeEntries = new Map([['/pdfjs/pdf.min.mjs', makeResponse('pdf', 200, 'application/javascript')]]);
    const meta = { '/pdfjs/pdf.min.mjs': { bytes: 100, lastAccess: 1 } };
    for (let i = 0; i < 59; i += 1) {
      runtimeEntries.set(`/assets/pin-${i}.png`, makeResponse('x', 200, 'image/png'));
      meta[`/assets/pin-${i}.png`] = { bytes: 100, lastAccess: i + 2 };
    }
    const harness = createSwHarness(swTemplate, {
      initialStores: [
        ['scroll-shell-v1', new Map()],
        ['scroll-runtime-v1', runtimeEntries],
        ['scroll-runtime-meta-v1', new Map([['/__scroll_runtime_meta__', makeResponse(JSON.stringify(meta), 200, 'application/json')]])],
      ],
      fetch: async () => harness.makeResponse('new', 200, 'image/png', { contentLength: 100 }),
    });
    let versionReply = null;
    await harness.dispatchMessage(
      { type: 'GET_VERSION' },
      `${ORIGIN}/`,
      ORIGIN,
      'tab-1',
      (msg) => { versionReply = msg; },
    );
    assert.equal(versionReply?.type, 'VERSION');
    assert.equal(versionReply?.cacheName, 'scroll-shell-v1');
    await harness.dispatchMessage({ type: 'PDF_PROCESSING_ACTIVE', active: true }, `${ORIGIN}/`, ORIGIN, 'tab-1');
    await harness.dispatchFetch(`${ORIGIN}/assets/pin-59.png`);
    await new Promise((r) => setTimeout(r, 30));
    const rt = harness.stores.get('scroll-runtime-v1');
    assert.equal(rt.has('/pdfjs/pdf.min.mjs'), true, 'pinned /pdfjs/ runtime asset must not be evicted while active');
    assert.equal(rt.has('/assets/pin-0.png'), false, 'oldest non-pinned asset should be evicted instead');
  }

  console.log('SW_BEHAVIOR_TESTS_PASSED (11 suites)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
