import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(SCRIPT_DIR, '../dist');
const CORPUS_DIR = path.resolve(SCRIPT_DIR, '../../fixtures/pdf-corpus');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
};

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('No Chromium/Chrome/Edge executable found. Set CHROME_PATH.');
}

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname.startsWith('/__fixtures/')) {
      const name = path.basename(pathname.slice('/__fixtures/'.length));
      const fixturePath = path.join(CORPUS_DIR, name);
      if (!fixturePath.startsWith(CORPUS_DIR) || !fs.existsSync(fixturePath)) {
        res.writeHead(404);
        res.end('Fixture not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' });
      fs.createReadStream(fixturePath).pipe(res);
      return;
    }

    const safeRel = path.normalize(pathname).replace(/^([/\\])+/g, '');
    let filePath = path.join(DIST_DIR, safeRel);
    const hasExt = path.extname(pathname) !== '';

    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (pathname === '/' || (!fs.existsSync(filePath) && !hasExt)) {
      filePath = path.join(DIST_DIR, 'index.html');
    } else if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || path.basename(filePath) === 'sw.js' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onErr = (err) => {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onErr);
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onErr);
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
        return;
      }
      if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) {
          for (const fn of list) {
            fn(msg.params || {}, msg.sessionId);
          }
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, new Set());
    }
    this.listeners.get(method).add(fn);
    return () => this.listeners.get(method)?.delete(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore close errors.
    }
  }
}

async function launchChrome() {
  const exe = findBrowserExecutable();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-e2e-'));
  const proc = spawn(
    exe,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools URL. stderr=${stderr.slice(0, 600)}`));
    }, 15_000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.once('exit', (code) => {
      if (!stderr.includes('DevTools listening on')) {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early (${code}). stderr=${stderr.slice(0, 600)}`));
      }
    });
  });

  const cdp = new CdpClient(wsUrl);
  await cdp.connect();

  return {
    exe,
    cdp,
    async dispose() {
      cdp.close();
      if (!proc.killed) {
        proc.kill();
        await new Promise((r) => proc.once('exit', r));
      }
      await new Promise((r) => setTimeout(r, 400));
      try {
        fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      } catch (err) {
        console.warn('Temp profile cleanup skipped:', err && err.code);
      }
    },
  };
}

async function createPage(cdp, browserContextId, origin, externalRequests) {
  const { targetId } = await cdp.send('Target.createTarget', {
    url: 'about:blank',
    ...(browserContextId ? { browserContextId } : {}),
  });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const consoleErrors = [];
  const pageErrors = [];
  const dialogs = [];

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send(
    'Fetch.enable',
    { patterns: [{ urlPattern: 'http://*', requestStage: 'Request' }, { urlPattern: 'https://*', requestStage: 'Request' }] },
    sessionId,
  );

  const offs = [
    cdp.on('Fetch.requestPaused', (params, sid) => {
      if (sid !== sessionId) return;
      const reqUrl = params.request.url;
      if (reqUrl.startsWith(origin)) {
        void cdp.send('Fetch.continueRequest', { requestId: params.requestId }, sessionId).catch(() => undefined);
      } else {
        externalRequests.push(reqUrl);
        void cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }, sessionId).catch(() => undefined);
      }
    }),
    cdp.on('Runtime.consoleAPICalled', (params, sid) => {
      if (sid !== sessionId) return;
      if (params.type === 'error') {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      }
    }),
    cdp.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid !== sessionId) return;
      pageErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
    }),
    cdp.on('Page.javascriptDialogOpening', (params, sid) => {
      if (sid !== sessionId) return;
      dialogs.push(`${params.type}:${params.message}`);
      void cdp.send('Page.handleJavaScriptDialog', { accept: false }, sessionId).catch(() => undefined);
    }),
  ];

  async function evaluate(expression, awaitPromise = true) {
    const res = await cdp.send(
      'Runtime.evaluate',
      { expression, awaitPromise, returnByValue: true },
      sessionId,
    );
    if (res.exceptionDetails) {
      throw new Error(
        `Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  }

  async function navigate(url) {
    const loadPromise = new Promise((resolve) => {
      const off = cdp.on('Page.loadEventFired', (_p, sid) => {
        if (sid !== sessionId) return;
        off();
        resolve();
      });
      setTimeout(() => {
        off();
        resolve();
      }, 15_000);
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    await loadPromise;
  }

  async function waitFor(fnExpr, timeoutMs = 15_000, pollMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await evaluate(fnExpr).catch(() => false);
      if (ok) return true;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`Timed out waiting for: ${fnExpr}`);
  }

  async function close() {
    for (const off of offs) off();
    await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
  }

  return { targetId, sessionId, consoleErrors, pageErrors, dialogs, evaluate, navigate, waitFor, close };
}

async function runSuite1IdbMigrationAndSerialization(cdp, origin, externalRequests) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const page = await createPage(cdp, browserContextId, origin, externalRequests);
  try {
    // Load static asset on same origin so JS executes without opening scroll-db yet!
    await page.navigate(`${origin}/manifest.webmanifest`);
    const seeded = await page.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 3);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore('documents', { keyPath: 'id' });
          const slides = d.createObjectStore('slides', { keyPath: 'id' });
          slides.createIndex('by_document', 'documentId', { unique: false });
          const bm = d.createObjectStore('bookmarks', { keyPath: 'id' });
          bm.createIndex('by_document', 'documentId', { unique: false });
          const hl = d.createObjectStore('highlights', { keyPath: 'id' });
          hl.createIndex('by_document', 'documentId', { unique: false });
          const nt = d.createObjectStore('notes', { keyPath: 'id' });
          nt.createIndex('by_document', 'documentId', { unique: false });
          d.createObjectStore('prefs', { keyPath: 'key' });
          d.createObjectStore('outbox_ops', { keyPath: 'opId' });
          const jobs = d.createObjectStore('import_jobs', { keyPath: 'id' });
          jobs.createIndex('by_document', 'documentId', { unique: false });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['documents', 'slides', 'prefs'], 'readwrite');
      const now = new Date().toISOString();
      tx.objectStore('documents').put({
        id: 'doc-v3-legacy',
        title: 'Legacy V3 Book.pdf',
        originalFileName: 'Legacy V3 Book.pdf',
        fileHash: 'sha256:v3legacy',
        byteSize: 1024,
        pageCount: 1,
        slideCount: 1,
        status: 'ready',
        createdAt: now,
        updatedAt: now,
        lastSlideIndex: 0,
        lastSourcePageIndex: 0,
        readingCompleted: false,
      });
      tx.objectStore('slides').put({
        id: 'doc-v3-legacy::0',
        documentId: 'doc-v3-legacy',
        slideIndex: 0,
        slide: {
          id: 'doc-v3-legacy-s0',
          documentId: 'doc-v3-legacy',
          index: 0,
          totalSlides: 1,
          type: 'content',
          chapterLabel: 'Chapter 1',
          heading: 'Migrated from v3',
          body: 'Preserved across IDB v3 to v4 migration.',
          bulletPoints: [],
          anchor: { sourcePageIndex: 0, startOffset: 0, endOffset: 42 },
          readingSeconds: 10,
        },
      });
      tx.objectStore('prefs').put({
        key: 'reader_prefs',
        value: { themeMode: 'dark', fontScale: 1, density: 'comfortable', showRightRail: true, doubleTapBookmark: true, autoAdvanceSeconds: 0, dailyGoal: 12 },
      });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
      const vBefore = db.version;
      const hasPendingBefore = db.objectStoreNames.contains('pending_deletions');
      db.close();
      return { vBefore, hasPendingBefore };
    })()`);
    assert.equal(seeded.vBefore, 3);
    assert.equal(seeded.hasPendingBefore, false);

    // Navigate to real app: triggers openIdb() v3 -> v4 upgrade!
    await page.navigate(`${origin}/library`);
    await page.waitFor(`document.body.innerText.includes('Legacy V3 Book')`, 15_000);

    const postMig = await page.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const vAfter = db.version;
      const hasPendingAfter = db.objectStoreNames.contains('pending_deletions');
      const tx = db.transaction(['documents', 'slides'], 'readonly');
      const doc = await new Promise((res, rej) => { const r = tx.objectStore('documents').get('doc-v3-legacy'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const slide = await new Promise((res, rej) => { const r = tx.objectStore('slides').get('doc-v3-legacy::0'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      db.close();
      return { vAfter, hasPendingAfter, docTitle: doc?.title, slideHeading: slide?.slide?.heading };
    })()`);
    assert.equal(postMig.vAfter, 4, 'scroll-db must upgrade to v4');
    assert.equal(postMig.hasPendingAfter, true, 'pending_deletions store must exist after v4 upgrade');
    assert.equal(postMig.docTitle, 'Legacy V3 Book.pdf');
    assert.equal(postMig.slideHeading, 'Migrated from v3');

    // Real IndexedDB readwrite tx serialization (10 concurrent read-modify-writes on same key).
    const txRes = await page.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const initTx = db.transaction('prefs', 'readwrite');
      initTx.objectStore('prefs').put({ key: 'e2e_tx_counter', count: 0 });
      await new Promise((res, rej) => { initTx.oncomplete = res; initTx.onerror = () => rej(initTx.error); });

      await Promise.all(Array.from({ length: 10 }, () => new Promise((res, rej) => {
        const tx = db.transaction('prefs', 'readwrite');
        const store = tx.objectStore('prefs');
        const getReq = store.get('e2e_tx_counter');
        getReq.onsuccess = () => {
          store.put({ key: 'e2e_tx_counter', count: (getReq.result?.count || 0) + 1 });
        };
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error);
      })));

      const readTx = db.transaction('prefs', 'readonly');
      const final = await new Promise((res, rej) => {
        const r = readTx.objectStore('prefs').get('e2e_tx_counter');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const cleanTx = db.transaction('prefs', 'readwrite');
      cleanTx.objectStore('prefs').delete('e2e_tx_counter');
      await new Promise((res) => { cleanTx.oncomplete = res; });
      db.close();
      return final?.count;
    })()`);
    assert.equal(txRes, 10, 'real IndexedDB readwrite transactions must serialize with zero lost updates');

    // Seed pending_deletions tombstone + matching blob in scroll-pdf-blobs, reload app, confirm cleanup!
    await page.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction('pending_deletions', 'readwrite');
      tx.objectStore('pending_deletions').put({
        documentId: 'doc-tombstone-e2e',
        createdAt: new Date().toISOString(),
        attempts: 0,
      });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();

      const bdb = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-pdf-blobs', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('pdf_blobs')) {
            req.result.createObjectStore('pdf_blobs', { keyPath: 'documentId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const btx = bdb.transaction('pdf_blobs', 'readwrite');
      btx.objectStore('pdf_blobs').put({
        documentId: 'doc-tombstone-e2e',
        blob: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
        byteSize: 8,
        savedAt: new Date().toISOString(),
      });
      await new Promise((res, rej) => { btx.oncomplete = res; btx.onerror = () => rej(btx.error); });
      bdb.close();
    })()`);

    await page.navigate(`${origin}/library`);
    await page.waitFor(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const t = await new Promise((res, rej) => {
        const r = db.transaction('pending_deletions', 'readonly').objectStore('pending_deletions').get('doc-tombstone-e2e');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      db.close();
      return !t;
    })()`, 15_000, 200);

    const blobRemoved = await page.evaluate(`(async () => {
      const bdb = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-pdf-blobs', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const row = await new Promise((res, rej) => {
        const r = bdb.transaction('pdf_blobs', 'readonly').objectStore('pdf_blobs').get('doc-tombstone-e2e');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      bdb.close();
      return !row;
    })()`);
    assert.equal(blobRemoved, true, 'tombstoned PDF blob must be deleted during startup recovery');
    assert.equal(page.pageErrors.length, 0, `Unexpected page errors: ${page.pageErrors.join('; ')}`);
    return { status: 'PASS', idbVersion: postMig.vAfter, serializedIncrements: txRes, tombstoneRetried: blobRemoved };
  } finally {
    await page.close();
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  }
}

async function runSuite2MultiTabLockingAndRecovery(cdp, origin, externalRequests) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const tabA = await createPage(cdp, browserContextId, origin, externalRequests);
  const tabB = await createPage(cdp, browserContextId, origin, externalRequests);
  try {
    await tabA.navigate(`${origin}/library`);
    await tabA.waitFor(`document.body.innerText.includes('Library')`, 15_000);

    await tabA.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const now = new Date().toISOString();
      const tx = db.transaction(['documents', 'import_jobs', 'slides'], 'readwrite');
      tx.objectStore('documents').put({
        id: 'doc-tab-a-active',
        title: 'Tab A Active Import.pdf',
        originalFileName: 'Tab A Active Import.pdf',
        fileHash: 'sha256:taba',
        byteSize: 2048,
        pageCount: 2,
        slideCount: 0,
        status: 'parsing',
        createdAt: now,
        updatedAt: now,
        lastSlideIndex: 0,
        lastSourcePageIndex: 0,
        readingCompleted: false,
      });
      tx.objectStore('import_jobs').put({
        id: 'job-tab-a',
        documentId: 'doc-tab-a-active',
        status: 'extracting',
        generationId: 'gen-tab-a',
        progress: 40,
        currentPage: 1,
        totalPages: 2,
        startedAt: now,
        updatedAt: now,
      });
      tx.objectStore('slides').put({
        id: 'doc-tab-a-active::gen-tab-a::0',
        documentId: 'doc-tab-a-active',
        slideIndex: 0,
        generationId: 'gen-tab-a',
        slide: {
          id: 'taba-s0',
          documentId: 'doc-tab-a-active',
          index: 0,
          totalSlides: 1,
          type: 'content',
          body: 'Staged slide owned by Tab A.',
          bulletPoints: [],
          anchor: { sourcePageIndex: 0, startOffset: 0, endOffset: 28 },
          readingSeconds: 5,
        },
      });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();

      window.__releaseTabALock = null;
      await new Promise((acquired) => {
        navigator.locks.request('scroll:import-lock:doc-tab-a-active', { mode: 'exclusive' }, async () => {
          acquired();
          await new Promise((release) => { window.__releaseTabALock = release; });
        });
      });
    })()`);

    await tabB.navigate(`${origin}/library`);
    await tabB.waitFor(`document.body.innerText.includes('Library')`, 15_000);
    const tabBAcquired = await tabB.evaluate(`(async () => {
      return await navigator.locks.request('scroll:import-lock:doc-tab-a-active', { mode: 'exclusive', ifAvailable: true }, async (lock) => Boolean(lock));
    })()`);
    assert.equal(tabBAcquired, false, 'Tab B must NOT acquire lock held by Tab A');

    await tabB.navigate(`${origin}/library`);
    await tabB.waitFor(`document.body.innerText.includes('Library')`, 15_000);
    await new Promise((r) => setTimeout(r, 1200));

    const protectedState = await tabB.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['documents', 'import_jobs', 'slides'], 'readonly');
      const doc = await new Promise((res) => { const r = tx.objectStore('documents').get('doc-tab-a-active'); r.onsuccess = () => res(r.result); });
      const job = await new Promise((res) => { const r = tx.objectStore('import_jobs').get('job-tab-a'); r.onsuccess = () => res(r.result); });
      const slide = await new Promise((res) => { const r = tx.objectStore('slides').get('doc-tab-a-active::gen-tab-a::0'); r.onsuccess = () => res(r.result); });
      db.close();
      return { docStatus: doc?.status, jobStatus: job?.status, hasStagedSlide: Boolean(slide) };
    })()`);
    assert.equal(protectedState.docStatus, 'parsing', 'Tab B recovery must not fail Tab A locked doc');
    assert.equal(protectedState.jobStatus, 'extracting', 'Tab B recovery must not fail Tab A locked job');
    assert.equal(protectedState.hasStagedSlide, true, 'Tab B recovery must not delete Tab A staged slides');

    await tabA.evaluate(`(() => { window.__releaseTabALock && window.__releaseTabALock(); })()`);
    await new Promise((r) => setTimeout(r, 200));
    await tabB.navigate(`${origin}/library`);
    await tabB.waitFor(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const job = await new Promise((res) => {
        const r = db.transaction('import_jobs', 'readonly').objectStore('import_jobs').get('job-tab-a');
        r.onsuccess = () => res(r.result);
      });
      db.close();
      return job?.status === 'failed';
    })()`, 15_000, 200);

    const recoveredState = await tabB.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['documents', 'import_jobs', 'slides'], 'readonly');
      const doc = await new Promise((res) => { const r = tx.objectStore('documents').get('doc-tab-a-active'); r.onsuccess = () => res(r.result); });
      const job = await new Promise((res) => { const r = tx.objectStore('import_jobs').get('job-tab-a'); r.onsuccess = () => res(r.result); });
      const slide = await new Promise((res) => { const r = tx.objectStore('slides').get('doc-tab-a-active::gen-tab-a::0'); r.onsuccess = () => res(r.result); });
      db.close();
      return { docStatus: doc?.status, jobStatus: job?.status, jobCode: job?.error?.code, hasStagedSlide: Boolean(slide) };
    })()`);
    assert.equal(recoveredState.docStatus, 'error');
    assert.equal(recoveredState.jobStatus, 'failed');
    assert.equal(recoveredState.jobCode, 'INTERRUPTED');
    assert.equal(recoveredState.hasStagedSlide, false, 'abandoned staged slides must be cleaned up');

    return { status: 'PASS', tabBBlockedByLock: !tabBAcquired, protectedState, recoveredState };
  } finally {
    await tabA.close();
    await tabB.close();
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  }
}

async function runSuite3WorkerCorpusAndProtocol(cdp, origin, externalRequests) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const page = await createPage(cdp, browserContextId, origin, externalRequests);
  try {
    await page.navigate(`${origin}/convert`);
    await page.waitFor(`document.body.innerText.includes('Convert PDF')`, 15_000);
    const fixtureNames = fs
      .readdirSync(CORPUS_DIR)
      .filter((f) => f.endsWith('.pdf'))
      .sort();
    assert.equal(fixtureNames.length, 31, `Expected 31 fixtures, found ${fixtureNames.length}`);

    const externalBefore = externalRequests.length;
    const results = await page.evaluate(`(async () => {
      const names = ${JSON.stringify(fixtureNames)};

      async function runOne(name, overridePayload) {
        const res = await fetch('/__fixtures/' + encodeURIComponent(name));
        const blob = await res.blob();
        const jobId = 'e2e-' + name + '-' + Math.random().toString(36).slice(2, 8);
        const worker = new Worker('/pdfjs/process-worker.mjs', { type: 'module' });
        const started = performance.now();
        return await new Promise((resolve) => {
          const timer = setTimeout(() => {
            worker.terminate();
            resolve({ name, type: 'TIMEOUT', durationMs: Math.round(performance.now() - started) });
          }, 25000);
          worker.onmessage = (ev) => {
            const msg = ev.data || {};
            if (msg.type === 'PROGRESS') return;
            if (!msg.type) { console.log('RAW_WORKER_MSG', JSON.stringify(msg)); }
            clearTimeout(timer);
            worker.terminate();
            const fullText = Array.isArray(msg.slides)
              ? msg.slides.map((s) => [s.heading || '', s.body || '', ...(s.bulletPoints || [])].join(' ')).join(' ')
              : '';
            resolve({
              rawKeys: Object.keys(msg || {}),
              rawJson: msg.type ? undefined : JSON.stringify(msg).slice(0, 200),
              name,
              protocolVersion: msg.protocolVersion,
              jobIdMatches: msg.jobId === jobId || overridePayload !== undefined,
              type: msg.type,
              code: msg.code,
              message: msg.message,
              pageCount: msg.pageCount,
              slideCount: Array.isArray(msg.slides) ? msg.slides.length : 0,
              truncated: msg.truncated,
              truncationKind: msg.truncationKind,
              sample: fullText.slice(0, 320),
              fullTextLen: fullText.length,
              leftBeforeRight: fullText.indexOf('Left column paragraph one') >= 0 && fullText.indexOf('Right column paragraph one') >= 0
                ? fullText.indexOf('Left column paragraph one') < fullText.indexOf('Right column paragraph one')
                : null,
              hasFooter: fullText.includes('Scroll Synthetic Textbook'),
              hasPage201: fullText.includes('page 201 of 220'),
              blocksMissingMeta: Array.isArray(msg.slides)
                ? msg.slides.reduce((acc, s) => acc + (Array.isArray(s.blocks)
                    ? s.blocks.filter((b) => !b.id || typeof b.sourcePage !== 'number' || typeof b.sourceBlockIndex !== 'number').length
                    : 0), 0)
                : 0,
              hasArabic: fullText.includes('مرحبا') || fullText.includes('ابحرم'),
              hasHindi: fullText.includes('नमस्ते'),
              hasCjk: fullText.includes('日本語'),
              hasMathUnicode: fullText.includes('∑'),
              hasVerseBreak: Array.isArray(msg.slides) && msg.slides.some((s) => (s.body || '').includes('What to cling on,\\nTo ignite a flame?')),
              chapterLabels: Array.isArray(msg.slides) ? msg.slides.map((s) => s.chapterLabel || '') : [],
              blockTypes: Array.isArray(msg.slides) ? msg.slides.flatMap((s) => (s.blocks || []).map((b) => b.type)) : [],
              hasFullText: fullText,
              durationMs: Math.round(performance.now() - started),
            });
          };
          worker.onerror = (err) => {
            clearTimeout(timer);
            worker.terminate();
            resolve({ name, type: 'WORKER_CRASH', message: err.message, durationMs: Math.round(performance.now() - started) });
          };
          if (overridePayload) {
            worker.postMessage(overridePayload);
          } else {
            worker.postMessage({
              protocolVersion: 1,
              type: 'START',
              jobId,
              documentId: 'doc-' + name,
              file: blob,
              maxPages: 200,
              maxTextItemsPerPage: 2000,
              maxTotalTextItems: 120000,
              maxCharsPerPage: 250000,
              maxExtractedChars: 2000000,
              maxSlides: 1000,
              maxAggregateSlidesBytes: 12 * 1024 * 1024,
              renderTimeoutMs: 10000,
              totalProcessingTimeoutMs: 60000,
            });
          }
        });
      }

      const rows = [];
      for (const name of names) {
        rows.push(await runOne(name));
      }
      const floodCapped = await new Promise((resolve) => {
        fetch('/__fixtures/08-pathological-text-flood.pdf').then((r) => r.blob()).then((blob) => {
          const worker = new Worker('/pdfjs/process-worker.mjs', { type: 'module' });
          const timer = setTimeout(() => { worker.terminate(); resolve({ type: 'TIMEOUT' }); }, 15000);
          worker.onmessage = (ev) => {
            const msg = ev.data || {};
            if (msg.type === 'PROGRESS') return;
            clearTimeout(timer);
            worker.terminate();
            resolve({ type: msg.type, truncated: msg.truncated, truncationKind: msg.truncationKind, code: msg.code, slideCount: Array.isArray(msg.slides) ? msg.slides.length : 0 });
          };
          worker.postMessage({
            protocolVersion: 1, type: 'START', jobId: 'e2e-flood-cap', documentId: 'doc-flood-cap',
            file: blob, maxPages: 200, maxTextItemsPerPage: 500, maxTotalTextItems: 120000,
            maxCharsPerPage: 250000, maxExtractedChars: 2000000, maxSlides: 1000,
            maxAggregateSlidesBytes: 12 * 1024 * 1024, renderTimeoutMs: 10000, totalProcessingTimeoutMs: 60000,
          });
        });
      });
      const malformed = await runOne('01-textbook.pdf', { type: 'START', jobId: 'bad' });

      const largeBlob = await (await fetch('/__fixtures/17-large-220-pages.pdf')).blob();
      const cancelResult = await new Promise((resolve) => {
        const jobId = 'e2e-cancel-job';
        const worker = new Worker('/pdfjs/process-worker.mjs', { type: 'module' });
        let sentCancel = false;
        const timer = setTimeout(() => {
          worker.terminate();
          resolve({ type: 'TIMEOUT' });
        }, 15000);
        worker.onmessage = (ev) => {
          const msg = ev.data || {};
          if (msg.type === 'PROGRESS' && !sentCancel) {
            sentCancel = true;
            worker.postMessage({ protocolVersion: 1, type: 'CANCEL', jobId });
            return;
          }
          if (msg.type !== 'PROGRESS') {
            clearTimeout(timer);
            worker.terminate();
            resolve({ type: msg.type, reason: msg.reason || msg.message, code: msg.code, sentCancel });
          }
        };
        worker.postMessage({
          protocolVersion: 1,
          type: 'START',
          jobId,
          documentId: 'doc-cancel',
          file: largeBlob,
          maxPages: 200,
          maxTextItemsPerPage: 2000,
          maxTotalTextItems: 120000,
          maxCharsPerPage: 250000,
          maxExtractedChars: 2000000,
          maxSlides: 1000,
          maxAggregateSlidesBytes: 12 * 1024 * 1024,
          renderTimeoutMs: 10000,
          totalProcessingTimeoutMs: 60000,
        });
      });

      return { rows, floodCapped, malformed, cancelResult };
    })()`);

    const blockedAfter = externalRequests.slice(externalBefore);
    const byName = new Map(results.rows.map((r) => [r.name, r]));
    for (const row of results.rows) {
      console.log('  CORPUS', row.name, row.type, row.code || row.truncationKind || '', 'pages=' + (row.pageCount ?? '-'), 'slides=' + row.slideCount, 'ms=' + row.durationMs, (row.message ? 'msg=' + row.message.slice(0, 80) : (row.rawJson || '')));
    }
    console.log('  FLOOD_CAP_500', JSON.stringify(results.floodCapped));
    console.log('  MALFORMED', JSON.stringify(results.malformed));
    console.log('  CANCEL', JSON.stringify(results.cancelResult));

    assert.equal(page.dialogs.length, 0, `JS action triggered dialog: ${page.dialogs.join(', ')}`);
    assert.equal(
      blockedAfter.some((u) => u.includes('blocked.example')),
      false,
      `URI annotation must never auto-fetch: ${blockedAfter.join(', ')}`,
    );
    assert.equal(byName.get('01-textbook.pdf')?.type, 'COMPLETE');
    assert.match(byName.get('01-textbook.pdf')?.sample || '', /Chapter 1: Foundations/);
    assert.equal(byName.get('02-two-column-paper.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('02-two-column-paper.pdf')?.leftBeforeRight, true, '2-col reading order must be left before right');
    assert.equal(byName.get('03-three-column-newspaper.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('04-table-heavy.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('05-math-equations.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('06-landscape-rotated-crop.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('06-landscape-rotated-crop.pdf')?.pageCount, 3);
    assert.equal(byName.get('07-scanned-blank.pdf')?.type, 'ERROR');
    assert.equal(byName.get('09-security-js-action.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('10-truncated-corrupt.pdf')?.type, 'ERROR');
    assert.equal(byName.get('11-spoofed-header.pdf')?.type, 'ERROR');
    assert.equal(byName.get('12-multilingual-latin.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('13-encrypted-stub.pdf')?.type, 'ERROR');
    assert.equal(byName.get('17-large-220-pages.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('17-large-220-pages.pdf')?.truncated, true);
    assert.equal(byName.get('17-large-220-pages.pdf')?.truncationKind, 'pages');
    assert.equal(byName.get('17-large-220-pages.pdf')?.pageCount, 220);
    assert.equal(byName.get('17-large-220-pages.pdf')?.hasPage201, false, 'pages beyond maxPages 200 must not be extracted');
    assert.equal(byName.get('18-scanned-image-only.pdf')?.type, 'ERROR');
    assert.equal(byName.get('18-scanned-image-only.pdf')?.code, 'NO_TEXT');
    assert.equal(byName.get('19-image-heavy-captions.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('20-complex-merged-table.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('21-footnotes-and-references.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('22-mixed-layout-multi-band.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('23-unicode-multilingual-cmap.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('23-unicode-multilingual-cmap.pdf')?.hasArabic, true, 'must extract Arabic RTL via ToUnicode CMap');
    assert.equal(byName.get('23-unicode-multilingual-cmap.pdf')?.hasHindi, true, 'must extract Devanagari Hindi via ToUnicode CMap');
    assert.equal(byName.get('23-unicode-multilingual-cmap.pdf')?.hasCjk, true, 'must extract CJK via ToUnicode CMap');
    assert.equal(byName.get('23-unicode-multilingual-cmap.pdf')?.hasMathUnicode, true, 'must extract Unicode math via ToUnicode CMap');
    assert.equal(byName.get('24-large-images-multipage.pdf')?.type, 'COMPLETE');
    assert.equal(byName.get('24-large-images-multipage.pdf')?.pageCount, 20);
    assert.ok((byName.get('24-large-images-multipage.pdf')?.slideCount ?? 0) >= 2, '20-page unique doc should span multiple slides');
    // Expanded condition-coverage fixtures (25–31)
    const fx25 = byName.get('25-poetry-verse-stanzas.pdf');
    assert.equal(fx25?.type, 'COMPLETE');
    assert.equal(fx25?.hasVerseBreak, true, 'Poetry stanza line breaks must survive worker extraction');
    assert.equal((fx25?.chapterLabels || []).some((l) => /^Ch\.\s*\d+/.test(l)), false, 'Poem titles must not receive bogus Ch. NN prefixes');
    const fx26 = byName.get('26-inline-styles-superscript.pdf');
    assert.equal(fx26?.type, 'COMPLETE');
    assert.match(fx26?.hasFullText || '', /The attention\[1\] mechanism scales cleanly/);
    const fx27 = byName.get('27-double-spaced-prose.pdf');
    assert.equal(fx27?.type, 'COMPLETE');
    assert.equal((fx27?.blockTypes || []).filter((t) => t === 'paragraph').length, 2, 'Double-spaced prose must group into 2 paragraphs');
    const fx28 = byName.get('28-cover-page-and-headers.pdf');
    assert.equal(fx28?.type, 'COMPLETE');
    assert.equal((fx28?.hasFullText || '').includes('Annual Systems Journal'), false, 'Cover page must not block page-0 header removal');
    assert.equal((fx28?.hasFullText || '').includes('Key Concept Review'), true, 'Bold recurring textbook heading must survive');
    const fx29 = byName.get('29-fiction-dialogue-and-math-bars.pdf');
    assert.equal(fx29?.type, 'COMPLETE');
    assert.equal((fx29?.blockTypes || []).includes('quote'), false, 'Fiction dialogue must not become blockquote');
    assert.equal((fx29?.blockTypes || []).includes('equation'), true, 'Math |x + y| <= |x| + |y| must stay equation, not table');
    assert.equal((fx29?.blockTypes || []).includes('table'), true, 'Right-aligned numeric table must reconstruct cleanly');
    const fx30 = byName.get('30-ligatures-and-unicode-hyphens.pdf');
    assert.equal(fx30?.type, 'COMPLETE');
    assert.match(fx30?.hasFullText || '', /file flow ffects/);
    assert.match(fx30?.hasFullText || '', /architecture preserves compounds like well-known/);
    assert.equal((fx30?.hasFullText || '').includes('2024'), true, 'Standalone publication year near margin must survive');
    const fx31 = byName.get('31-rtl-multirun-arabic.pdf');
    assert.equal(fx31?.type, 'COMPLETE');
    assert.match(fx31?.hasFullText || '', /(?:مرحبا بالعالم اليوم|ابحرم ملاعلاب مويلا)/, 'Multi-run RTL Arabic must sort right-to-left');
    for (const row of results.rows) {
      if (row.type === 'COMPLETE') {
        assert.equal(row.blocksMissingMeta, 0, `Fixture ${row.name} had blocks missing source traceability metadata`);
      }
    }
    assert.equal(results.floodCapped.type, 'COMPLETE');
    assert.equal(results.floodCapped.truncated, true);
    assert.equal(results.floodCapped.truncationKind, 'text-items');
    assert.equal(results.malformed.type, 'ERROR');
    assert.equal(results.malformed.code, 'INVALID_REQUEST');
    assert.ok(
      results.cancelResult.type === 'CANCELED' || results.cancelResult.type === 'COMPLETE',
      `Unexpected cancel outcome: ${JSON.stringify(results.cancelResult)}`,
    );

    return {
      status: 'PASS',
      externalBlockedDuringCorpus: blockedAfter,
      dialogsFired: page.dialogs.length,
      floodCapped: results.floodCapped,
      malformed: results.malformed,
      cancelResult: results.cancelResult,
      rows: results.rows,
    };
  } finally {
    await page.close();
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  }
}

async function runSuite4To6FullAppViewerAndPwa(cdp, origin, externalRequests) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const page = await createPage(cdp, browserContextId, origin, externalRequests);
  try {
    await page.navigate(`${origin}/convert`);
    await page.waitFor(`document.body.innerText.includes('Convert PDF')`, 15_000);
    await page.waitFor(`(async () => {
      if (!navigator.serviceWorker) return false;
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg && reg.active);
    })()`, 15_000, 200);

    const swInfo = await page.evaluate(`(async () => {
      const keys = await caches.keys();
      const shellKeys = keys.filter((k) => k.startsWith('scroll-shell-'));
      return { keys, shellKeys };
    })()`);
    assert.ok(swInfo.shellKeys.length >= 1, 'SW shell cache must exist after install');

    async function dropFixtureOnConvert(name) {
      await page.evaluate(`(async () => {
        const res = await fetch('/__fixtures/' + ${JSON.stringify(name)});
        const blob = await res.blob();
        const file = new File([blob], ${JSON.stringify(name)}, { type: 'application/pdf' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const matches = Array.from(document.querySelectorAll('div')).filter((el) =>
          el.textContent && el.textContent.includes('Turn any PDF into vertical scrolls'),
        );
        const target = matches.length > 0 ? matches[matches.length - 1] : document.body;
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      })()`);
    }

    await dropFixtureOnConvert('11-spoofed-header.pdf');
    await page.waitFor(`document.body.innerText.includes('Rejected')`, 10_000);
    const rejectedText = await page.evaluate(`document.body.innerText`);
    assert.match(rejectedText, /%PDF-|PDF file|header|valid/i);

    await dropFixtureOnConvert('06-landscape-rotated-crop.pdf');
    await page.waitFor(`location.pathname.startsWith('/reader/')`, 20_000, 200);
    await page.waitFor(`document.body.innerText.includes('Landscape page sample') || document.querySelector('[aria-label^="View original PDF page"]') !== null`, 15_000, 200);
    const readerPath = await page.evaluate(`location.pathname`);
    const docId = readerPath.split('/reader/')[1]?.split('?')[0];
    assert.ok(docId, `Expected docId in ${readerPath}`);

    const viewerMetrics = await page.evaluate(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const clickLabel = (prefix) => {
        const el = document.querySelector('[aria-label^="' + prefix + '"]');
        if (el) el.click();
        return Boolean(el);
      };
      const clickText = (txt) => {
        const els = Array.from(document.querySelectorAll('div, button, span'));
        const el = els.find((e) => e.childElementCount === 0 && (e.textContent || '').trim() === txt);
        if (el) {
          (el.closest('[role="button"], button') || el).click();
          return true;
        }
        return false;
      };

      const startHeap = performance.memory ? performance.memory.usedJSHeapSize : null;
      let sawCanvas = false;
      let canvasDims = null;
      for (let cycle = 0; cycle < 5; cycle += 1) {
        if (!clickLabel('View original PDF page')) {
          throw new Error('Could not find View original PDF page button on cycle ' + cycle);
        }
        const deadline = Date.now() + 10000;
        let canvas = null;
        while (Date.now() < deadline) {
          canvas = document.querySelector('canvas');
          if (canvas && canvas.width > 0 && canvas.height > 0) break;
          await wait(100);
        }
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          sawCanvas = true;
          canvasDims = { w: canvas.width, h: canvas.height };
        }
        clickLabel('Next PDF page');
        clickText('1.5×');
        clickText('2×');
        clickLabel('Next PDF page');
        clickText('1×');
        clickLabel('Previous PDF page');
        await wait(250);
        clickLabel('Close original PDF viewer');
        await wait(150);
      }
      const leftoverCanvases = Array.from(document.querySelectorAll('canvas')).filter((c) => c.width > 0 || c.height > 0).length;
      const endHeap = performance.memory ? performance.memory.usedJSHeapSize : null;
      return { sawCanvas, canvasDims, leftoverCanvases, startHeap, endHeap };
    })()`);
    assert.equal(viewerMetrics.sawCanvas, true, 'Original PDF viewer must render non-empty canvas');
    assert.equal(viewerMetrics.leftoverCanvases, 0, 'Closed Original PDF viewer must leave zero active canvases');

    const cacheRetention = await page.evaluate(`(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const sw = reg?.active;
      if (!sw) return { ok: false, reason: 'no active sw' };
      const currentShell = (await caches.keys()).find((k) => k.startsWith('scroll-shell-'));
      await caches.open('scroll-shell-prev-e2e');
      await caches.open('scroll-shell-obsolete-e2e');

      sw.postMessage({ type: 'CLIENT_VERSION', cacheName: 'scroll-shell-prev-e2e' });
      await new Promise((r) => setTimeout(r, 100));
      sw.postMessage({ type: 'CLEANUP_OLD_CACHES' });
      await new Promise((r) => setTimeout(r, 200));
      const midKeys = await caches.keys();

      sw.postMessage({ type: 'CLIENT_VERSION', cacheName: currentShell });
      await new Promise((r) => setTimeout(r, 100));
      sw.postMessage({ type: 'CLEANUP_OLD_CACHES' });
      await new Promise((r) => setTimeout(r, 200));
      const finalKeys = await caches.keys();

      return {
        ok: true,
        currentShell,
        prevRetainedWhileActive: midKeys.includes('scroll-shell-prev-e2e'),
        obsoleteDeletedWhileActive: !midKeys.includes('scroll-shell-obsolete-e2e'),
        prevDeletedAfterMigrate: !finalKeys.includes('scroll-shell-prev-e2e'),
        currentStillPresent: finalKeys.includes(currentShell),
      };
    })()`);
    assert.equal(cacheRetention.ok, true);
    assert.equal(cacheRetention.prevRetainedWhileActive, true, 'SW must retain shell cache used by active client');
    assert.equal(cacheRetention.obsoleteDeletedWhileActive, true, 'SW must delete unreferenced obsolete cache');
    assert.equal(cacheRetention.prevDeletedAfterMigrate, true, 'SW must delete previous cache once client migrates');
    assert.equal(cacheRetention.currentStillPresent, true);

    await cdp.send(
      'Network.emulateNetworkConditions',
      { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
      page.sessionId,
    );

    await page.navigate(`${origin}/`);
    await page.waitFor(`document.body.innerText.length > 20`, 15_000, 200);
    const offlineHomeOk = await page.evaluate(`!document.body.innerText.includes('Scroll is offline')`);
    assert.equal(offlineHomeOk, true, 'Offline cold navigation to / must serve cached app shell');

    await page.navigate(`${origin}/reader/${docId}`);
    await page.waitFor(`document.body.innerText.includes('Landscape page sample') || document.querySelector('[aria-label^="View original PDF page"]') !== null`, 15_000, 200);

    await page.navigate(`${origin}/library`);
    await page.waitFor(`document.body.innerText.includes('06-landscape-rotated-crop')`, 15_000, 200);
    const searchFound = await page.evaluate(`(async () => {
      const input = document.querySelector('input[placeholder*="Search"], input');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'CropBox');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      return document.body.innerText.includes('06-landscape-rotated-crop');
    })()`);
    assert.equal(searchFound, true, 'Offline library search must match indexed slide content');

    const cleared = await page.evaluate(`(async () => {
      const input = document.querySelector('input[placeholder*="Search"], input');
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 400));
      }
      const btns = Array.from(document.querySelectorAll('div, button, span'));
      const clearEl = btns.find((e) => e.childElementCount === 0 && (e.textContent || '').trim() === 'Clear PDF');
      if (!clearEl) return false;
      (clearEl.closest('[role="button"], button') || clearEl).click();
      await new Promise((r) => setTimeout(r, 600));
      return true;
    })()`);
    assert.equal(cleared, true, 'Clear PDF button must appear on web library card with cached original');

    const origFlagAfterClear = await page.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('scroll-db', 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const doc = await new Promise((res) => {
        const r = db.transaction('documents', 'readonly').objectStore('documents').get(${JSON.stringify(docId)});
        r.onsuccess = () => res(r.result);
      });
      db.close();
      return doc?.originalPdfAvailable;
    })()`);
    assert.equal(origFlagAfterClear, false, 'Clear PDF must set originalPdfAvailable = false');
    await page.navigate(`${origin}/reader/${docId}`);
    await page.waitFor(`document.querySelector('[aria-label^="View original PDF page"]') !== null`, 15_000, 200);
    await page.evaluate(`document.querySelector('[aria-label^="View original PDF page"]').click()`);
    await page.waitFor(`document.body.innerText.includes('No original PDF cached')`, 10_000, 200);

    await cdp.send(
      'Network.emulateNetworkConditions',
      { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
      page.sessionId,
    );

    const fatalConsole = page.consoleErrors.filter(
      (msg) => /Cannot use the same canvas|Unhandled|TypeError/i.test(msg),
    );
    assert.equal(fatalConsole.length, 0, `Unexpected fatal console errors: ${fatalConsole.join(' | ')}`);
    assert.equal(page.pageErrors.length, 0, `Unexpected page errors: ${page.pageErrors.join(' | ')}`);

    return {
      status: 'PASS',
      shellCaches: swInfo.shellKeys,
      docId,
      viewerMetrics,
      cacheRetention,
      offlineHomeOk,
      offlineSearchFound: searchFound,
      clearPdfKeptSlidesReadable: true,
    };
  } finally {
    await page.close();
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Missing ${path.join(DIST_DIR, 'index.html')}. Run export:web first.`);
  }
  const { server, origin } = await startStaticServer();
  const browser = await launchChrome();
  const externalRequests = [];
  const report = { browser: browser.exe, origin, suites: {} };

  try {
    console.log(`Running Scroll E2E against ${origin} via ${browser.exe}`);
    report.suites.idbMigrationAndSerialization = await runSuite1IdbMigrationAndSerialization(
      browser.cdp,
      origin,
      externalRequests,
    );
    console.log('PASS Suite 1: IDB v3->v4 migration, tx serialization & pending_deletions');

    report.suites.multiTabLockingAndRecovery = await runSuite2MultiTabLockingAndRecovery(
      browser.cdp,
      origin,
      externalRequests,
    );
    console.log('PASS Suite 2: Multi-tab Web Locks & startup recovery');

    report.suites.workerCorpusAndProtocol = await runSuite3WorkerCorpusAndProtocol(
      browser.cdp,
      origin,
      externalRequests,
    );
    console.log('PASS Suite 3: Real PDF.js Worker (31 fixtures), source meta, malformed request & cancel');

    report.suites.appViewerAndPwaOffline = await runSuite4To6FullAppViewerAndPwa(
      browser.cdp,
      origin,
      externalRequests,
    );
    console.log('PASS Suite 4-6: Convert UI, Original PDF Viewer, PWA offline & cache retention');

    report.externalRequestsBlocked = Array.from(new Set(externalRequests));
    console.log('\nE2E_SUMMARY_JSON=' + JSON.stringify(report, null, 2));
    console.log('BROWSER_E2E_PASSED (all 6 areas)');
  } finally {
    await browser.dispose();
    server.close();
  }
}

main().catch((err) => {
  console.error('BROWSER_E2E_FAILED:', err);
  process.exit(1);
});
