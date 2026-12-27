import type {
  Bookmark,
  DocumentMeta,
  Highlight,
  OutboxOp,
  ReaderPrefs,
  ReadingStats,
  Slide,
  SlideNote,
} from '@scroll/contracts';

export const SLIDE_WRITE_CHUNK_SIZE = 100;

export type ImportJobStatus =
  | 'queued'
  | 'validating'
  | 'hashing'
  | 'parsing'
  | 'extracting'
  | 'generating'
  | 'persisting'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'cancelled';

export interface ImportJobError {
  code: string;
  message: string;
}

export interface ImportJob {
  id: string;
  documentId: string;
  status: ImportJobStatus;
  processedPages: number;
  totalPages: number;
  progress?: number;
  currentPage?: number;
  startedAt?: number;
  generation?: number;
  generationId?: string;
  errorMessage?: string;
  error?: ImportJobError;
  createdAt: string;
  updatedAt: string;
}

export interface FeedSlideItem {
  slide: Slide;
  docTitle: string;
  docPageCount: number;
  slideIndexInDoc: number;
  docSlideCount: number;
}

export interface ScrollRepository {
  init(): Promise<void>;
  listDocuments(): Promise<DocumentMeta[]>;
  getDocument(id: string): Promise<DocumentMeta | null>;
  upsertDocument(doc: DocumentMeta): Promise<void>;
  softDeleteDocument(id: string, nowIso?: string): Promise<void>;
  restoreDocument(id: string, nowIso?: string): Promise<void>;
  permanentlyDeleteDocument(id: string): Promise<void>;
  getSlides(documentId: string): Promise<Slide[]>;
  listAllFeedSlides(): Promise<FeedSlideItem[]>;
  replaceSlides(
    documentId: string,
    slides: readonly Slide[],
    options?: { chunkSize?: number; generation?: number },
  ): Promise<number>;
  upsertImportJob(job: ImportJob): Promise<void>;
  listImportJobs(documentId?: string): Promise<ImportJob[]>;
  recoverInterruptedImports(nowIso?: string): Promise<ImportJob[]>;
  saveReadingProgress(
    documentId: string,
    lastSlideIndex: number,
    lastSourcePageIndex: number,
    nowIso?: string,
  ): Promise<void>;
  listBookmarks(documentId?: string): Promise<Bookmark[]>;
  toggleBookmark(
    documentId: string,
    slide: Slide,
    slideIndex: number,
    nowIso?: string,
  ): Promise<boolean>;
  listHighlights(documentId?: string): Promise<Highlight[]>;
  toggleHighlight(
    documentId: string,
    slide: Slide,
    slideIndex: number,
    nowIso?: string,
  ): Promise<boolean>;
  listNotes(documentId?: string): Promise<SlideNote[]>;
  upsertNote(
    documentId: string,
    slide: Slide,
    slideIndex: number,
    body: string,
    nowIso?: string,
  ): Promise<SlideNote>;
  deleteNote(documentId: string, slideId: string, nowIso?: string): Promise<void>;
  getStats(): Promise<ReadingStats>;
  recordSlideRead(): Promise<ReadingStats>;
  resetStats(): Promise<ReadingStats>;
  getPrefs(): Promise<ReaderPrefs>;
  savePrefs(prefs: ReaderPrefs): Promise<void>;
  enqueueOutboxOp(op: OutboxOp): Promise<void>;
}

export function chunkItems<T>(
  items: readonly T[],
  chunkSize = SLIDE_WRITE_CHUNK_SIZE,
): T[][] {
  const safeSize = Math.max(1, Math.trunc(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    out.push(items.slice(i, i + safeSize));
  }
  return out;
}

export function isActiveImportStatus(status: ImportJobStatus): boolean {
  return (
    status === 'queued' ||
    status === 'validating' ||
    status === 'hashing' ||
    status === 'parsing' ||
    status === 'extracting' ||
    status === 'generating' ||
    status === 'persisting'
  );
}

let fallbackGenSeq = 0;

/**
 * Generates a collision-resistant generation identifier (never bare `Date.now()`).
 */
export function createGenerationId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return `gen_${c.randomUUID()}`;
  }
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `gen_${hex}`;
  }
  fallbackGenSeq += 1;
  return `gen_${Date.now().toString(36)}_${fallbackGenSeq.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function deriveImportJobId(
  documentId: string,
  suffix: string | number = Date.now(),
): string {
  return `job_${documentId}_${suffix}`;
}

export function deriveDocumentId(sha256: string): string {
  return `doc_${sha256.slice(0, 24)}`;
}

export function deriveBookmarkId(documentId: string, slideId: string): string {
  return `bm_${documentId}_${slideId}`;
}

export function deriveHighlightId(documentId: string, slideId: string): string {
  return `hl_${documentId}_${slideId}`;
}

export function deriveNoteId(documentId: string, slideId: string): string {
  return `nt_${documentId}_${slideId}`;
}

export function sanitizeFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? 'document.pdf';
  const cleaned = base.replace(/[^\w.\- ]+/g, '_').trim();
  if (!cleaned) {
    return 'document.pdf';
  }
  return cleaned.slice(0, 240);
}

export function formatDocumentTitle(fileName: string): string {
  const withoutExt = sanitizeFileName(fileName).replace(/\.pdf$/i, '');
  const normalized = withoutExt.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (normalized || 'Untitled PDF').slice(0, 240);
}
