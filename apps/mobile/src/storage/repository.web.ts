import {
  DEFAULT_READER_PREFS,
  DocumentMetaSchema,
  OutboxOpSchema,
  ReaderPrefsSchema,
  ReadingStatsSchema,
  SlideNoteSchema,
  SlideSchema,
  type Bookmark,
  type DocumentMeta,
  type Highlight,
  type OutboxOp,
  type ReaderPrefs,
  type ReadingStats,
  type Slide,
  type SlideNote,
} from '@scroll/contracts';
import {
  createEmptyStats,
  normalizeStatsForDate,
  recordSlideReadStats,
} from '../stats/statsLogic';
import { deletePdfBlob, listPdfBlobIds } from '../pdf/pdfBlobStore.web';
import {
  SLIDE_WRITE_CHUNK_SIZE,
  chunkItems,
  deriveBookmarkId,
  deriveHighlightId,
  deriveNoteId,
  isActiveImportStatus,
  type FeedSlideItem,
  type ImportJob,
  type ScrollRepository,
} from './types';

const IDB_NAME = 'scroll-db';
const IDB_VERSION = 3;

interface StoredDocumentRecord extends DocumentMeta {
  activeGeneration?: number;
}

interface StoredSlideRecord {
  /** Primary key in `slides` object store (`${docId}:g${gen}:${idx}` for staged generations). */
  id: string;
  documentId: string;
  slideIndex: number;
  generation?: number;
  logicalSlideId?: string;
  slide: Slide;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let lastGeneration = 0;

function nextGeneration(explicit?: number): number {
  if (explicit !== undefined) {
    lastGeneration = Math.max(lastGeneration, explicit);
    return explicit;
  }
  const gen = Math.max(Date.now(), lastGeneration + 1);
  lastGeneration = gen;
  return gen;
}

/**
 * Opens IndexedDB with proper failure reset, `onblocked`, and `onversionchange` handling (F10).
 */
export function openIdb(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(IDB_NAME, IDB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('documents')) {
        db.createObjectStore('documents', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('slides')) {
        const store = db.createObjectStore('slides', { keyPath: 'id' });
        store.createIndex('by_document', 'documentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        const store = db.createObjectStore('bookmarks', { keyPath: 'id' });
        store.createIndex('by_document', 'documentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('highlights')) {
        const store = db.createObjectStore('highlights', { keyPath: 'id' });
        store.createIndex('by_document', 'documentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('notes')) {
        const store = db.createObjectStore('notes', { keyPath: 'id' });
        store.createIndex('by_document', 'documentId', { unique: false });
      }
      if (!db.objectStoreNames.contains('prefs')) {
        db.createObjectStore('prefs', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox_ops')) {
        db.createObjectStore('outbox_ops', { keyPath: 'opId' });
      }
      if (!db.objectStoreNames.contains('import_jobs')) {
        const jobs = db.createObjectStore('import_jobs', { keyPath: 'id' });
        jobs.createIndex('by_document', 'documentId', { unique: false });
      }
    };
    req.onblocked = () => {
      reject(new Error('IndexedDB upgrade blocked by another open tab.'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise === pending) {
          dbPromise = null;
        }
      };
      db.onclose = () => {
        if (dbPromise === pending) {
          dbPromise = null;
        }
      };
      resolve(db);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('IndexedDB open failed'));
    };
  }).catch((err: unknown) => {
    // Reset cached promise on EVERY failure so subsequent calls can retry (F10).
    if (dbPromise === pending) {
      dbPromise = null;
    }
    throw err;
  });

  dbPromise = pending;
  return pending;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function deleteSlideRecordsByPredicate(
  db: IDBDatabase,
  documentId: string,
  shouldDelete: (rec: StoredSlideRecord) => boolean,
): Promise<void> {
  const tx = db.transaction('slides', 'readwrite');
  const store = tx.objectStore('slides');
  const records = await reqToPromise<StoredSlideRecord[]>(
    store.index('by_document').getAll(documentId),
  );
  for (const rec of records) {
    if (shouldDelete(rec)) {
      store.delete(rec.id);
    }
  }
  await txDone(tx);
}

async function deleteByDocumentIndex(
  db: IDBDatabase,
  storeName: 'slides' | 'bookmarks' | 'highlights' | 'notes' | 'import_jobs',
  documentId: string,
): Promise<void> {
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  const keys = await reqToPromise<IDBValidKey[]>(
    store.index('by_document').getAllKeys(documentId),
  );
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
}

function filterActiveSlides(
  records: readonly StoredSlideRecord[],
  activeGeneration: number | undefined,
): Slide[] {
  const visible =
    activeGeneration !== undefined
      ? records.filter((r) => r.generation === activeGeneration)
      : records.filter((r) => r.generation === undefined);
  return visible
    .sort((a, b) => a.slideIndex - b.slideIndex)
    .map((record) => record.slide);
}

function stripInternalDocFields(doc: StoredDocumentRecord): DocumentMeta {
  const { activeGeneration: _gen, ...meta } = doc;
  return meta;
}

/**
 * Web-only IndexedDB storage adapter (zero `expo-sqlite` WASM imported on web).
 * Implements F10 (retryable open + versionchange/blocked), F11 (explicit soft/restore/permanent delete),
 * F12 (persistent `import_jobs` + startup recovery), and F13 (chunked generation-based slide writes).
 */
export const scrollRepository: ScrollRepository = {
  async init() {
    await openIdb();
  },

  async listDocuments() {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readonly');
    const all = await reqToPromise<StoredDocumentRecord[]>(
      tx.objectStore('documents').getAll(),
    );
    return all
      .filter((doc) => !doc.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(stripInternalDocFields);
  },

  async getDocument(id) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readonly');
    const found = await reqToPromise<StoredDocumentRecord | undefined>(
      tx.objectStore('documents').get(id),
    );
    if (!found || found.deletedAt) {
      return null;
    }
    return stripInternalDocFields(found);
  },

  async upsertDocument(doc) {
    const valid = DocumentMetaSchema.parse(doc);
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const existing = await reqToPromise<StoredDocumentRecord | undefined>(
      store.get(valid.id),
    );
    // Preserve activeGeneration across metadata updates so published slides remain visible.
    const next: StoredDocumentRecord = {
      ...valid,
      activeGeneration: existing?.activeGeneration,
    };
    store.put(next);
    await txDone(tx);
  },

  async softDeleteDocument(id, nowIso = new Date().toISOString()) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const existing = await reqToPromise<StoredDocumentRecord | undefined>(store.get(id));
    if (existing) {
      store.put({ ...existing, deletedAt: nowIso, updatedAt: nowIso });
    }
    await txDone(tx);
  },

  async restoreDocument(id, nowIso = new Date().toISOString()) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const existing = await reqToPromise<StoredDocumentRecord | undefined>(store.get(id));
    if (existing) {
      store.put({ ...existing, deletedAt: null, updatedAt: nowIso });
    }
    await txDone(tx);
  },

  async permanentlyDeleteDocument(id) {
    const db = await openIdb();
    await deleteByDocumentIndex(db, 'slides', id);
    await deleteByDocumentIndex(db, 'bookmarks', id);
    await deleteByDocumentIndex(db, 'highlights', id);
    await deleteByDocumentIndex(db, 'notes', id);
    await deleteByDocumentIndex(db, 'import_jobs', id);
    const tx = db.transaction('documents', 'readwrite');
    tx.objectStore('documents').delete(id);
    await txDone(tx);
    await deletePdfBlob(id);
  },

  async getSlides(documentId) {
    const db = await openIdb();
    const tx = db.transaction(['documents', 'slides'], 'readonly');
    const doc = await reqToPromise<StoredDocumentRecord | undefined>(
      tx.objectStore('documents').get(documentId),
    );
    const records = await reqToPromise<StoredSlideRecord[]>(
      tx.objectStore('slides').index('by_document').getAll(documentId),
    );
    return filterActiveSlides(records, doc?.activeGeneration);
  },

  async listAllFeedSlides() {
    const docs = await this.listDocuments();
    const items: FeedSlideItem[] = [];
    for (const doc of docs) {
      const slides = await this.getSlides(doc.id);
      for (let i = 0; i < slides.length; i += 1) {
        items.push({
          slide: slides[i]!,
          docTitle: doc.title,
          docPageCount: doc.pageCount,
          slideIndexInDoc: i,
          docSlideCount: slides.length,
        });
      }
    }
    return items;
  },

  async replaceSlides(documentId, slides, options) {
    const validated = slides.map((s) => SlideSchema.parse(s));
    const db = await openIdb();
    const chunkSize = options?.chunkSize ?? SLIDE_WRITE_CHUNK_SIZE;
    const generation = nextGeneration(options?.generation);
    const chunks = chunkItems(validated, chunkSize);

    try {
      // Stage new generation in small transactions so large decks stay responsive (F13).
      let offset = 0;
      for (const batch of chunks) {
        const tx = db.transaction('slides', 'readwrite');
        const slideStore = tx.objectStore('slides');
        for (let i = 0; i < batch.length; i += 1) {
          const slide = batch[i]!;
          const slideIndex = offset + i;
          const record: StoredSlideRecord = {
            id: `${documentId}:g${generation}:${slideIndex}`,
            logicalSlideId: slide.id,
            documentId,
            slideIndex,
            generation,
            slide,
          };
          slideStore.put(record);
        }
        await txDone(tx);
        offset += batch.length;
        if (chunks.length > 1) {
          await yieldEventLoop();
        }
      }

      // Atomically publish the completed generation pointer.
      const pubTx = db.transaction('documents', 'readwrite');
      const docStore = pubTx.objectStore('documents');
      const doc = await reqToPromise<StoredDocumentRecord | undefined>(
        docStore.get(documentId),
      );
      if (doc) {
        docStore.put({
          ...doc,
          activeGeneration: generation,
          slideCount: validated.length,
          updatedAt: new Date().toISOString(),
        });
      }
      await txDone(pubTx);

      // Clean up superseded generation rows best-effort after publication succeeds.
      void deleteSlideRecordsByPredicate(
        db,
        documentId,
        (rec) => rec.generation !== generation,
      ).catch(() => undefined);

      return generation;
    } catch (err) {
      // Roll back ONLY the unpublished generation so previously published slides remain intact.
      await deleteSlideRecordsByPredicate(
        db,
        documentId,
        (rec) => rec.generation === generation,
      ).catch(() => undefined);
      throw err;
    }
  },

  async upsertImportJob(job) {
    const db = await openIdb();
    const tx = db.transaction('import_jobs', 'readwrite');
    tx.objectStore('import_jobs').put(job);
    await txDone(tx);
  },

  async listImportJobs(documentId) {
    const db = await openIdb();
    const tx = db.transaction('import_jobs', 'readonly');
    const store = tx.objectStore('import_jobs');
    const rows = documentId
      ? await reqToPromise<ImportJob[]>(store.index('by_document').getAll(documentId))
      : await reqToPromise<ImportJob[]>(store.getAll());
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async recoverInterruptedImports(nowIso = new Date().toISOString()) {
    const db = await openIdb();
    const jobs = await this.listImportJobs();
    const recovered: ImportJob[] = [];

    for (const job of jobs) {
      if (!isActiveImportStatus(job.status)) {
        continue;
      }

      const tx = db.transaction('documents', 'readonly');
      const doc = await reqToPromise<StoredDocumentRecord | undefined>(
        tx.objectStore('documents').get(job.documentId),
      );

      // If document already finished publishing this generation, reconcile job as completed.
      if (
        doc &&
        doc.status === 'ready' &&
        doc.slideCount > 0 &&
        (job.generation === undefined || doc.activeGeneration === job.generation)
      ) {
        const reconciled: ImportJob = {
          ...job,
          status: 'completed',
          updatedAt: nowIso,
        };
        await this.upsertImportJob(reconciled);
        recovered.push(reconciled);
        continue;
      }

      // Remove any unpublished partial generation slides (never expose incomplete data as ready).
      if (job.generation !== undefined) {
        await deleteSlideRecordsByPredicate(
          db,
          job.documentId,
          (rec) => rec.generation === job.generation && rec.generation !== doc?.activeGeneration,
        ).catch(() => undefined);
      }

      const failedJob: ImportJob = {
        ...job,
        status: 'failed',
        errorMessage: 'Import was interrupted before completion.',
        updatedAt: nowIso,
      };
      await this.upsertImportJob(failedJob);
      recovered.push(failedJob);

      if (doc && doc.status === 'parsing') {
        const fixTx = db.transaction('documents', 'readwrite');
        fixTx.objectStore('documents').put({
          ...doc,
          status: 'error',
          errorMessage: 'Import was interrupted — tap Retry to re-convert.',
          updatedAt: nowIso,
        });
        await txDone(fixTx);
      }
    }

    // Also catch orphan documents stuck in `parsing` without an active job record.
    const docTx = db.transaction('documents', 'readwrite');
    const docStore = docTx.objectStore('documents');
    const allDocs = await reqToPromise<StoredDocumentRecord[]>(docStore.getAll());
    const knownDocIds = new Set<string>();
    for (const doc of allDocs) {
      knownDocIds.add(doc.id);
      if (!doc.deletedAt && doc.status === 'parsing') {
        docStore.put({
          ...doc,
          status: 'error',
          errorMessage: 'Import was interrupted — tap Retry to re-convert.',
          updatedAt: nowIso,
        });
      }
    }
    await txDone(docTx);

    // Reconcile orphaned PDF blobs whose document record no longer exists (keep soft-deleted docs restorable).
    const blobIds = await listPdfBlobIds();
    for (const blobId of blobIds) {
      if (!knownDocIds.has(blobId)) {
        await deletePdfBlob(blobId);
      }
    }

    return recovered;
  },

  async saveReadingProgress(
    documentId,
    lastSlideIndex,
    lastSourcePageIndex,
    nowIso = new Date().toISOString(),
  ) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const existing = await reqToPromise<StoredDocumentRecord | undefined>(store.get(documentId));
    if (existing) {
      store.put({
        ...existing,
        lastSlideIndex: Math.max(0, Math.trunc(lastSlideIndex)),
        lastSourcePageIndex: Math.max(0, Math.trunc(lastSourcePageIndex)),
        updatedAt: nowIso,
      });
    }
    await txDone(tx);
  },

  async listBookmarks(documentId) {
    const db = await openIdb();
    const tx = db.transaction('bookmarks', 'readonly');
    const store = tx.objectStore('bookmarks');
    const rows = documentId
      ? await reqToPromise<Bookmark[]>(store.index('by_document').getAll(documentId))
      : await reqToPromise<Bookmark[]>(store.getAll());
    return rows
      .filter((bm) => !bm.deletedAt)
      .sort((a, b) =>
        documentId
          ? a.slideIndex - b.slideIndex
          : b.createdAt.localeCompare(a.createdAt),
      );
  },

  async toggleBookmark(
    documentId,
    slide,
    slideIndex,
    nowIso = new Date().toISOString(),
  ) {
    const db = await openIdb();
    const id = deriveBookmarkId(documentId, slide.id);
    const tx = db.transaction('bookmarks', 'readwrite');
    const store = tx.objectStore('bookmarks');
    const existing = await reqToPromise<Bookmark | undefined>(store.get(id));

    if (existing && !existing.deletedAt) {
      store.put({ ...existing, deletedAt: nowIso });
      await txDone(tx);
      return false;
    }

    store.put({
      id,
      documentId,
      slideId: slide.id,
      slideIndex: Math.max(0, Math.trunc(slideIndex)),
      sourcePageIndex: slide.anchor.sourcePageIndex,
      createdAt: nowIso,
      deletedAt: null,
    } satisfies Bookmark);
    await txDone(tx);
    return true;
  },

  async listHighlights(documentId) {
    const db = await openIdb();
    const tx = db.transaction('highlights', 'readonly');
    const store = tx.objectStore('highlights');
    const rows = documentId
      ? await reqToPromise<Highlight[]>(store.index('by_document').getAll(documentId))
      : await reqToPromise<Highlight[]>(store.getAll());
    return rows
      .filter((hl) => !hl.deletedAt)
      .sort((a, b) =>
        documentId
          ? a.slideIndex - b.slideIndex
          : b.createdAt.localeCompare(a.createdAt),
      );
  },

  async toggleHighlight(
    documentId,
    slide,
    slideIndex,
    nowIso = new Date().toISOString(),
  ) {
    const db = await openIdb();
    const id = deriveHighlightId(documentId, slide.id);
    const tx = db.transaction('highlights', 'readwrite');
    const store = tx.objectStore('highlights');
    const existing = await reqToPromise<Highlight | undefined>(store.get(id));

    if (existing && !existing.deletedAt) {
      store.put({ ...existing, deletedAt: nowIso });
      await txDone(tx);
      return false;
    }

    store.put({
      id,
      documentId,
      slideId: slide.id,
      slideIndex: Math.max(0, Math.trunc(slideIndex)),
      sourcePageIndex: slide.anchor.sourcePageIndex,
      createdAt: nowIso,
      deletedAt: null,
    } satisfies Highlight);
    await txDone(tx);
    return true;
  },

  async listNotes(documentId) {
    const db = await openIdb();
    const tx = db.transaction('notes', 'readonly');
    const store = tx.objectStore('notes');
    const rows = documentId
      ? await reqToPromise<SlideNote[]>(store.index('by_document').getAll(documentId))
      : await reqToPromise<SlideNote[]>(store.getAll());
    return rows
      .filter((n) => !n.deletedAt)
      .sort((a, b) =>
        documentId
          ? a.slideIndex - b.slideIndex
          : b.updatedAt.localeCompare(a.updatedAt),
      );
  },

  async upsertNote(
    documentId,
    slide,
    slideIndex,
    body,
    nowIso = new Date().toISOString(),
  ) {
    const id = deriveNoteId(documentId, slide.id);
    const valid = SlideNoteSchema.parse({
      id,
      documentId,
      slideId: slide.id,
      slideIndex: Math.max(0, Math.trunc(slideIndex)),
      sourcePageIndex: slide.anchor.sourcePageIndex,
      body,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });
    const db = await openIdb();
    const tx = db.transaction('notes', 'readwrite');
    tx.objectStore('notes').put(valid);
    await txDone(tx);
    return valid;
  },

  async deleteNote(documentId, slideId, nowIso = new Date().toISOString()) {
    const db = await openIdb();
    const tx = db.transaction('notes', 'readwrite');
    const store = tx.objectStore('notes');
    const id = deriveNoteId(documentId, slideId);
    const existing = await reqToPromise<SlideNote | undefined>(store.get(id));
    if (existing) {
      store.put({ ...existing, deletedAt: nowIso, updatedAt: nowIso });
    }
    await txDone(tx);
  },

  async getStats() {
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readonly');
    const row = await reqToPromise<{ key: string; value: ReadingStats } | undefined>(
      tx.objectStore('prefs').get('stats'),
    );
    if (!row) {
      return createEmptyStats();
    }
    const parsed = ReadingStatsSchema.safeParse(row.value);
    return parsed.success
      ? normalizeStatsForDate(parsed.data)
      : createEmptyStats();
  },

  async recordSlideRead() {
    const current = await this.getStats();
    const next = recordSlideReadStats(current);
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key: 'stats', value: next });
    await txDone(tx);
    return next;
  },

  async resetStats() {
    const empty = createEmptyStats();
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key: 'stats', value: empty });
    await txDone(tx);
    return empty;
  },

  async getPrefs() {
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readonly');
    const row = await reqToPromise<{ key: string; value: ReaderPrefs } | undefined>(
      tx.objectStore('prefs').get('reader'),
    );
    if (!row) {
      return DEFAULT_READER_PREFS;
    }
    const parsed = ReaderPrefsSchema.safeParse(row.value);
    return parsed.success ? parsed.data : DEFAULT_READER_PREFS;
  },

  async savePrefs(prefs: ReaderPrefs) {
    const valid = ReaderPrefsSchema.parse(prefs);
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key: 'reader', value: valid });
    await txDone(tx);
  },

  async enqueueOutboxOp(op: OutboxOp) {
    const valid = OutboxOpSchema.parse(op);
    const db = await openIdb();
    const tx = db.transaction('outbox_ops', 'readwrite');
    tx.objectStore('outbox_ops').put(valid);
    await txDone(tx);
  },
};
