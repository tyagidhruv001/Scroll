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
  getSlides(documentId: string): Promise<Slide[]>;
  listAllFeedSlides(): Promise<FeedSlideItem[]>;
  replaceSlides(documentId: string, slides: readonly Slide[]): Promise<void>;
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
