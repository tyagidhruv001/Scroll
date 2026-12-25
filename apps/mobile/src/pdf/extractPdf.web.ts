import { PDF_SECURITY_LIMITS, SlideSchema, type Slide } from '@scroll/contracts';
import { reflowPagesToSlides, type RawPageInput } from '@scroll/reel-core';
import type { ExtractPdfOptions, ExtractPdfResult } from './extractPdf';
import {
  buildSafeDocumentOptions,
  loadPdfJs,
  withTimeout,
  type PdfJsDocLike,
  type PdfJsLoadingTaskLike,
} from './loadPdfJs.web';
import { convertPdfJsTextContentToPage } from './pdfjsAdapter';

const DEFAULT_MAX_PAGES = 200;
const TOTAL_TIMEOUT_MS = 60_000;

/**
 * Web-only PDF extraction using vendored `pdfjs-dist@6.5.438` in a dedicated Web Worker.
 * Strictly `.web.ts` — zero bytes enter Android/iOS bundles or the initial web JS bundle.
 */
export async function extractPdfToSlides(
  options: ExtractPdfOptions,
): Promise<ExtractPdfResult> {
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES);
  const startedAt = Date.now();

  let loadingTask: PdfJsLoadingTaskLike | null = null;
  let pdfDoc: PdfJsDocLike | null = null;

  try {
    if (options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }
    const pdfjs = await loadPdfJs();
    if (options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }
    loadingTask = pdfjs.getDocument(buildSafeDocumentOptions(options.bytes));

    pdfDoc = await withTimeout(
      loadingTask.promise,
      PDF_SECURITY_LIMITS.renderTimeoutMs,
      'Opening PDF',
    );

    const totalDocPages = Math.max(0, pdfDoc.numPages);
    if (totalDocPages === 0) {
      return { ok: false, reason: 'PDF has zero readable pages.' };
    }

    const pagesToExtract = Math.min(totalDocPages, maxPages);
    const truncated = totalDocPages > maxPages;
    const rawPages: RawPageInput[] = [];

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum += 1) {
      if (options.signal?.aborted) {
        return { ok: false, canceled: true, reason: 'Conversion canceled.' };
      }
      if (Date.now() - startedAt > TOTAL_TIMEOUT_MS) {
        return {
          ok: false,
          reason: `PDF extraction exceeded the ${Math.round(TOTAL_TIMEOUT_MS / 1000)}s safety timeout.`,
        };
      }

      options.onProgress?.({ currentPage: pageNum, totalPages: pagesToExtract });

      const page = await withTimeout(
        pdfDoc.getPage(pageNum),
        PDF_SECURITY_LIMITS.renderTimeoutMs,
        `Reading page ${pageNum}`,
      );
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await withTimeout(
          page.getTextContent(),
          PDF_SECURITY_LIMITS.renderTimeoutMs,
          `Extracting text on page ${pageNum}`,
        );
        rawPages.push(
          convertPdfJsTextContentToPage({
            pageIndex: pageNum - 1,
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            textContent,
          }),
        );
      } finally {
        page.cleanup?.();
      }
    }

    if (options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }

    const rawSlides = reflowPagesToSlides(rawPages, {
      documentId: options.documentId,
      maxCharsPerSlide: 520,
      maxSummaryChars: 220,
      stripHeadersFooters: true,
      repairHyphenation: true,
    });

    if (rawSlides.length === 0) {
      return {
        ok: false,
        reason: 'No selectable text found. Scanned/image-only PDFs need OCR (not supported yet).',
      };
    }

    const slides: Slide[] = rawSlides.map((s) => SlideSchema.parse(s));
    return {
      ok: true,
      pageCount: totalDocPages,
      truncated,
      slides,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Unable to parse PDF inside web worker.';
    if (/password/i.test(message)) {
      return {
        ok: false,
        reason: 'Password-protected PDFs are not supported yet.',
      };
    }
    return { ok: false, reason: message };
  } finally {
    if (pdfDoc && typeof pdfDoc.cleanup === 'function') {
      await pdfDoc.cleanup().catch(() => undefined);
    }
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}
