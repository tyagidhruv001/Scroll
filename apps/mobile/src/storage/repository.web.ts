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
import { deletePdfBlob } from '../pdf/pdfBlobStore';
import {
  deriveBookmarkId,
  deriveHighlightId,
  deriveNoteId,
  type FeedSlideItem,
  type ScrollRepository,
} from './types';

const IDB_NAME = 'scroll-db';
const IDB_VERSION = 2;

interface StoredSlideRecord {
  id: string;
  documentId: string;
  slideIndex: number;
  slide: Slide;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openIdb(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
  return dbPromise;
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

/**
 * Web-only IndexedDB storage adapter (zero `expo-sqlite` WASM imported on web).
 */
export const scrollRepository: ScrollRepository = {
  async init() {
    await openIdb();
  },

  async listDocuments() {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readonly');
    const all = await reqToPromise<DocumentMeta[]>(tx.objectStore('documents').getAll());
    return all
      .filter((doc) => !doc.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async getDocument(id) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readonly');
    const found = await reqToPromise<DocumentMeta | undefined>(
      tx.objectStore('documents').get(id),
    );
    if (!found || found.deletedAt) {
      return null;
    }
    return found;
  },

  async upsertDocument(doc) {
    const valid = DocumentMetaSchema.parse(doc);
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    tx.objectStore('documents').put(valid);
    await txDone(tx);
  },

  async softDeleteDocument(id, nowIso = new Date().toISOString()) {
    const db = await openIdb();
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const existing = await reqToPromise<DocumentMeta | undefined>(store.get(id));
    if (existing) {
      store.put({ ...existing, deletedAt: nowIso, updatedAt: nowIso });
    }
    await txDone(tx);
    void deletePdfBlob(id);
  },

  async getSlides(documentId) {
    const db = await openIdb();
    const tx = db.transaction('slides', 'readonly');
    const index = tx.objectStore('slides').index('by_document');
    const records = await reqToPromise<StoredSlideRecord[]>(index.getAll(documentId));
    return records
      .sort((a, b) => a.slideIndex - b.slideIndex)
      .map((record) => record.slide);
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

  async replaceSlides(documentId, slides) {
    const validated = slides.map((s) => SlideSchema.parse(s));
    const db = await openIdb();
    const tx = db.transaction(['slides', 'documents'], 'readwrite');
    const slideStore = tx.objectStore('slides');
    const existingKeys = await reqToPromise<IDBValidKey[]>(
      slideStore.index('by_document').getAllKeys(documentId),
    );
    for (const key of existingKeys) {
      slideStore.delete(key);
    }
    validated.forEach((slide, slideIndex) => {
      const record: StoredSlideRecord = {
        id: slide.id,
        documentId,
        slideIndex,
        slide,
      };
      slideStore.put(record);
    });
    const docStore = tx.objectStore('documents');
    const doc = await reqToPromise<DocumentMeta | undefined>(docStore.get(documentId));
    if (doc) {
      docStore.put({
        ...doc,
        slideCount: validated.length,
        updatedAt: new Date().toISOString(),
      });
    }
    await txDone(tx);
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
    const existing = await reqToPromise<DocumentMeta | undefined>(store.get(documentId));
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
