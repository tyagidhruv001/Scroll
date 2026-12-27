import * as SQLite from 'expo-sqlite';
import {
  ContentBlockSchema,
  DEFAULT_READER_PREFS,
  DocumentMetaSchema,
  OutboxOpSchema,
  ReaderPrefsSchema,
  ReadingStatsSchema,
  SlideNoteSchema,
  SlideSchema,
  type Bookmark,
  type ContentBlock,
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
import {
  SLIDE_WRITE_CHUNK_SIZE,
  chunkItems,
  deriveBookmarkId,
  deriveHighlightId,
  deriveNoteId,
  isActiveImportStatus,
  type FeedSlideItem,
  type ImportJob,
  type ImportJobStatus,
  type ScrollRepository,
} from './types';

const DB_NAME = 'scroll.db';
const SCHEMA_VERSION = 5;

interface DocumentRow {
  id: string;
  title: string;
  file_name: string;
  sha256: string;
  byte_size: number;
  page_count: number;
  slide_count: number;
  status: string;
  last_slide_index: number;
  last_source_page_index: number;
  source_uri: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface SlideRow {
  id: string;
  document_id: string;
  slide_index: number;
  kind: string;
  variant: string | null;
  label: string | null;
  chapter_label: string | null;
  heading: string | null;
  summary: string | null;
  body: string | null;
  blocks_json: string | null;
  extraction_version: number | null;
  layout_version: number | null;
  takeaway: string | null;
  image_uri: string | null;
  source_page_index: number;
  block_offset: number;
}

interface FeedSlideRow extends SlideRow {
  doc_title: string;
  doc_page_count: number;
  doc_slide_count: number;
}

interface BookmarkRow {
  id: string;
  document_id: string;
  slide_id: string;
  slide_index: number;
  source_page_index: number;
  created_at: string;
  deleted_at: string | null;
}

interface NoteRow {
  id: string;
  document_id: string;
  slide_id: string;
  slide_index: number;
  source_page_index: number;
  body: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface ImportJobRow {
  id: string;
  document_id: string;
  status: string;
  processed_pages: number;
  total_pages: number;
  generation: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function rowToImportJob(row: ImportJobRow): ImportJob {
  return {
    id: row.id,
    documentId: row.document_id,
    status: row.status as ImportJobStatus,
    processedPages: row.processed_pages,
    totalPages: row.total_pages,
    generation: row.generation ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDoc(row: DocumentRow): DocumentMeta {
  return DocumentMetaSchema.parse({
    id: row.id,
    title: row.title,
    fileName: row.file_name,
    sha256: row.sha256,
    byteSize: row.byte_size,
    pageCount: row.page_count,
    slideCount: row.slide_count,
    status: row.status,
    lastSlideIndex: row.last_slide_index,
    lastSourcePageIndex: row.last_source_page_index,
    sourceUri: row.source_uri ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  });
}

function parseStoredBlocks(json: string | null): ContentBlock[] | undefined {
  if (!json) {
    return undefined;
  }
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw)) {
      return undefined;
    }
    const parsed = raw
      .map((item) => ContentBlockSchema.safeParse(item))
      .filter((r) => r.success)
      .map((r) => r.data);
    return parsed.length > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function rowToSlide(row: SlideRow): Slide {
  return SlideSchema.parse({
    id: row.id,
    kind: row.kind,
    variant: row.variant ?? undefined,
    label: row.label ?? undefined,
    chapterLabel: row.chapter_label ?? undefined,
    heading: row.heading ?? undefined,
    summary: row.summary ?? undefined,
    body: row.body ?? undefined,
    blocks: parseStoredBlocks(row.blocks_json),
    extractionVersion: row.extraction_version ?? undefined,
    layoutVersion: row.layout_version ?? undefined,
    takeaway: row.takeaway ?? undefined,
    imageUri: row.image_uri ?? undefined,
    anchor: {
      documentId: row.document_id,
      sourcePageIndex: row.source_page_index,
      blockOffset: row.block_offset,
    },
  });
}

function rowToBookmark(row: BookmarkRow): Bookmark {
  return {
    id: row.id,
    documentId: row.document_id,
    slideId: row.slide_id,
    slideIndex: row.slide_index,
    sourcePageIndex: row.source_page_index,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

function rowToNote(row: NoteRow): SlideNote {
  return SlideNoteSchema.parse({
    id: row.id,
    documentId: row.document_id,
    slideId: row.slide_id,
    slideIndex: row.slide_index,
    sourcePageIndex: row.source_page_index,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  });
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let initPromise: Promise<void> | null = null;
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

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    const pending = SQLite.openDatabaseAsync(DB_NAME).catch((err: unknown) => {
      if (dbPromise === pending) {
        dbPromise = null;
      }
      throw err;
    });
    dbPromise = pending;
  }
  return dbPromise;
}

async function ensureSchema(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      slide_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      last_slide_index INTEGER NOT NULL DEFAULT 0,
      last_source_page_index INTEGER NOT NULL DEFAULT 0,
      source_uri TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_documents_active_updated
      ON documents (deleted_at, updated_at DESC);

    CREATE TABLE IF NOT EXISTS slides (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      slide_index INTEGER NOT NULL,
      kind TEXT NOT NULL,
      variant TEXT,
      label TEXT,
      chapter_label TEXT,
      heading TEXT,
      summary TEXT,
      body TEXT,
      blocks_json TEXT,
      extraction_version INTEGER,
      layout_version INTEGER,
      takeaway TEXT,
      image_uri TEXT,
      source_page_index INTEGER NOT NULL,
      block_offset INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_slides_doc_order
      ON slides (document_id, slide_index);
    CREATE INDEX IF NOT EXISTS idx_slides_doc_page
      ON slides (document_id, source_page_index);

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      slide_id TEXT NOT NULL,
      slide_index INTEGER NOT NULL,
      source_page_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_bookmarks_doc_active
      ON bookmarks (document_id, deleted_at);

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      slide_id TEXT NOT NULL,
      slide_index INTEGER NOT NULL,
      source_page_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_highlights_doc_active
      ON highlights (document_id, deleted_at);

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      slide_id TEXT NOT NULL,
      slide_index INTEGER NOT NULL,
      source_page_index INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_notes_doc_active
      ON notes (document_id, deleted_at);

    CREATE TABLE IF NOT EXISTS prefs (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS slides_staged (
      document_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      slide_index INTEGER NOT NULL,
      id TEXT NOT NULL,
      kind TEXT NOT NULL,
      variant TEXT,
      label TEXT,
      chapter_label TEXT,
      heading TEXT,
      summary TEXT,
      body TEXT,
      blocks_json TEXT,
      extraction_version INTEGER,
      layout_version INTEGER,
      takeaway TEXT,
      image_uri TEXT,
      source_page_index INTEGER NOT NULL,
      block_offset INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (document_id, generation, slide_index)
    );

    CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      status TEXT NOT NULL,
      processed_pages INTEGER NOT NULL DEFAULT 0,
      total_pages INTEGER NOT NULL DEFAULT 0,
      generation INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_import_jobs_doc
      ON import_jobs (document_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS outbox_ops (
      op_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      op_type TEXT NOT NULL,
      client_updated_at TEXT NOT NULL,
      tombstone INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      synced_at TEXT
    );
  `);

  // Safe incremental column additions if upgrading an existing local DB
  const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(slides)');
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('variant')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN variant TEXT');
  }
  if (!colNames.has('label')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN label TEXT');
  }
  if (!colNames.has('chapter_label')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN chapter_label TEXT');
  }
  if (!colNames.has('summary')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN summary TEXT');
  }
  if (!colNames.has('takeaway')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN takeaway TEXT');
  }
  if (!colNames.has('blocks_json')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN blocks_json TEXT');
  }
  if (!colNames.has('extraction_version')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN extraction_version INTEGER');
  }
  if (!colNames.has('layout_version')) {
    await db.execAsync('ALTER TABLE slides ADD COLUMN layout_version INTEGER');
  }

  const stagedCols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(slides_staged)');
  const stagedNames = new Set(stagedCols.map((c) => c.name));
  if (!stagedNames.has('blocks_json')) {
    await db.execAsync('ALTER TABLE slides_staged ADD COLUMN blocks_json TEXT');
  }
  if (!stagedNames.has('extraction_version')) {
    await db.execAsync('ALTER TABLE slides_staged ADD COLUMN extraction_version INTEGER');
  }
  if (!stagedNames.has('layout_version')) {
    await db.execAsync('ALTER TABLE slides_staged ADD COLUMN layout_version INTEGER');
  }

  await db.runAsync(
    'INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)',
    SCHEMA_VERSION,
    new Date().toISOString(),
  );
}

export const scrollRepository: ScrollRepository = {
  async init() {
    if (!initPromise) {
      const pending = ensureSchema().catch((err: unknown) => {
        if (initPromise === pending) {
          initPromise = null;
        }
        throw err;
      });
      initPromise = pending;
    }
    return initPromise;
  },

  async listDocuments() {
    await this.init();
    const db = await getDb();
    const rows = await db.getAllAsync<DocumentRow>(
      `SELECT * FROM documents WHERE deleted_at IS NULL ORDER BY updated_at DESC`,
    );
    return rows.map(rowToDoc);
  },

  async getDocument(id) {
    await this.init();
    const db = await getDb();
    const row = await db.getFirstAsync<DocumentRow>(
      `SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL`,
      id,
    );
    return row ? rowToDoc(row) : null;
  },

  async upsertDocument(doc) {
    const valid = DocumentMetaSchema.parse(doc);
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO documents (
        id, title, file_name, sha256, byte_size, page_count, slide_count,
        status, last_slide_index, last_source_page_index, source_uri,
        error_message, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        file_name = excluded.file_name,
        byte_size = excluded.byte_size,
        page_count = excluded.page_count,
        slide_count = excluded.slide_count,
        status = excluded.status,
        last_slide_index = excluded.last_slide_index,
        last_source_page_index = excluded.last_source_page_index,
        source_uri = excluded.source_uri,
        error_message = excluded.error_message,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at`,
      valid.id,
      valid.title,
      valid.fileName,
      valid.sha256,
      valid.byteSize,
      valid.pageCount,
      valid.slideCount,
      valid.status,
      valid.lastSlideIndex,
      valid.lastSourcePageIndex,
      valid.sourceUri ?? null,
      valid.errorMessage ?? null,
      valid.createdAt,
      valid.updatedAt,
      valid.deletedAt ?? null,
    );
  },

  async softDeleteDocument(id, nowIso = new Date().toISOString()) {
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ?`,
      nowIso,
      nowIso,
      id,
    );
  },

  async restoreDocument(id, nowIso = new Date().toISOString()) {
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?`,
      nowIso,
      id,
    );
  },

  async permanentlyDeleteDocument(id) {
    await this.init();
    const db = await getDb();
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.runAsync(`DELETE FROM slides WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM slides_staged WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM bookmarks WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM highlights WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM notes WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM import_jobs WHERE document_id = ?`, id);
      await txn.runAsync(`DELETE FROM documents WHERE id = ?`, id);
    });
  },

  async getSlides(documentId) {
    await this.init();
    const db = await getDb();
    const rows = await db.getAllAsync<SlideRow>(
      `SELECT * FROM slides WHERE document_id = ? ORDER BY slide_index ASC`,
      documentId,
    );
    return rows.map(rowToSlide);
  },

  async listAllFeedSlides() {
    await this.init();
    const db = await getDb();
    const rows = await db.getAllAsync<FeedSlideRow>(
      `SELECT s.*, d.title AS doc_title, d.page_count AS doc_page_count, d.slide_count AS doc_slide_count
       FROM slides s
       INNER JOIN documents d ON d.id = s.document_id
       WHERE d.deleted_at IS NULL
       ORDER BY d.updated_at DESC, s.slide_index ASC`,
    );
    return rows.map((row) => ({
      slide: rowToSlide(row),
      docTitle: row.doc_title,
      docPageCount: row.doc_page_count,
      slideIndexInDoc: row.slide_index,
      docSlideCount: row.doc_slide_count,
    })) satisfies FeedSlideItem[];
  },

  async replaceSlides(documentId, slides, options) {
    const validated = slides.map((s) => SlideSchema.parse(s));
    await this.init();
    const db = await getDb();
    const chunkSize = options?.chunkSize ?? SLIDE_WRITE_CHUNK_SIZE;
    const generation = nextGeneration(options?.generation);
    const chunks = chunkItems(validated, chunkSize);

    try {
      // Stage in bounded chunks so large decks never hold one giant write transaction (F13).
      let offset = 0;
      for (const batch of chunks) {
        const startOffset = offset;
        await db.withExclusiveTransactionAsync(async (txn) => {
          for (let i = 0; i < batch.length; i += 1) {
            const slide = batch[i]!;
            await txn.runAsync(
              `INSERT INTO slides_staged (
                document_id, generation, slide_index, id, kind, variant, label,
                chapter_label, heading, summary, body, blocks_json,
                extraction_version, layout_version, takeaway, image_uri,
                source_page_index, block_offset
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              documentId,
              generation,
              startOffset + i,
              slide.id,
              slide.kind,
              slide.variant ?? null,
              slide.label ?? null,
              slide.chapterLabel ?? null,
              slide.heading ?? null,
              slide.summary ?? null,
              slide.body ?? null,
              slide.blocks && slide.blocks.length > 0 ? JSON.stringify(slide.blocks) : null,
              slide.extractionVersion ?? null,
              slide.layoutVersion ?? null,
              slide.takeaway ?? null,
              slide.imageUri ?? null,
              slide.anchor.sourcePageIndex,
              slide.anchor.blockOffset,
            );
          }
        });
        offset += batch.length;
      }

      // Atomically swap live slides from the completed staging generation.
      await db.withExclusiveTransactionAsync(async (txn) => {
        await txn.runAsync(`DELETE FROM slides WHERE document_id = ?`, documentId);
        await txn.runAsync(
          `INSERT INTO slides (
            id, document_id, slide_index, kind, variant, label, chapter_label,
            heading, summary, body, blocks_json, extraction_version, layout_version,
            takeaway, image_uri, source_page_index, block_offset
          )
          SELECT id, document_id, slide_index, kind, variant, label, chapter_label,
            heading, summary, body, blocks_json, extraction_version, layout_version,
            takeaway, image_uri, source_page_index, block_offset
          FROM slides_staged
          WHERE document_id = ? AND generation = ?
          ORDER BY slide_index ASC`,
          documentId,
          generation,
        );
        await txn.runAsync(
          `UPDATE documents SET slide_count = ?, updated_at = ? WHERE id = ?`,
          validated.length,
          new Date().toISOString(),
          documentId,
        );
        await txn.runAsync(
          `DELETE FROM slides_staged WHERE document_id = ? AND generation = ?`,
          documentId,
          generation,
        );
      });

      return generation;
    } catch (err) {
      await db
        .runAsync(
          `DELETE FROM slides_staged WHERE document_id = ? AND generation = ?`,
          documentId,
          generation,
        )
        .catch(() => undefined);
      throw err;
    }
  },

  async upsertImportJob(job) {
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO import_jobs (
        id, document_id, status, processed_pages, total_pages, generation,
        error_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        processed_pages = excluded.processed_pages,
        total_pages = excluded.total_pages,
        generation = excluded.generation,
        error_message = excluded.error_message,
        updated_at = excluded.updated_at`,
      job.id,
      job.documentId,
      job.status,
      Math.max(0, Math.trunc(job.processedPages)),
      Math.max(0, Math.trunc(job.totalPages)),
      job.generation ?? null,
      job.errorMessage ?? null,
      job.createdAt,
      job.updatedAt,
    );
  },

  async listImportJobs(documentId) {
    await this.init();
    const db = await getDb();
    const rows = documentId
      ? await db.getAllAsync<ImportJobRow>(
          `SELECT * FROM import_jobs WHERE document_id = ? ORDER BY updated_at DESC`,
          documentId,
        )
      : await db.getAllAsync<ImportJobRow>(
          `SELECT * FROM import_jobs ORDER BY updated_at DESC`,
        );
    return rows.map(rowToImportJob);
  },

  async recoverInterruptedImports(nowIso = new Date().toISOString()) {
    await this.init();
    const db = await getDb();
    const jobs = await this.listImportJobs();
    const recovered: ImportJob[] = [];

    for (const job of jobs) {
      if (!isActiveImportStatus(job.status)) {
        continue;
      }
      const doc = await db.getFirstAsync<DocumentRow>(
        `SELECT * FROM documents WHERE id = ?`,
        job.documentId,
      );
      if (doc && doc.status === 'ready' && doc.slide_count > 0 && job.generation === undefined) {
        const reconciled: ImportJob = { ...job, status: 'completed', updatedAt: nowIso };
        await this.upsertImportJob(reconciled);
        recovered.push(reconciled);
        continue;
      }
      if (job.generation !== undefined) {
        await db
          .runAsync(
            `DELETE FROM slides_staged WHERE document_id = ? AND generation = ?`,
            job.documentId,
            job.generation,
          )
          .catch(() => undefined);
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
        await db.runAsync(
          `UPDATE documents SET status = ?, error_message = ?, updated_at = ? WHERE id = ?`,
          'error',
          'Import was interrupted — tap Retry to re-convert.',
          nowIso,
          job.documentId,
        );
      }
    }

    // Clean any orphaned staged rows and un-tracked documents left in `parsing`.
    await db.runAsync(`DELETE FROM slides_staged`).catch(() => undefined);
    await db.runAsync(
      `UPDATE documents SET status = ?, error_message = ?, updated_at = ?
       WHERE deleted_at IS NULL AND status = 'parsing'`,
      'error',
      'Import was interrupted — tap Retry to re-convert.',
      nowIso,
    );

    return recovered;
  },

  async saveReadingProgress(
    documentId,
    lastSlideIndex,
    lastSourcePageIndex,
    nowIso = new Date().toISOString(),
  ) {
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `UPDATE documents
       SET last_slide_index = ?, last_source_page_index = ?, updated_at = ?
       WHERE id = ?`,
      Math.max(0, Math.trunc(lastSlideIndex)),
      Math.max(0, Math.trunc(lastSourcePageIndex)),
      nowIso,
      documentId,
    );
  },

  async listBookmarks(documentId) {
    await this.init();
    const db = await getDb();
    const rows = documentId
      ? await db.getAllAsync<BookmarkRow>(
          `SELECT * FROM bookmarks WHERE document_id = ? AND deleted_at IS NULL ORDER BY slide_index ASC`,
          documentId,
        )
      : await db.getAllAsync<BookmarkRow>(
          `SELECT * FROM bookmarks WHERE deleted_at IS NULL ORDER BY created_at DESC`,
        );
    return rows.map(rowToBookmark);
  },

  async toggleBookmark(
    documentId,
    slide,
    slideIndex,
    nowIso = new Date().toISOString(),
  ) {
    await this.init();
    const db = await getDb();
    const id = deriveBookmarkId(documentId, slide.id);
    const existing = await db.getFirstAsync<BookmarkRow>(
      `SELECT * FROM bookmarks WHERE id = ?`,
      id,
    );
    if (existing && existing.deleted_at === null) {
      await db.runAsync(
        `UPDATE bookmarks SET deleted_at = ? WHERE id = ?`,
        nowIso,
        id,
      );
      return false;
    }
    await db.runAsync(
      `INSERT INTO bookmarks (
        id, document_id, slide_id, slide_index, source_page_index, created_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        slide_index = excluded.slide_index,
        source_page_index = excluded.source_page_index,
        created_at = excluded.created_at,
        deleted_at = NULL`,
      id,
      documentId,
      slide.id,
      Math.max(0, Math.trunc(slideIndex)),
      slide.anchor.sourcePageIndex,
      nowIso,
    );
    return true;
  },

  async listHighlights(documentId) {
    await this.init();
    const db = await getDb();
    const rows = documentId
      ? await db.getAllAsync<BookmarkRow>(
          `SELECT * FROM highlights WHERE document_id = ? AND deleted_at IS NULL ORDER BY slide_index ASC`,
          documentId,
        )
      : await db.getAllAsync<BookmarkRow>(
          `SELECT * FROM highlights WHERE deleted_at IS NULL ORDER BY created_at DESC`,
        );
    return rows.map(rowToBookmark) satisfies Highlight[];
  },

  async toggleHighlight(
    documentId,
    slide,
    slideIndex,
    nowIso = new Date().toISOString(),
  ) {
    await this.init();
    const db = await getDb();
    const id = deriveHighlightId(documentId, slide.id);
    const existing = await db.getFirstAsync<BookmarkRow>(
      `SELECT * FROM highlights WHERE id = ?`,
      id,
    );
    if (existing && existing.deleted_at === null) {
      await db.runAsync(
        `UPDATE highlights SET deleted_at = ? WHERE id = ?`,
        nowIso,
        id,
      );
      return false;
    }
    await db.runAsync(
      `INSERT INTO highlights (
        id, document_id, slide_id, slide_index, source_page_index, created_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        slide_index = excluded.slide_index,
        source_page_index = excluded.source_page_index,
        created_at = excluded.created_at,
        deleted_at = NULL`,
      id,
      documentId,
      slide.id,
      Math.max(0, Math.trunc(slideIndex)),
      slide.anchor.sourcePageIndex,
      nowIso,
    );
    return true;
  },

  async listNotes(documentId) {
    await this.init();
    const db = await getDb();
    const rows = documentId
      ? await db.getAllAsync<NoteRow>(
          `SELECT * FROM notes WHERE document_id = ? AND deleted_at IS NULL ORDER BY slide_index ASC`,
          documentId,
        )
      : await db.getAllAsync<NoteRow>(
          `SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC`,
        );
    return rows.map(rowToNote);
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
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO notes (
        id, document_id, slide_id, slide_index, source_page_index, body,
        created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        body = excluded.body,
        slide_index = excluded.slide_index,
        source_page_index = excluded.source_page_index,
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
      valid.id,
      valid.documentId,
      valid.slideId,
      valid.slideIndex,
      valid.sourcePageIndex,
      valid.body,
      valid.createdAt,
      valid.updatedAt,
    );
    return valid;
  },

  async deleteNote(documentId, slideId, nowIso = new Date().toISOString()) {
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?`,
      nowIso,
      nowIso,
      deriveNoteId(documentId, slideId),
    );
  },

  async getStats() {
    await this.init();
    const db = await getDb();
    const row = await db.getFirstAsync<{ value_json: string }>(
      `SELECT value_json FROM prefs WHERE key = ?`,
      'stats',
    );
    if (!row) {
      return createEmptyStats();
    }
    try {
      const parsed = ReadingStatsSchema.safeParse(JSON.parse(row.value_json));
      return parsed.success
        ? normalizeStatsForDate(parsed.data)
        : createEmptyStats();
    } catch {
      return createEmptyStats();
    }
  },

  async recordSlideRead() {
    const current = await this.getStats();
    const next = recordSlideReadStats(current);
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO prefs (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      'stats',
      JSON.stringify(next),
    );
    return next;
  },

  async resetStats(): Promise<ReadingStats> {
    await this.init();
    const empty = createEmptyStats();
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO prefs (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      'stats',
      JSON.stringify(empty),
    );
    return empty;
  },

  async getPrefs() {
    await this.init();
    const db = await getDb();
    const row = await db.getFirstAsync<{ value_json: string }>(
      `SELECT value_json FROM prefs WHERE key = ?`,
      'reader',
    );
    if (!row) {
      return DEFAULT_READER_PREFS;
    }
    try {
      const parsed = ReaderPrefsSchema.safeParse(JSON.parse(row.value_json));
      return parsed.success ? parsed.data : DEFAULT_READER_PREFS;
    } catch {
      return DEFAULT_READER_PREFS;
    }
  },

  async savePrefs(prefs: ReaderPrefs) {
    const valid = ReaderPrefsSchema.parse(prefs);
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO prefs (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      'reader',
      JSON.stringify(valid),
    );
  },

  async enqueueOutboxOp(op: OutboxOp) {
    const valid = OutboxOpSchema.parse(op);
    await this.init();
    const db = await getDb();
    await db.runAsync(
      `INSERT OR IGNORE INTO outbox_ops (
        op_id, entity_type, entity_id, op_type, client_updated_at, tombstone, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      valid.opId,
      valid.entityType,
      valid.entityId,
      valid.opType,
      valid.clientUpdatedAt,
      valid.tombstone ? 1 : 0,
      JSON.stringify(valid.payload),
    );
  },
};
