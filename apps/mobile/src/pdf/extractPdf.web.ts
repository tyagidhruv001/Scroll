import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import type { ExtractPdfOptions, ExtractPdfResult } from './extractPdf';
import { WEB_PDF_BUDGET } from './webMemoryBudget';
import type { PdfWorkerMessage, PdfWorkerRequest } from './workerProtocol';

const CANCEL_MSG_GRACE_NOTE = 'terminate';
let jobCounter = 0;

function nextJobId(): string {
  jobCounter += 1;
  return `pdfjob_${Date.now()}_${jobCounter}`;
}

/**
 * Main-thread PDF Worker Manager.
 * Runs the ENTIRE extraction pipeline off the UI thread inside the dedicated
 * module worker `/pdfjs/process-worker.mjs`:
 * - PDF.js loading + `PDFDataRangeTransport` (`Blob.slice`, zero full-file copy)
 * - Streaming `page.streamTextContent()` with immediate budget cancellation (F01/F02)
 * - Timeout & abort teardown + guaranteed `worker.terminate()` fallback (F03)
 * - Viewport-transformed spatial layout reconstruction (F04/F05)
 * - `@scroll/reel-core` reflow + slide validation
 */
export function extractPdfToSlides(
  options: ExtractPdfOptions,
): Promise<ExtractPdfResult> {
  if (options.signal?.aborted) {
    return Promise.resolve({
      ok: false,
      canceled: true,
      reason: 'Conversion canceled.',
    });
  }
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return Promise.resolve({
      ok: false,
      reason: 'Web Worker PDF processing is unavailable in this environment.',
    });
  }

  const maxPages = Math.max(
    1,
    Math.min(WEB_PDF_BUDGET.maxPages, options.maxPages ?? WEB_PDF_BUDGET.maxPages),
  );
  const maxExtractedChars = Math.max(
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
  const totalProcessingTimeoutMs = WEB_PDF_BUDGET.totalProcessingTimeoutMs;
  const renderTimeoutMs = PDF_SECURITY_LIMITS.renderTimeoutMs;

  const jobId = nextJobId();
  const workerUrl = `${window.location.origin}/pdfjs/process-worker.mjs`;

  return new Promise<ExtractPdfResult>((resolve) => {
    let worker: Worker | null = null;
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        worker = null;
      }
    };

    const finish = (result: ExtractPdfResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onAbort = () => {
      if (settled) return;
      try {
        const cancelMsg: PdfWorkerRequest = { type: 'CANCEL', jobId };
        worker?.postMessage(cancelMsg);
      } catch {
        // Ignore postMessage failure if worker is already dying.
      }
      void CANCEL_MSG_GRACE_NOTE;
      finish({ ok: false, canceled: true, reason: 'Conversion canceled.' });
    };

    try {
      worker = new Worker(workerUrl, { type: 'module' });
    } catch (err: unknown) {
      finish({
        ok: false,
        reason:
          err instanceof Error
            ? `Failed to start PDF processing worker: ${err.message}`
            : 'Failed to start PDF processing worker.',
      });
      return;
    }

    worker.onmessage = (event: MessageEvent<PdfWorkerMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.jobId !== jobId) {
        return;
      }
      switch (msg.type) {
        case 'PROGRESS':
          options.onProgress?.({
            currentPage: msg.page,
            totalPages: msg.total,
            phase: msg.phase,
          });
          return;
        case 'COMPLETE':
          finish({
            ok: true,
            pageCount: msg.pageCount,
            truncated: msg.truncated,
            truncationReason: msg.truncationReason,
            slides: msg.slides,
          });
          return;
        case 'CANCELED':
          finish({
            ok: false,
            canceled: true,
            reason: msg.reason,
          });
          return;
        case 'ERROR':
          finish({
            ok: false,
            reason: msg.message,
          });
          return;
      }
    };

    worker.onerror = (event) => {
      finish({
        ok: false,
        reason: event.message || 'PDF processing worker crashed.',
      });
    };

    worker.onmessageerror = () => {
      finish({
        ok: false,
        reason: 'PDF processing worker sent an unreadable message.',
      });
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    // Hard wall-clock kill: terminates the worker outright if an operation hangs.
    timeoutTimer = setTimeout(() => {
      finish({
        ok: false,
        reason: `PDF processing exceeded the ${Math.round(totalProcessingTimeoutMs / 1000)}s safety timeout.`,
      });
    }, totalProcessingTimeoutMs + 1000);

    const startMsg: PdfWorkerRequest = {
      type: 'START',
      jobId,
      documentId: options.documentId,
      file: options.file,
      maxPages,
      maxTextItemsPerPage: WEB_PDF_BUDGET.maxTextItemsPerPage,
      maxExtractedChars,
      maxSlides,
      renderTimeoutMs,
      totalProcessingTimeoutMs,
    };

    try {
      worker.postMessage(startMsg);
    } catch (err: unknown) {
      finish({
        ok: false,
        reason:
          err instanceof Error
            ? `Failed to dispatch PDF to worker: ${err.message}`
            : 'Failed to dispatch PDF to worker.',
      });
    }
  });
}
