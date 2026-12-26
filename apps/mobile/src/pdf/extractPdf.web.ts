import { PDF_SECURITY_LIMITS, SlideSchema, type Slide } from '@scroll/contracts';
import { createStreamingReflow } from '@scroll/reel-core';
import type { ExtractPdfOptions, ExtractPdfResult } from './extractPdf';
import {
  AbortError,
  createRangeDocumentOptions,
  loadPdfJs,
  raceWithSignal,
  type PdfJsDocLike,
  type PdfJsLoadingTaskLike,
} from './loadPdfJs.web';
import { convertPdfJsTextContentToPage } from './pdfjsAdapter';
import { WEB_PDF_BUDGET } from './webMemoryBudget';

const TOTAL_TIMEOUT_MS = WEB_PDF_BUDGET.totalProcessingTimeoutMs;
const LOADER_TIMEOUT_MS = 15_000;
const DOC_CLEANUP_INTERVAL = 10;

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Memory-efficient Web PDF extraction using:
 * - PDF.js `PDFDataRangeTransport` reading `Blob.slice` chunks (64 KB) on demand
 *   inside the dedicated Web Worker — zero full-file `ArrayBuffer` allocation
 * - Page-by-page extraction + incremental `createStreamingReflow` so intermediate
 *   `RawPageInput` and `TextContent` objects are released immediately after each page
 * - Explicit budgets: max pages (`200`), max extracted text (`2M` chars), max slides (`1,200`)
 * - Periodic `pdfDoc.cleanup()` and per-page `page.cleanup(true)`
 */
export async function extractPdfToSlides(
  options: ExtractPdfOptions,
): Promise<ExtractPdfResult> {
  const maxPages = Math.max(
    1,
    Math.min(WEB_PDF_BUDGET.maxPages, options.maxPages ?? WEB_PDF_BUDGET.maxPages),
  );
  const maxChars = Math.max(
    1000,
    Math.min(
      WEB_PDF_BUDGET.maxExtractedChars,
      options.maxExtractedChars ?? WEB_PDF_BUDGET.maxExtractedChars,
    ),
  );
  const maxSlides = Math.max(
    1,
    Math.min(WEB_PDF_BUDGET.maxSlides, options.maxSlides ?? WEB_PDF_BUDGET.maxSlides),
  );
  const startedAt = Date.now();
  const remainingOpTimeoutMs = () =>
    Math.max(
      1,
      Math.min(PDF_SECURITY_LIMITS.renderTimeoutMs, TOTAL_TIMEOUT_MS - (Date.now() - startedAt)),
    );

  let loadingTask: PdfJsLoadingTaskLike | null = null;
  let pdfDoc: PdfJsDocLike | null = null;
  let abortRange: (() => void) | null = null;
  let onAbort: (() => void) | null = null;
  let taskDestroyed = false;

  const destroyLoadingTask = () => {
    if (taskDestroyed || !loadingTask || typeof loadingTask.destroy !== 'function') {
      return Promise.resolve();
    }
    taskDestroyed = true;
    return loadingTask.destroy().catch(() => undefined);
  };

  try {
    if (options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }
    const pdfjs = await raceWithSignal(
      loadPdfJs(),
      options.signal,
      LOADER_TIMEOUT_MS,
      'Loading PDF.js worker',
    );
    if (options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }

    const range = createRangeDocumentOptions(pdfjs, options.file);
    abortRange = range.abortRange;
    loadingTask = pdfjs.getDocument(range.params);

    if (options.signal) {
      onAbort = () => {
        abortRange?.();
        void destroyLoadingTask();
      };
      if (options.signal.aborted) {
        onAbort();
        return { ok: false, canceled: true, reason: 'Conversion canceled.' };
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    pdfDoc = await raceWithSignal(
      loadingTask.promise,
      options.signal,
      remainingOpTimeoutMs(),
      'Opening PDF',
    );

    const totalDocPages = Math.max(0, pdfDoc.numPages);
    if (totalDocPages === 0) {
      return { ok: false, reason: 'PDF has zero readable pages.' };
    }

    const pagesToExtract = Math.min(totalDocPages, maxPages);
    let truncated = totalDocPages > maxPages;
    let truncationReason = truncated
      ? `Stopped at ${maxPages}-page browser memory cap.`
      : undefined;

    const reflow = createStreamingReflow({
      documentId: options.documentId,
      stripHeadersFooters: true,
      repairHyphenation: true,
    });

    const slides: Slide[] = [];
    let totalExtractedChars = 0;
    const pushSlides = (batch: ReturnType<typeof reflow.pushPage>) => {
      for (const rawSlide of batch) {
        if (slides.length >= maxSlides) {
          truncated = true;
          truncationReason = `Stopped at ${maxSlides}-slide browser limit.`;
          return false;
        }
        slides.push(SlideSchema.parse(rawSlide));
      }
      return true;
    };

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum += 1) {
      if (options.signal?.aborted) {
        return { ok: false, canceled: true, reason: 'Conversion canceled.' };
      }
      if (Date.now() - startedAt > TOTAL_TIMEOUT_MS) {
        pushSlides(reflow.flush());
        if (slides.length > 0) {
          truncated = true;
          truncationReason = `Stopped at ${Math.round(TOTAL_TIMEOUT_MS / 1000)}s timeout (${slides.length} slides saved).`;
          break;
        }
        return {
          ok: false,
          reason: `PDF extraction exceeded the ${Math.round(TOTAL_TIMEOUT_MS / 1000)}s safety timeout.`,
        };
      }

      options.onProgress?.({
        currentPage: pageNum,
        totalPages: pagesToExtract,
        phase: 'converting',
      });

      const page = await raceWithSignal(
        pdfDoc.getPage(pageNum),
        options.signal,
        remainingOpTimeoutMs(),
        `Reading page ${pageNum}`,
      );
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await raceWithSignal(
          page.getTextContent(),
          options.signal,
          remainingOpTimeoutMs(),
          `Extracting text on page ${pageNum}`,
        );
        const rawPage = convertPdfJsTextContentToPage({
          pageIndex: pageNum - 1,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          textContent,
          maxTextItems: WEB_PDF_BUDGET.maxTextItemsPerPage,
          maxPageChars: Math.min(250_000, maxChars),
        });

        let pageChars = 0;
        for (const block of rawPage.blocks) {
          pageChars += block.text.length;
        }

        if (totalExtractedChars + pageChars > maxChars && (slides.length > 0 || reflow.slideCount > 0)) {
          pushSlides(reflow.flush());
          truncated = true;
          truncationReason = `Stopped at ${Math.round(maxChars / 1_000_000)}M-character browser text budget.`;
          break;
        }
        totalExtractedChars += pageChars;

        const pageSlides = reflow.pushPage(rawPage);
        pushSlides(pageSlides);
      } finally {
        // Release intermediate page resources immediately.
        page.cleanup?.(true);
      }

      if (slides.length >= maxSlides) {
        break;
      }

      if (pageNum % DOC_CLEANUP_INTERVAL === 0 && typeof pdfDoc.cleanup === 'function') {
        await pdfDoc.cleanup().catch(() => undefined);
      }

      // Yield between pages so progress bar and Cancel remain responsive.
      await yieldToBrowser();
    }

    if (slides.length < maxSlides) {
      pushSlides(reflow.flush());
    }

    if (slides.length === 0) {
      return {
        ok: false,
        reason: 'No selectable text found. Scanned/image-only PDFs need OCR (not supported yet).',
      };
    }

    return {
      ok: true,
      pageCount: totalDocPages,
      truncated,
      truncationReason,
      slides,
    };
  } catch (err: unknown) {
    if (err instanceof AbortError || options.signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }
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
    if (options.signal && onAbort) {
      options.signal.removeEventListener('abort', onAbort);
    }
    abortRange?.();
    if (pdfDoc && typeof pdfDoc.cleanup === 'function') {
      await pdfDoc.cleanup().catch(() => undefined);
    }
    await destroyLoadingTask();
  }
}
