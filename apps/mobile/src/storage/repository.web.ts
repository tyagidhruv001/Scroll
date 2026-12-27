import {
  DEFAULT_READER_PREFS,
  DocumentMetaSchema,
  OutboxOpSchema,
  PDF_SECURITY_LIMITS,
  ReaderPrefsSchema,
  ReadingStatsSchema,
  SLIDE_EXTRACTION_VERSION,
  SLIDE_LAYOUT_VERSION,
  SlideNoteSchema,
  SlideSchema,
  estimateSlideByteSize,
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
  isDocumentImportLocked,
  tryWithRecoveryLock,
} from '../import/importLock.web';
import {
  deletePdfBlobDetailed,
  getBlobStoreDiagnostics,
  listPdfBlobIdsDetailed,
  type BlobStoreDiagnostics,
} from '../pdf/pdfBlobStore.web';
import {
  createEmptyStats,
  normalizeStatsForDate,
  recordSlideReadStats,
} from '../stats/statsLogic';
import {
  SLIDE_WRITE_CHUNK_SIZE,
  chunkItems,
  createGenerationId,
  deriveBookmarkId,
  deriveHighlightId,
  deriveNoteId,
  isActiveImportStatus,
  type FeedSlideItem,
  type ImportJob,
  type ScrollRepository,
} from './types';

const IDB_NAME = 'scroll-db';
const IDB_VERSION = 4;
const CLEANUP_BATCH_SIZE = 100;

interface StoredDocumentRecord extends DocumentMeta {
  activeGeneration?: number;
  lastLockFencingToken?: number;
}

interface StoredSlideRecord {
  id: string;
  documentId: string;
  slideIndex: number;
  generation?: number;
  generationId?: string;
  logicalSlideId?: string;
  slide: Slide;
}

interface PendingDeletionRecord {
  documentId: string;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface StorageDiagnostics {
  prefsCorrupt: boolean;
  statsCorrupt: boolean;
  pendingDeletions: number;
  cleanupErrors: string[];
  blobStore: BlobStoreDiagnostics;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let lastGeneration = 0;
let prefsCorruptFlag = false;
let statsCorruptFlag = false;
const recentCleanupErrors: string[] = [];

function recordCleanupError(msg: string): void {
  recentCleanupErrors.push(msg.slice(0, 240));
  if (recentCleanupErrors.length > 20) {
    recentCleanupErrors.shift();
  }
}

function nextGeneration(explicit?: number): number {
  if (explicit !== undefined) {
    lastGeneration = Math.max(lastGeneration, explicit);
    return explicit;
  }
  const gen = Math.max(Date.now(), lastGeneration + 1);
  lastGeneration = gen;
  return gen;
}

function isSlideInActiveGeneration(
  rec: StoredSlideRecord,
  doc: StoredDocumentRecord | undefined,
): boolean {
  if (!doc) return false;
  if (doc.activeGenerationId !== undefined) {
    return rec.generationId === doc.activeGenerationId;
  }
  if (doc.activeGeneration !== undefined) {
    return rec.generation === doc.activeGeneration;
  }
  return rec.generation === undefined && rec.generationId === undefined;
}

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
      if (!db.objectStoreNames.contains('pending_deletions')) {
        db.createObjectStore('pending_deletions', { keyPath: 'documentId' });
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

function validateSlidesWithSizeBudget(slides: readonly Slide[]): Slide[] {
  const validated: Slide[] = [];
  let totalBytes = 2;
  for (let i = 0; i < slides.length; i += 1) {
    const valid = SlideSchema.parse(slides[i]);
    const slideBytes = estimateSlideByteSize(valid);
    if (slideBytes > PDF_SECURITY_LIMITS.maxSlideBytes) {
      throw new Error(
        `Slide ${i + 1} exceeds ${Math.round(PDF_SECURITY_LIMITS.maxSlideBytes / 1024)} KB safety limit.`,
      );
    }
    totalBytes += slideBytes + (i > 0 ? 1 : 0);
    if (totalBytes > PDF_SECURITY_LIMITS.maxAggregateSlidesBytes) {
      throw new Error(
        `Converted slides exceed ${Math.round(PDF_SECURITY_LIMITS.maxAggregateSlidesBytes / (1024 * 1024))} MB limit.`,
      );
    }
    validated.push(valid);
  }
  return validated;
}

async function deleteSlideRecordsInBatches(
  db: IDBDatabase,
  documentId: string,
  shouldDelete: (rec: StoredSlideRecord) => boolean,
  batchSize = CLEANUP_BATCH_SIZE,
): Promise<number> {
  const readTx = db.transaction('slides', 'readonly');
  const records = await reqToPromise<StoredSlideRecord[]>(
    readTx.objectStore('slides').index('by_document').getAll(documentId),
  );
  const toDelete = records.filter(shouldDelete).map((r) => r.id);
  const batches = chunkItems(toDelete, batchSize);
  for (const batch of batches) {
    const tx = db.transaction('slides', 'readwrite');
    const store = tx.objectStore('slides');
    for (const id of batch) {
      store.delete(id);
    }
    await txDone(tx);
    if (batches.length > 1) {
      await yieldEventLoop();
    }
  }
  return toDelete.length;
}

async function processPendingDeletions(db: IDBDatabase): Promise<number> {
  if (!db.objectStoreNames.contains('pending_deletions')) {
    return 0;
  }
  const readTx = db.transaction('pending_deletions', 'readonly');
  const pending = await reqToPromise<PendingDeletionRecord[]>(
    readTx.objectStore('pending_deletions').getAll(),
  );
  let resolved = 0;
  for (const entry of pending) {
    const del = await deletePdfBlobDetailed(entry.documentId);
    if (del.ok) {
      const tx = db.transaction('pending_deletions', 'readwrite');
      tx.objectStore('pending_deletions').delete(entry.documentId);
      await txDone(tx);
      resolved += 1;
    } else {
      recordCleanupError(`blob delete failed (${entry.documentId}): ${del.reason}`);
      const tx = db.transaction('pending_deletions', 'readwrite');
      tx.objectStore('pending_deletions').put({
        ...entry,
        attempts: entry.attempts + 1,
        lastError: del.message.slice(0, 240),
      } satisfies PendingDeletionRecord);
      await txDone(tx);
    }
  }
  return resolved;
}

function filterActiveSlides(
  records: readonly StoredSlideRecord[],
  doc: StoredDocumentRecord | undefined,
): Slide[] {
  const visible = doc
    ? records.filter((r) => isSlideInActiveGeneration(r, doc))
    : records.filter((r) => r.generation === undefined && r.generationId === undefined);
  return visible
    .sort((a, b) => a.slideIndex - b.slideIndex)
    .map((record) => record.slide);
}

function stripInternalDocFields(doc: StoredDocumentRecord): DocumentMeta {
  const { activeGeneration: _gen, lastLockFencingToken: _tok, ...meta } = doc;
  return meta;
}

export async function updateImportJobIfActive(job: ImportJob): Promise<boolean> {
  const db = await openIdb();
  const tx = db.transaction('import_jobs', 'readwrite');
  const store = tx.objectStore('import_jobs');
  const existing = await reqToPromise<ImportJob | undefined>(store.get(job.id));
  if (existing && !isActiveImportStatus(existing.status)) {
    return false;
  }
  if (
    existing?.generationId &&
    job.generationId &&
    existing.generationId !== job.generationId
  ) {
    return false;
  }
  store.put(job);
  await txDone(tx);
  return true;
}

export async function stageAndPublishSlides(params: {
  documentId: string;
  slides: readonly Slide[];
  generationId?: string;
  pageCount: number;
  truncated?: boolean;
  truncationReason?: string;
  originalPdfAvailable?: boolean;
  expectedPreviousGenerationId?: string;
  lockFencingToken?: number;
  verifyLockOwnership?: () => Promise<boolean>;
  job?: ImportJob;
  chunkSize?: number;
  nowIso?: string;
}): Promise<{ generationId: string; document: DocumentMeta }> {
  const {
    documentId,
    slides,
    generationId = createGenerationId(),
    pageCount,
    truncated,
    truncationReason,
    originalPdfAvailable,
    expectedPreviousGenerationId,
    lockFencingToken,
    verifyLockOwnership,
    job,
    chunkSize = SLIDE_WRITE_CHUNK_SIZE,
    nowIso = new Date().toISOString(),
  } = params;

  const validated = validateSlidesWithSizeBudget(slides);
  const db = await openIdb();
  const chunks = chunkItems(validated, chunkSize);

  try {
    let offset = 0;
    for (const batch of chunks) {
      const tx = db.transaction('slides', 'readwrite');
      const slideStore = tx.objectStore('slides');
      for (let i = 0; i < batch.length; i += 1) {
        const slide = batch[i]!;
        const slideIndex = offset + i;
        const record: StoredSlideRecord = {
          id: `${documentId}:gid_${generationId}:${slideIndex}`,
          logicalSlideId: slide.id,
          documentId,
          slideIndex,
          generationId,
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

    if (verifyLockOwnership && !(await verifyLockOwnership())) {
      throw new Error('Import lock lease expired or was superseded by another tab before publication.');
    }

    const pubTx = db.transaction(['documents', 'import_jobs', 'slides'], 'readwrite');
    const docStore = pubTx.objectStore('documents');
    const jobStore = pubTx.objectStore('import_jobs');
    const slideStore = pubTx.objectStore('slides');

    const doc = await reqToPromise<StoredDocumentRecord | undefined>(
      docStore.get(documentId),
    );
    if (!doc || doc.deletedAt) {
      throw new Error('Document was deleted before publication completed.');
    }
    if (
      expectedPreviousGenerationId !== undefined &&
      doc.activeGenerationId !== undefined &&
      doc.activeGenerationId !== expectedPreviousGenerationId
    ) {
      throw new Error('A newer slide generation was already published for this document.');
    }
    if (
      lockFencingToken !== undefined &&
      doc.lastLockFencingToken !== undefined &&
      lockFencingToken < doc.lastLockFencingToken
    ) {
      throw new Error('A newer import lock holder already published for this document.');
    }

    const docSlides = await reqToPromise<StoredSlideRecord[]>(
      slideStore.index('by_document').getAll(documentId),
    );
    const stagedCount = docSlides.filter((r) => r.generationId === generationId).length;
    if (stagedCount !== validated.length) {
      throw new Error(
        `Incomplete slide staging detected (${stagedCount} / ${validated.length}).`,
      );
    }

    const readyDoc: StoredDocumentRecord = {
      ...doc,
      activeGeneration: undefined,
      activeGenerationId: generationId,
      lastLockFencingToken:
        lockFencingToken !== undefined
          ? Math.max(doc.lastLockFencingToken ?? 0, lockFencingToken)
          : doc.lastLockFencingToken,
      contentRevision: (doc.contentRevision ?? 0) + 1,
      extractionVersion: SLIDE_EXTRACTION_VERSION,
      layoutVersion: SLIDE_LAYOUT_VERSION,
      status: 'ready',
      pageCount: Math.max(0, Math.trunc(pageCount)),
      slideCount: validated.length,
      truncated,
      truncationReason,
      originalPdfAvailable: originalPdfAvailable ?? doc.originalPdfAvailable,
      errorMessage: undefined,
      updatedAt: nowIso,
    };
    docStore.put(readyDoc);

    if (job) {
      jobStore.put({
        ...job,
        status: 'completed',
        generationId,
        processedPages: Math.max(0, Math.trunc(pageCount)),
        currentPage: Math.max(0, Math.trunc(pageCount)),
        totalPages: Math.max(0, Math.trunc(pageCount)),
        progress: 100,
        error: undefined,
        errorMessage: undefined,
        updatedAt: nowIso,
      } satisfies ImportJob);
    }

    await txDone(pubTx);

    await deleteSlideRecordsInBatches(
      db,
      documentId,
      (rec) => rec.generationId !== generationId,
    ).catch((err: unknown) => {
      recordCleanupError(
        `obsolete generation cleanup (${documentId}): ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return { generationId, document: stripInternalDocFields(readyDoc) };
  } catch (err) {
    await deleteSlideRecordsInBatches(
      db,
      documentId,
      (rec) => rec.generationId === generationId,
    ).catch((cleanupErr: unknown) => {
      recordCleanupError(
        `rollback cleanup (${documentId}): ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`,
      );
    });
    throw err;
  }
}

export async function removeCachedOriginalPdf(documentId: string): Promise<{
  ok: boolean;
  message?: string;
}> {
  const res = await deletePdfBlobDetailed(documentId);
  if (!res.ok) {
    return { ok: false, message: res.message };
  }
  const db = await openIdb();
  const tx = db.transaction('documents', 'readwrite');
  const store = tx.objectStore('documents');
  const existing = await reqToPromise<StoredDocumentRecord | undefined>(store.get(documentId));
  if (existing) {
    store.put({
      ...existing,
      originalPdfAvailable: false,
      updatedAt: new Date().toISOString(),
    });
  }
  await txDone(tx);
  return { ok: true };
}

export async function patchPrefs(patch: Partial<ReaderPrefs>): Promise<ReaderPrefs> {
  const db = await openIdb();
  const tx = db.transaction('prefs', 'readwrite');
  const store = tx.objectStore('prefs');
  const row = await reqToPromise<{ key: string; value: ReaderPrefs } | undefined>(
    store.get('reader'),
  );
  const baseParsed = row ? ReaderPrefsSchema.safeParse(row.value) : null;
  const base = baseParsed?.success ? baseParsed.data : DEFAULT_READER_PREFS;
  const next = ReaderPrefsSchema.parse({ ...base, ...patch });
  store.put({ key: 'reader', value: next });
  await txDone(tx);
  return next;
}

export async function getStorageDiagnostics(): Promise<StorageDiagnostics> {
  const blobStore = await getBlobStoreDiagnostics();
  let pendingDeletions = 0;
  try {
    const db = await openIdb();
    if (db.objectStoreNames.contains('pending_deletions')) {
      const tx = db.transaction('pending_deletions', 'readonly');
      const keys = await reqToPromise<IDBValidKey[]>(
        tx.objectStore('pending_deletions').getAllKeys(),
      );
      pendingDeletions = keys.length;
    }
  } catch (err: unknown) {
    recordCleanupError(err instanceof Error ? err.message : String(err));
  }
  return {
    prefsCorrupt: prefsCorruptFlag,
    statsCorrupt: statsCorruptFlag,
    pendingDeletions,
    cleanupErrors: [...recentCleanupErrors],
    blobStore,
  };
}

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
    const next: StoredDocumentRecord = {
      ...valid,
      activeGeneration: existing?.activeGeneration,
      lastLockFencingToken: existing?.lastLockFencingToken,
      activeGenerationId: valid.activeGenerationId ?? existing?.activeGenerationId,
      contentRevision: valid.contentRevision ?? existing?.contentRevision,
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
    const storeNames = [
      'slides',
      'bookmarks',
      'highlights',
      'notes',
      'import_jobs',
      'documents',
      ...(db.objectStoreNames.contains('pending_deletions') ? ['pending_deletions'] : []),
    ];
    const tx = db.transaction(storeNames, 'readwrite');
    for (const storeName of ['slides', 'bookmarks', 'highlights', 'notes', 'import_jobs']) {
      const store = tx.objectStore(storeName);
      const keys = await reqToPromise<IDBValidKey[]>(
        store.index('by_document').getAllKeys(id),
      );
      for (const key of keys) {
        store.delete(key);
      }
    }
    tx.objectStore('documents').delete(id);
    if (db.objectStoreNames.contains('pending_deletions')) {
      tx.objectStore('pending_deletions').put({
        documentId: id,
        createdAt: new Date().toISOString(),
        attempts: 0,
      } satisfies PendingDeletionRecord);
    }
    await txDone(tx);

    const del = await deletePdfBlobDetailed(id);
    if (del.ok && db.objectStoreNames.contains('pending_deletions')) {
      const ackTx = db.transaction('pending_deletions', 'readwrite');
      ackTx.objectStore('pending_deletions').delete(id);
      await txDone(ackTx);
    } else if (!del.ok) {
      recordCleanupError(`permanent delete blob (${id}): ${del.reason}`);
    }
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
    return filterActiveSlides(records, doc);
  },

  async listAllFeedSlides() {
    const db = await openIdb();
    const tx = db.transaction(['documents', 'slides'], 'readonly');
    const allDocs = await reqToPromise<StoredDocumentRecord[]>(
      tx.objectStore('documents').getAll(),
    );
    const allSlideRecords = await reqToPromise<StoredSlideRecord[]>(
      tx.objectStore('slides').getAll(),
    );
    const slidesByDoc = new Map<string, StoredSlideRecord[]>();
    for (const rec of allSlideRecords) {
      let bucket = slidesByDoc.get(rec.documentId);
      if (!bucket) {
        bucket = [];
        slidesByDoc.set(rec.documentId, bucket);
      }
      bucket.push(rec);
    }
    const docs = allDocs
      .filter((d) => !d.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const items: FeedSlideItem[] = [];
    for (const doc of docs) {
      const slides = filterActiveSlides(slidesByDoc.get(doc.id) ?? [], doc);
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
    const validated = validateSlidesWithSizeBudget(slides);
    const db = await openIdb();
    const chunkSize = options?.chunkSize ?? SLIDE_WRITE_CHUNK_SIZE;
    const generation = nextGeneration(options?.generation);
    const chunks = chunkItems(validated, chunkSize);

    try {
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

      const pubTx = db.transaction('documents', 'readwrite');
      const docStore = pubTx.objectStore('documents');
      const doc = await reqToPromise<StoredDocumentRecord | undefined>(
        docStore.get(documentId),
      );
      if (doc) {
        docStore.put({
          ...doc,
          activeGeneration: generation,
          activeGenerationId: undefined,
          contentRevision: (doc.contentRevision ?? 0) + 1,
          slideCount: validated.length,
          updatedAt: new Date().toISOString(),
        });
      }
      await txDone(pubTx);

      await deleteSlideRecordsInBatches(
        db,
        documentId,
        (rec) => rec.generation !== generation,
      ).catch((err: unknown) => {
        recordCleanupError(
          `superseded cleanup (${documentId}): ${err instanceof Error ? err.message : String(err)}`,
        );
      });

      return generation;
    } catch (err) {
      await deleteSlideRecordsInBatches(
        db,
        documentId,
        (rec) => rec.generation === generation,
      ).catch((cleanupErr: unknown) => {
        recordCleanupError(
          `rollback (${documentId}): ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`,
        );
      });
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
    const locked = await tryWithRecoveryLock(async () => {
      const db = await openIdb();
      await processPendingDeletions(db).catch((err: unknown) => {
        recordCleanupError(
          `pending deletions: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

      const jobs = await this.listImportJobs();
      const recovered: ImportJob[] = [];

      for (const job of jobs) {
        if (!isActiveImportStatus(job.status)) {
          continue;
        }
        if (await isDocumentImportLocked(job.documentId)) {
          continue;
        }

        const tx = db.transaction(['documents', 'import_jobs', 'slides'], 'readwrite');
        const docStore = tx.objectStore('documents');
        const jobStore = tx.objectStore('import_jobs');
        const slideStore = tx.objectStore('slides');

        const doc = await reqToPromise<StoredDocumentRecord | undefined>(
          docStore.get(job.documentId),
        );
        const docSlides = await reqToPromise<StoredSlideRecord[]>(
          slideStore.index('by_document').getAll(job.documentId),
        );
        const activeSlideCount = doc
          ? docSlides.filter((r) => isSlideInActiveGeneration(r, doc)).length
          : 0;
        const jobMatchesActive =
          doc !== undefined &&
          (job.generationId !== undefined
            ? doc.activeGenerationId === job.generationId
            : job.generation === undefined || doc.activeGeneration === job.generation);

        if (doc && doc.status === 'ready' && activeSlideCount > 0 && jobMatchesActive) {
          const reconciled: ImportJob = {
            ...job,
            status: 'completed',
            progress: 100,
            updatedAt: nowIso,
          };
          jobStore.put(reconciled);
          await txDone(tx);
          recovered.push(reconciled);
          continue;
        }

        const failedJob: ImportJob = {
          ...job,
          status: 'failed',
          errorMessage: 'Import was interrupted before completion.',
          error: {
            code: 'INTERRUPTED',
            message: 'Import was interrupted before completion.',
          },
          updatedAt: nowIso,
        };
        jobStore.put(failedJob);

        if (doc && doc.status === 'parsing') {
          docStore.put({
            ...doc,
            status: 'error',
            errorMessage: 'Import was interrupted — tap Retry to re-convert.',
            updatedAt: nowIso,
          });
        }
        await txDone(tx);
        recovered.push(failedJob);

        if (job.generationId !== undefined || job.generation !== undefined) {
          await deleteSlideRecordsInBatches(
            db,
            job.documentId,
            (rec) =>
              !isSlideInActiveGeneration(rec, doc) &&
              ((job.generationId !== undefined && rec.generationId === job.generationId) ||
                (job.generation !== undefined && rec.generation === job.generation)),
          ).catch((err: unknown) => {
            recordCleanupError(
              `interrupted slide cleanup (${job.documentId}): ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        }
      }

      const docReadTx = db.transaction('documents', 'readonly');
      const allDocs = await reqToPromise<StoredDocumentRecord[]>(
        docReadTx.objectStore('documents').getAll(),
      );
      const knownDocIds = new Set<string>();
      for (const doc of allDocs) {
        knownDocIds.add(doc.id);
        if (!doc.deletedAt && doc.status === 'parsing') {
          if (await isDocumentImportLocked(doc.id)) {
            continue;
          }
          const fixTx = db.transaction('documents', 'readwrite');
          const fixStore = fixTx.objectStore('documents');
          const fresh = await reqToPromise<StoredDocumentRecord | undefined>(
            fixStore.get(doc.id),
          );
          if (fresh && !fresh.deletedAt && fresh.status === 'parsing') {
            fixStore.put({
              ...fresh,
              status: 'error',
              errorMessage: 'Import was interrupted — tap Retry to re-convert.',
              updatedAt: nowIso,
            });
          }
          await txDone(fixTx);
        }
      }

      for (const doc of allDocs) {
        if (
          doc.status !== 'ready' ||
          (doc.activeGenerationId === undefined && doc.activeGeneration === undefined)
        ) {
          continue;
        }
        if (await isDocumentImportLocked(doc.id)) {
          continue;
        }
        await deleteSlideRecordsInBatches(
          db,
          doc.id,
          (rec) => !isSlideInActiveGeneration(rec, doc),
        ).catch((err: unknown) => {
          recordCleanupError(
            `obsolete sweep (${doc.id}): ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }

      const blobList = await listPdfBlobIdsDetailed();
      if (blobList.ok) {
        const blobIdSet = new Set(blobList.ids);
        for (const blobId of blobList.ids) {
          if (!knownDocIds.has(blobId) && !(await isDocumentImportLocked(blobId))) {
            const del = await deletePdfBlobDetailed(blobId);
            if (!del.ok) {
              recordCleanupError(`orphan blob delete (${blobId}): ${del.reason}`);
            }
          }
        }
        // Reconcile originalPdfAvailable flag against real blob store contents while keeping
        // converted ready documents readable even when the original PDF blob is missing.
        for (const doc of allDocs) {
          if (doc.deletedAt || doc.status !== 'ready') continue;
          if (await isDocumentImportLocked(doc.id)) continue;
          const hasBlob = blobIdSet.has(doc.id);
          if (doc.originalPdfAvailable !== hasBlob) {
            const recTx = db.transaction('documents', 'readwrite');
            const recStore = recTx.objectStore('documents');
            const fresh = await reqToPromise<StoredDocumentRecord | undefined>(recStore.get(doc.id));
            if (fresh && !fresh.deletedAt && fresh.status === 'ready') {
              recStore.put({ ...fresh, originalPdfAvailable: hasBlob });
            }
            await txDone(recTx);
          }
        }
      } else {
        recordCleanupError(`orphan blob list failed: ${blobList.reason}`);
      }

      return recovered;
    });

    return locked.acquired ? locked.value : [];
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
        documentId ? a.slideIndex - b.slideIndex : b.createdAt.localeCompare(a.createdAt),
      );
  },

  async toggleBookmark(documentId, slide, slideIndex, nowIso = new Date().toISOString()) {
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
        documentId ? a.slideIndex - b.slideIndex : b.createdAt.localeCompare(a.createdAt),
      );
  },

  async toggleHighlight(documentId, slide, slideIndex, nowIso = new Date().toISOString()) {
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
        documentId ? a.slideIndex - b.slideIndex : b.updatedAt.localeCompare(a.updatedAt),
      );
  },

  async upsertNote(documentId, slide, slideIndex, body, nowIso = new Date().toISOString()) {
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
    if (!parsed.success) {
      statsCorruptFlag = true;
      return createEmptyStats();
    }
    statsCorruptFlag = false;
    return normalizeStatsForDate(parsed.data);
  },

  async recordSlideRead() {
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    const store = tx.objectStore('prefs');
    const row = await reqToPromise<{ key: string; value: ReadingStats } | undefined>(
      store.get('stats'),
    );
    let current: ReadingStats;
    if (!row) {
      current = createEmptyStats();
    } else {
      const parsed = ReadingStatsSchema.safeParse(row.value);
      if (!parsed.success) {
        statsCorruptFlag = true;
        current = createEmptyStats();
      } else {
        statsCorruptFlag = false;
        current = normalizeStatsForDate(parsed.data);
      }
    }
    const next = recordSlideReadStats(current);
    store.put({ key: 'stats', value: next });
    await txDone(tx);
    return next;
  },

  async resetStats() {
    const empty = createEmptyStats();
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key: 'stats', value: empty });
    await txDone(tx);
    statsCorruptFlag = false;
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
    if (!parsed.success) {
      prefsCorruptFlag = true;
      return DEFAULT_READER_PREFS;
    }
    prefsCorruptFlag = false;
    return parsed.data;
  },

  async savePrefs(prefs: ReaderPrefs) {
    const valid = ReaderPrefsSchema.parse(prefs);
    const db = await openIdb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key: 'reader', value: valid });
    await txDone(tx);
    prefsCorruptFlag = false;
  },

  async enqueueOutboxOp(op: OutboxOp) {
    const valid = OutboxOpSchema.parse(op);
    const db = await openIdb();
    const tx = db.transaction('outbox_ops', 'readwrite');
    tx.objectStore('outbox_ops').put(valid);
    await txDone(tx);
  },
};
