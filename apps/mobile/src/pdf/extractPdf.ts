import type { Slide } from '@scroll/contracts';

export interface ExtractPdfProgress {
  currentPage: number;
  totalPages: number;
  phase?: 'hashing' | 'converting';
}

export type ExtractPdfResult =
  | {
      ok: true;
      pageCount: number;
      truncated: boolean;
      truncationReason?: string;
      slides: Slide[];
    }
  | {
      ok: false;
      reason: string;
      canceled?: boolean;
    };

export interface ExtractPdfOptions {
  documentId: string;
  file: Blob;
  onProgress?: (progress: ExtractPdfProgress) => void;
  maxPages?: number;
  maxExtractedChars?: number;
  maxSlides?: number;
  signal?: AbortSignal;
}

/**
 * Native placeholder until T3-Native (`apps/mobile/modules/pdf-engine`)
 * wires PDFium (Android) and PDFKit (iOS).
 * Zero `pdfjs-dist` imports enter mobile bundles.
 */
export async function extractPdfToSlides(
  _options: ExtractPdfOptions,
): Promise<ExtractPdfResult> {
  return {
    ok: false,
    reason: 'Native PDF engine (PDFium / PDFKit) is not built into this binary yet.',
  };
}
