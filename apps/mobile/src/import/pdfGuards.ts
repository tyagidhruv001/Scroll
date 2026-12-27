import {
  PDF_SECURITY_LIMITS,
  type DocumentMeta,
  type Slide,
} from '@scroll/contracts';
import { hasPdfMagicBytes } from '@scroll/reel-core';
import {
  deriveDocumentId,
  formatDocumentTitle,
  sanitizeFileName,
} from '../storage/types';

export interface PdfValidationInput {
  fileName: string;
  byteSize: number;
  headerBytes: Uint8Array;
}

export type PdfValidationResult =
  | { ok: true; safeFileName: string; title: string }
  | { ok: false; reason: string };

/**
 * Validates untrusted PDF input before persistence:
 * 1) non-empty & <= maxPdfBytes
 * 2) leading 5 bytes match `%PDF-`
 */
export function validateUntrustedPdfHeader(
  input: PdfValidationInput,
): PdfValidationResult {
  if (!Number.isFinite(input.byteSize) || input.byteSize <= 0) {
    return { ok: false, reason: 'File is empty or unreadable.' };
  }
  if (input.byteSize > PDF_SECURITY_LIMITS.maxPdfBytes) {
    const limitMb = Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024));
    return {
      ok: false,
      reason: `PDF exceeds the ${limitMb} MB safety limit.`,
    };
  }
  if (!hasPdfMagicBytes(input.headerBytes)) {
    return {
      ok: false,
      reason: 'File header is not a valid PDF (%PDF- signature missing).',
    };
  }
  const safeFileName = sanitizeFileName(input.fileName);
  return {
    ok: true,
    safeFileName,
    title: formatDocumentTitle(safeFileName),
  };
}

export function buildImportedDocumentRecord(params: {
  safeFileName: string;
  title: string;
  sha256: string;
  byteSize: number;
  sourceUri?: string;
  nowIso?: string;
}): { doc: DocumentMeta; placeholderSlides: Slide[] } {
  const now = params.nowIso ?? new Date().toISOString();
  const id = deriveDocumentId(params.sha256);
  const shortHash = params.sha256.slice(0, 12);
  const sizeKb = Math.max(1, Math.round(params.byteSize / 1024));

  const doc: DocumentMeta = {
    id,
    title: params.title,
    fileName: params.safeFileName,
    sha256: params.sha256,
    byteSize: Math.trunc(params.byteSize),
    pageCount: 0,
    slideCount: 1,
    status: 'imported',
    lastSlideIndex: 0,
    lastSourcePageIndex: 0,
    sourceUri: params.sourceUri,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  const placeholderSlides: Slide[] = [
    {
      id: `${id}:0`,
      kind: 'text',
      heading: params.title,
      body: `Verified %PDF- header and SHA-256 (${shortHash}…, ${sizeKb} KB). No scripts, XFA forms, or URI actions were executed. Local-first PDF extraction runs in the dedicated Web Worker on Web (native PDFium / PDFKit support follows separately).`,
      anchor: { documentId: id, sourcePageIndex: 0, blockOffset: 0 },
    },
  ];

  return { doc, placeholderSlides };
}
