import { PDF_SECURITY_LIMITS } from '@scroll/contracts';

/**
 * Honest browser memory budgets for on-device PDF processing on Web.
 * Unlike native Android/iOS (disk-backed streaming PDFium / PDFKit up to 200 MB),
 * mobile browsers constrain JS + worker heaps tightly.
 */
export const WEB_PDF_BUDGET = {
  /** Max PDF size accepted for in-browser conversion (50 MB). */
  maxPdfBytes: PDF_SECURITY_LIMITS.maxWebPdfBytes,
  /** Max PDF size cached in IndexedDB for Original PDF Page Viewer (25 MB). */
  maxBlobCacheBytes: 25 * 1024 * 1024,
  /** Chunk size for incremental SHA-256 hashing (1 MB peak buffer). */
  hashChunkBytes: 1024 * 1024,
  /** Byte-range chunk size requested by PDF.js on demand (64 KB). */
  rangeChunkBytes: 65_536,
  /** Max pages extracted per PDF. */
  maxPages: PDF_SECURITY_LIMITS.maxPages,
  /** Max text items inspected per page before stopping extraction. */
  maxTextItemsPerPage: PDF_SECURITY_LIMITS.maxTextItemsPerPage,
  /** Max total extracted text characters (~4 MB UTF-16). */
  maxExtractedChars: PDF_SECURITY_LIMITS.maxExtractedChars,
  /** Max emitted slides per PDF deck. */
  maxSlides: PDF_SECURITY_LIMITS.maxSlides,
  /** Max wall-clock processing time across extraction. */
  totalProcessingTimeoutMs: PDF_SECURITY_LIMITS.totalProcessingTimeoutMs,
} as const;
