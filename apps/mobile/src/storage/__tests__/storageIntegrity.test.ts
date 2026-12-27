import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentMeta, Slide } from '@scroll/contracts';
import {
  chunkItems,
  deriveImportJobId,
  isActiveImportStatus,
  type ImportJob,
} from '../types';

type MockRecord = Record<string, unknown>;

interface FakeStoreState {
  keyPath: string;
  rows: Map<string, MockRecord>;
  indexes: Map<string, string>;
}

interface FakeDbBehavior {
  failOpensLeft?: number;
  blockOpensLeft?: number;
  failPutAfterCount?: number;
}

function createFakeIndexedDb(behavior: FakeDbBehavior = {}) {
  const databases = new Map<string, Map<string, FakeStoreState>>();
  const openDbs: Array<{ name: string; db: IDBDatabase }> = [];
  let putCounter = 0;

  function buildDatabase(name: string, stores: Map<string, FakeStoreState>): IDBDatabase {
    const db = {
      name,
      objectStoreNames: {
        contains: (storeName: string) => stores.has(storeName),
      },
      onversionchange: null as ((ev: Event) => void) | null,
      onclose: null as ((ev: Event) => void) | null,
      close() {
        db.onclose?.({ target: db } as unknown as Event);
      },
      createObjectStore(storeName: string, opts: { keyPath: string }) {
        const state: FakeStoreState = {
          keyPath: opts.keyPath,
          rows: new Map(),
          indexes: new Map(),
        };
        stores.set(storeName, state);
        return {
          createIndex(indexName: string, keyPath: string) {
            state.indexes.set(indexName, keyPath);
          },
        };
      },
      transaction(storeNames: string | string[], _mode: IDBTransactionMode) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        let pendingRequests = 0;
        let finishScheduled = false;
        let txClosed = false;

        const scheduleFinish = () => {
          if (finishScheduled || txClosed) return;
          finishScheduled = true;
          setTimeout(() => {
            finishScheduled = false;
            if (txClosed) return;
            if (tx.error) {
              txClosed = true;
              tx.onerror?.({ target: tx } as unknown as Event);
              return;
            }
            if (pendingRequests > 0) {
              return;
            }
            txClosed = true;
            tx.oncomplete?.({ target: tx } as unknown as Event);
          }, 0);
        };

        const runTxReq = <T>(execute: () => T): IDBRequest<T> => {
          pendingRequests += 1;
          const req = {
            result: undefined as unknown as T,
            error: null as DOMException | null,
            onsuccess: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
          };
          queueMicrotask(() => {
            try {
              req.result = execute();
              req.onsuccess?.({ target: req } as unknown as Event);
            } catch (err) {
              req.error = err as DOMException;
              req.onerror?.({ target: req } as unknown as Event);
            } finally {
              pendingRequests = Math.max(0, pendingRequests - 1);
              if (pendingRequests === 0) {
                scheduleFinish();
              }
            }
          });
          return req as unknown as IDBRequest<T>;
        };

        const tx = {
          error: null as DOMException | null,
          oncomplete: null as ((ev: Event) => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          onabort: null as ((ev: Event) => void) | null,
          objectStore(storeName: string) {
            if (!names.includes(storeName)) {
              throw new Error(`Store ${storeName} not in transaction`);
            }
            const state = stores.get(storeName);
            if (!state) {
              throw new Error(`Missing object store ${storeName}`);
            }
            return {
              get: (key: IDBValidKey) =>
                runTxReq(() => state.rows.get(String(key))),
              getAll: () =>
                runTxReq(() => Array.from(state.rows.values())),
              getAllKeys: () =>
                runTxReq(() => Array.from(state.rows.keys())),
              put: (value: MockRecord) => {
                putCounter += 1;
                if (
                  behavior.failPutAfterCount !== undefined &&
                  putCounter > behavior.failPutAfterCount
                ) {
                  tx.error = new Error('Simulated IDB quota error') as DOMException;
                  scheduleFinish();
                  return;
                }
                const key = String(value[state.keyPath]);
                state.rows.set(key, value);
                scheduleFinish();
              },
              delete: (key: IDBValidKey) => {
                state.rows.delete(String(key));
                scheduleFinish();
              },
              index(indexName: string) {
                const keyPath = state.indexes.get(indexName);
                if (!keyPath) {
                  throw new Error(`Missing index ${indexName}`);
                }
                return {
                  getAll: (key: IDBValidKey) =>
                    runTxReq(() =>
                      Array.from(state.rows.values()).filter(
                        (row) => row[keyPath] === key,
                      ),
                    ),
                  getAllKeys: (key: IDBValidKey) =>
                    runTxReq(() =>
                      Array.from(state.rows.entries())
                        .filter(([, row]) => row[keyPath] === key)
                        .map(([k]) => k),
                    ),
                };
              },
            };
          },
        };
        scheduleFinish();
        return tx as unknown as IDBTransaction;
      },
    } as unknown as IDBDatabase;
    openDbs.push({ name, db });
    return db;
  }

  const fakeIdb = {
    open(name: string, _version?: number): IDBOpenDBRequest {
      const req = {
        result: undefined as unknown as IDBDatabase,
        error: null as DOMException | null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        if ((behavior.blockOpensLeft ?? 0) > 0) {
          behavior.blockOpensLeft = (behavior.blockOpensLeft ?? 0) - 1;
          req.onblocked?.({ target: req } as unknown as Event);
          return;
        }
        if ((behavior.failOpensLeft ?? 0) > 0) {
          behavior.failOpensLeft = (behavior.failOpensLeft ?? 0) - 1;
          req.error = new Error('Simulated IDB open failure') as DOMException;
          req.onerror?.({ target: req } as unknown as Event);
          return;
        }
        let stores = databases.get(name);
        const needsUpgrade = !stores;
        if (!stores) {
          stores = new Map();
          databases.set(name, stores);
        }
        const db = buildDatabase(name, stores);
        req.result = db;
        if (needsUpgrade) {
          req.onupgradeneeded?.({ target: req } as unknown as Event);
        }
        req.onsuccess?.({ target: req } as unknown as Event);
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    fakeIdb,
    openDbs,
    resetPutCounter: () => {
      putCounter = 0;
    },
  };
}

function makeDoc(overrides: Partial<DocumentMeta> = {}): DocumentMeta {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id: 'doc_test_1',
    title: 'Test Doc',
    fileName: 'test.pdf',
    sha256: 'a'.repeat(64),
    byteSize: 1024,
    pageCount: 2,
    slideCount: 0,
    status: 'parsing',
    lastSlideIndex: 0,
    lastSourcePageIndex: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeSlide(docId: string, index: number): Slide {
  return {
    id: `${docId}_s_${index}`,
    kind: 'text',
    body: `Slide ${index} body text.`,
    anchor: {
      documentId: docId,
      sourcePageIndex: Math.floor(index / 2),
      blockOffset: index % 2,
    },
  };
}

describe('storage types helpers', () => {
  it('chunks arrays cleanly including empty and non-positive chunk sizes', () => {
    expect(chunkItems([], 3)).toEqual([]);
    expect(chunkItems([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkItems([1, 2], 0)).toEqual([[1], [2]]);
  });

  it('classifies active vs terminal import job statuses accurately', () => {
    expect(isActiveImportStatus('queued')).toBe(true);
    expect(isActiveImportStatus('hashing')).toBe(true);
    expect(isActiveImportStatus('parsing')).toBe(true);
    expect(isActiveImportStatus('persisting')).toBe(true);
    expect(isActiveImportStatus('completed')).toBe(false);
    expect(isActiveImportStatus('failed')).toBe(false);
    expect(isActiveImportStatus('canceled')).toBe(false);
  });

  it('derives deterministic import job ids', () => {
    expect(deriveImportJobId('doc_abc', 12345)).toBe('job_doc_abc_12345');
  });
});

describe('F10-F13 IndexedDB integrity', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('resets poisoned dbPromise after onerror and onblocked, and reopens after onversionchange', async () => {
    const mock = createFakeIndexedDb({ failOpensLeft: 1, blockOpensLeft: 1 });
    vi.stubGlobal('indexedDB', mock.fakeIdb);

    const { openIdb } = await import('../repository.web');

    await expect(openIdb()).rejects.toThrow('blocked');
    await expect(openIdb()).rejects.toThrow('Simulated IDB open failure');

    const db1 = await openIdb();
    expect(db1).toBeDefined();

    // Simulate another tab triggering a schema upgrade.
    db1.onversionchange?.({} as IDBVersionChangeEvent);
    const db2 = await openIdb();
    expect(db2).not.toBe(db1);
  });

  it('resets poisoned blobDbPromise after failure and onblocked', async () => {
    const mock = createFakeIndexedDb({ failOpensLeft: 1, blockOpensLeft: 1 });
    vi.stubGlobal('indexedDB', mock.fakeIdb);

    const { openBlobDb } = await import('../../pdf/pdfBlobStore.web');

    await expect(openBlobDb()).rejects.toThrow('blocked');
    await expect(openBlobDb()).rejects.toThrow('Simulated IDB open failure');

    const db = await openBlobDb();
    expect(db).toBeDefined();
  });

  it('supports soft delete, restore, and full permanent deletion across all stores', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);

    const { scrollRepository } = await import('../repository.web');
    const doc = makeDoc({ status: 'ready', slideCount: 2 });
    const slides = [makeSlide(doc.id, 0), makeSlide(doc.id, 1)];

    await scrollRepository.upsertDocument(doc);
    await scrollRepository.replaceSlides(doc.id, slides);
    await scrollRepository.toggleBookmark(doc.id, slides[0]!, 0);
    await scrollRepository.toggleHighlight(doc.id, slides[0]!, 0);
    await scrollRepository.upsertNote(doc.id, slides[0]!, 0, 'Keep me');
    await scrollRepository.upsertImportJob({
      id: deriveImportJobId(doc.id, 1),
      documentId: doc.id,
      status: 'completed',
      processedPages: 2,
      totalPages: 2,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    });

    await scrollRepository.softDeleteDocument(doc.id);
    expect(await scrollRepository.getDocument(doc.id)).toBeNull();
    expect((await scrollRepository.getSlides(doc.id)).length).toBe(2);

    await scrollRepository.restoreDocument(doc.id);
    expect((await scrollRepository.getDocument(doc.id))?.id).toBe(doc.id);

    await scrollRepository.permanentlyDeleteDocument(doc.id);
    expect(await scrollRepository.getDocument(doc.id)).toBeNull();
    expect(await scrollRepository.getSlides(doc.id)).toEqual([]);
    expect(await scrollRepository.listBookmarks(doc.id)).toEqual([]);
    expect(await scrollRepository.listHighlights(doc.id)).toEqual([]);
    expect(await scrollRepository.listNotes(doc.id)).toEqual([]);
    expect(await scrollRepository.listImportJobs(doc.id)).toEqual([]);
  });

  it('chunks generation writes and rolls back only the failed generation on error', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);
    const { scrollRepository } = await import('../repository.web');

    const doc = makeDoc({ status: 'ready', slideCount: 0 });
    await scrollRepository.upsertDocument(doc);

    const v1 = [makeSlide(doc.id, 0), makeSlide(doc.id, 1), makeSlide(doc.id, 2)];
    const gen1 = await scrollRepository.replaceSlides(doc.id, v1, {
      chunkSize: 2,
      generation: 100,
    });
    expect(gen1).toBe(100);
    expect((await scrollRepository.getSlides(doc.id)).map((s) => s.id)).toEqual(
      v1.map((s) => s.id),
    );

    // Fail partway through publishing v2 — v1 must remain intact and visible!
    const failingMock = createFakeIndexedDb({ failPutAfterCount: 8 });
    vi.stubGlobal('indexedDB', failingMock.fakeIdb);
    vi.resetModules();
    const { scrollRepository: repo2 } = await import('../repository.web');

    const doc2 = makeDoc({ id: 'doc_atomic', status: 'ready', slideCount: 0 });
    await repo2.upsertDocument(doc2);
    await repo2.replaceSlides(
      doc2.id,
      [makeSlide(doc2.id, 0), makeSlide(doc2.id, 1)],
      { chunkSize: 2, generation: 200 },
    );
    // Count so far: upsert doc (1) + 2 slides (3) + publish doc (4).
    // Next replaceSlides with 6 slides will hit failure at put #9.
    await expect(
      repo2.replaceSlides(
        doc2.id,
        Array.from({ length: 6 }, (_, i) => makeSlide(doc2.id, 10 + i)),
        { chunkSize: 2, generation: 201 },
      ),
    ).rejects.toThrow('Simulated IDB quota error');

    const surviving = await repo2.getSlides(doc2.id);
    expect(surviving.map((s) => s.id)).toEqual([`${doc2.id}_s_0`, `${doc2.id}_s_1`]);
  });

  it('recovers interrupted import jobs and orphan parsing documents on startup', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);
    const { scrollRepository } = await import('../repository.web');

    const readyDoc = makeDoc({ id: 'doc_ready', status: 'ready', slideCount: 1 });
    await scrollRepository.upsertDocument(readyDoc);
    const readyGen = await scrollRepository.replaceSlides(
      readyDoc.id,
      [makeSlide(readyDoc.id, 0)],
      { generation: 500 },
    );
    const staleJob: ImportJob = {
      id: 'job_ready_stale',
      documentId: readyDoc.id,
      status: 'persisting',
      processedPages: 2,
      totalPages: 2,
      generation: readyGen,
      createdAt: readyDoc.createdAt,
      updatedAt: readyDoc.updatedAt,
    };
    await scrollRepository.upsertImportJob(staleJob);

    const brokenDoc = makeDoc({ id: 'doc_broken', status: 'parsing', slideCount: 0 });
    await scrollRepository.upsertDocument(brokenDoc);
    const brokenJob: ImportJob = {
      id: 'job_broken',
      documentId: brokenDoc.id,
      status: 'parsing',
      processedPages: 1,
      totalPages: 5,
      generation: 501,
      createdAt: brokenDoc.createdAt,
      updatedAt: brokenDoc.updatedAt,
    };
    await scrollRepository.upsertImportJob(brokenJob);

    const orphanDoc = makeDoc({ id: 'doc_orphan', status: 'parsing', slideCount: 0 });
    await scrollRepository.upsertDocument(orphanDoc);

    const recovered = await scrollRepository.recoverInterruptedImports('2026-12-26T11:00:00.000Z');
    const byId = new Map(recovered.map((j) => [j.id, j]));

    expect(byId.get('job_ready_stale')?.status).toBe('completed');
    expect(byId.get('job_broken')?.status).toBe('failed');
    expect((await scrollRepository.getDocument(brokenDoc.id))?.status).toBe('error');
    expect((await scrollRepository.getDocument(orphanDoc.id))?.status).toBe('error');
    expect((await scrollRepository.getDocument(readyDoc.id))?.status).toBe('ready');
  });

  it('persists typed ContentBlock[] and cleans orphaned PDF blobs without deleting soft-deleted docs', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);

    const { scrollRepository } = await import('../repository.web');
    const { savePdfBlob, listPdfBlobIds } = await import('../../pdf/pdfBlobStore.web');

    const activeDoc = makeDoc({ id: 'doc_active_blob', status: 'ready', slideCount: 1 });
    const trashedDoc = makeDoc({
      id: 'doc_trashed_blob',
      status: 'ready',
      slideCount: 0,
      deletedAt: '2026-12-26T10:30:00.000Z',
    });
    const slideWithBlocks: Slide = {
      id: 'doc_active_blob_s_0',
      kind: 'text',
      body: '• One\n• Two',
      blocks: [{ type: 'list', ordered: false, items: ['One', 'Two'], blockIndex: 0 }],
      extractionVersion: 1,
      layoutVersion: 1,
      anchor: { documentId: activeDoc.id, sourcePageIndex: 0, blockOffset: 0 },
    };

    await scrollRepository.upsertDocument(activeDoc);
    await scrollRepository.upsertDocument(trashedDoc);
    await scrollRepository.replaceSlides(activeDoc.id, [slideWithBlocks], { generation: 700 });

    const stored = await scrollRepository.getSlides(activeDoc.id);
    expect(stored[0]?.blocks).toEqual([
      { type: 'list', ordered: false, items: ['One', 'Two'], blockIndex: 0 },
    ]);
    expect(stored[0]?.extractionVersion).toBe(1);
    expect(stored[0]?.layoutVersion).toBe(1);

    await savePdfBlob(activeDoc.id, new Blob(['%PDF-1.7 active']));
    await savePdfBlob(trashedDoc.id, new Blob(['%PDF-1.7 trashed']));
    await savePdfBlob('doc_ghost_orphan', new Blob(['%PDF-1.7 orphan']));

    await scrollRepository.recoverInterruptedImports('2026-12-26T11:30:00.000Z');
    const remaining = (await listPdfBlobIds()).sort();
    expect(remaining).toEqual([activeDoc.id, trashedDoc.id].sort());
  });

  it('publishes string generationId + doc + job atomically and rejects stale progress writes', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);
    const {
      scrollRepository,
      stageAndPublishSlides,
      updateImportJobIfActive,
    } = await import('../repository.web');

    const doc = makeDoc({ id: 'doc_pub', status: 'parsing', slideCount: 0 });
    await scrollRepository.upsertDocument(doc);
    const job: ImportJob = {
      id: 'job_pub_1',
      documentId: doc.id,
      status: 'persisting',
      processedPages: 1,
      totalPages: 2,
      generationId: 'gen_alpha',
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
    await scrollRepository.upsertImportJob(job);

    const pub = await stageAndPublishSlides({
      documentId: doc.id,
      slides: [makeSlide(doc.id, 0), makeSlide(doc.id, 1)],
      generationId: 'gen_alpha',
      pageCount: 2,
      truncated: true,
      truncationReason: 'Stopped at 2-page cap.',
      originalPdfAvailable: true,
      job,
      nowIso: '2026-12-27T12:00:00.000Z',
    });

    expect(pub.document.status).toBe('ready');
    expect(pub.document.activeGenerationId).toBe('gen_alpha');
    expect(pub.document.contentRevision).toBe(1);
    expect(pub.document.truncated).toBe(true);
    expect(pub.document.originalPdfAvailable).toBe(true);
    expect((await scrollRepository.listImportJobs(doc.id))[0]?.status).toBe('completed');
    expect((await scrollRepository.getSlides(doc.id)).length).toBe(2);

    // Late progress update must NOT revert completed job back to extracting.
    const accepted = await updateImportJobIfActive({
      ...job,
      status: 'extracting',
      progress: 50,
    });
    expect(accepted).toBe(false);
    expect((await scrollRepository.listImportJobs(doc.id))[0]?.status).toBe('completed');
  });

  it('skips locked active imports during startup recovery', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);
    vi.stubGlobal('navigator', {});

    const { scrollRepository } = await import('../repository.web');
    const { tryWithDocumentImportLock } = await import('../../import/importLock.web');

    const activeDoc = makeDoc({ id: 'doc_tab_a', status: 'parsing', slideCount: 0 });
    await scrollRepository.upsertDocument(activeDoc);
    await scrollRepository.upsertImportJob({
      id: 'job_tab_a',
      documentId: activeDoc.id,
      status: 'extracting',
      processedPages: 1,
      totalPages: 10,
      generationId: 'gen_live',
      createdAt: activeDoc.createdAt,
      updatedAt: activeDoc.updatedAt,
    });

    await tryWithDocumentImportLock(activeDoc.id, async () => {
      await scrollRepository.recoverInterruptedImports('2026-12-27T12:05:00.000Z');
      expect((await scrollRepository.getDocument(activeDoc.id))?.status).toBe('parsing');
      expect((await scrollRepository.listImportJobs(activeDoc.id))[0]?.status).toBe('extracting');
    });
  });

  it('returns typed BlobSaveResult, supports removing only original PDF, and updates prefs/stats atomically', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);

    const {
      scrollRepository,
      patchPrefs,
      removeCachedOriginalPdf,
      getStorageDiagnostics,
    } = await import('../repository.web');
    const { savePdfBlobDetailed, getBlobStoreDiagnostics } = await import('../../pdf/pdfBlobStore.web');

    const tooBig = new Blob([new Uint8Array(26 * 1024 * 1024)]);
    const bigRes = await savePdfBlobDetailed('doc_big', tooBig);
    expect(bigRes.ok).toBe(false);
    if (!bigRes.ok) expect(bigRes.reason).toBe('too_large');

    const doc = makeDoc({ id: 'doc_blob_rm', status: 'ready', slideCount: 1, originalPdfAvailable: true });
    await scrollRepository.upsertDocument(doc);
    await scrollRepository.replaceSlides(doc.id, [makeSlide(doc.id, 0)], { generation: 900 });
    expect((await savePdfBlobDetailed(doc.id, new Blob(['%PDF-1.7']))).ok).toBe(true);

    const diagBefore = await getBlobStoreDiagnostics();
    expect(diagBefore.blobCount).toBe(1);
    expect(diagBefore.inconsistentIds).toEqual([]);

    const rm = await removeCachedOriginalPdf(doc.id);
    expect(rm.ok).toBe(true);
    expect((await scrollRepository.getDocument(doc.id))?.originalPdfAvailable).toBe(false);
    expect((await scrollRepository.getSlides(doc.id)).length).toBe(1);

    await patchPrefs({ fontScale: 1.15 });
    const p2 = await patchPrefs({ density: 'airy' });
    expect(p2.fontScale).toBe(1.15);
    expect(p2.density).toBe('airy');

    const r1 = await scrollRepository.recordSlideRead();
    const r2 = await scrollRepository.recordSlideRead();
    expect(r1.totalSlidesRead).toBe(1);
    expect(r2.totalSlidesRead).toBe(2);

    const fullDiag = await getStorageDiagnostics();
    expect(fullDiag.prefsCorrupt).toBe(false);
    expect(fullDiag.statsCorrupt).toBe(false);
    expect(fullDiag.pendingDeletions).toBe(0);
  });

  it('enforces fencing token & ownership check on publish and reconciles missing blobs without failing ready docs', async () => {
    const mock = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', mock.fakeIdb);
    vi.stubGlobal('navigator', {});

    const { scrollRepository, stageAndPublishSlides } = await import('../repository.web');
    const { tryWithDocumentImportLock } = await import('../../import/importLock.web');

    // IDB lease fallback reports crossTabSafe: true and issues monotonic fencing tokens.
    let firstToken = 0;
    const lock1 = await tryWithDocumentImportLock('doc_fence', async (lease) => {
      expect(lease.mechanism).toBe('idb-lease');
      expect(lease.crossTabSafe).toBe(true);
      expect(typeof lease.fencingToken).toBe('number');
      firstToken = lease.fencingToken!;
      expect(await lease.verifyStillHeld()).toBe(true);
      return 'ok';
    });
    expect(lock1.acquired).toBe(true);

    const doc = makeDoc({ id: 'doc_fence', status: 'parsing', slideCount: 0 });
    await scrollRepository.upsertDocument(doc);

    await expect(
      stageAndPublishSlides({
        documentId: doc.id,
        slides: [makeSlide(doc.id, 0)],
        generationId: 'gen_lost',
        pageCount: 1,
        verifyLockOwnership: async () => false,
      }),
    ).rejects.toThrow(/lock lease expired/i);

    // Publish with higher fencing token 5, then verify older token 4 is rejected.
    await stageAndPublishSlides({
      documentId: doc.id,
      slides: [makeSlide(doc.id, 0)],
      generationId: 'gen_new',
      pageCount: 1,
      originalPdfAvailable: true,
      lockFencingToken: Math.max(firstToken, 5),
    });

    await expect(
      stageAndPublishSlides({
        documentId: doc.id,
        slides: [makeSlide(doc.id, 0)],
        generationId: 'gen_stale',
        pageCount: 1,
        expectedPreviousGenerationId: 'gen_new',
        lockFencingToken: 4,
      }),
    ).rejects.toThrow(/newer import lock holder/i);

    // Blob store has NO blob for doc_fence, yet doc.originalPdfAvailable was true.
    // Recovery must reconcile originalPdfAvailable -> false while keeping doc ready & readable!
    await scrollRepository.recoverInterruptedImports('2026-12-27T13:00:00.000Z');
    const reconciled = await scrollRepository.getDocument(doc.id);
    expect(reconciled?.status).toBe('ready');
    expect(reconciled?.originalPdfAvailable).toBe(false);
    expect((await scrollRepository.getSlides(doc.id)).length).toBe(1);
  });
});
