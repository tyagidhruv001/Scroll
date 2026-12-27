import {
  PDF_SECURITY_LIMITS,
  estimateSlidesByteSize,
} from '@scroll/contracts';
import type { ExtractPdfOptions, ExtractPdfResult } from './extractPdf';
import { WEB_PDF_BUDGET } from './webMemoryBudget';
import {
  PDF_WORKER_PROTOCOL_VERSION,
  parsePdfWorkerResponse,
  type PdfWorkerRequest,
} from './workerProtocol';

const CANCEL_GRACE_MS = 1_500;
let jobCounter = 0;

function nextJobId(): string {
  jobCounter += 1;
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return `pdfjob_${c.randomUUID()}`;
  }
  return `pdfjob_${Date.now().toString(36)}_${jobCounter}`;
}

interface QueuedJob {
  jobId: string;
  options: ExtractPdfOptions;
  resolve: (result: ExtractPdfResult) => void;
  removeAbortListener: () => void;
  cancelled: boolean;
}


function notifySwPdfProcessing(active: boolean): void {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) {
    return;
  }
  try {
    navigator.serviceWorker.controller.postMessage({ type: 'PDF_PROCESSING_ACTIVE', active });
  } catch {
    // Non-critical hint for runtime cache eviction protection.
  }
}

const jobQueue: QueuedJob[] = [];
let activeWorkerCount = 0;

export function getPdfWorkerQueueStats(): {
  active: number;
  queued: number;
  maxConcurrent: number;
  maxQueueSize: number;
} {
  return {
    active: activeWorkerCount,
    queued: jobQueue.length,
    maxConcurrent: PDF_SECURITY_LIMITS.maxConcurrentWorkers,
    maxQueueSize: PDF_SECURITY_LIMITS.maxWorkerQueueSize,
  };
}

function pumpQueue(): void {
  while (
    activeWorkerCount < PDF_SECURITY_LIMITS.maxConcurrentWorkers &&
    jobQueue.length > 0
  ) {
    const next = jobQueue.shift()!;
    next.removeAbortListener();
    if (next.cancelled || next.options.signal?.aborted) {
      next.resolve({
        ok: false,
        canceled: true,
        reason: 'Conversion canceled.',
      });
      continue;
    }
    activeWorkerCount += 1;
    if (activeWorkerCount === 1) notifySwPdfProcessing(true);
    void runInWorker(next.jobId, next.options).then(
      (result) => {
        activeWorkerCount = Math.max(0, activeWorkerCount - 1);
        if (activeWorkerCount === 0) notifySwPdfProcessing(false);
        next.resolve(result);
        pumpQueue();
      },
      (err: unknown) => {
        activeWorkerCount = Math.max(0, activeWorkerCount - 1);
        if (activeWorkerCount === 0) notifySwPdfProcessing(false);
        next.resolve({
          ok: false,
          reason: err instanceof Error ? err.message : 'PDF processing worker failed.',
        });
        pumpQueue();
      },
    );
  }
}

function runInWorker(
  jobId: string,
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
  if (options.file.size <= 0) {
    return Promise.resolve({
      ok: false,
      reason: 'PDF file is empty.',
    });
  }
  if (options.file.size > WEB_PDF_BUDGET.maxPdfBytes) {
    const limitMb = Math.round(WEB_PDF_BUDGET.maxPdfBytes / (1024 * 1024));
    return Promise.resolve({
      ok: false,
      reason: `PDF exceeds the ${limitMb} MB browser limit.`,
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

  const workerUrl = `${window.location.origin}/pdfjs/process-worker.mjs`;

  return new Promise<ExtractPdfResult>((resolve) => {
    let worker: Worker | null = null;
    let settled = false;
    let cancelRequested = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelGraceTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (cancelGraceTimer) {
        clearTimeout(cancelGraceTimer);
        cancelGraceTimer = null;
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

    const sendCancelWithGrace = (reasonResult: ExtractPdfResult) => {
      if (settled || cancelRequested) return;
      cancelRequested = true;
      try {
        const cancelMsg: PdfWorkerRequest = {
          protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
          type: 'CANCEL',
          jobId,
        };
        worker?.postMessage(cancelMsg);
      } catch {
        finish(reasonResult);
        return;
      }
      cancelGraceTimer = setTimeout(() => {
        finish(reasonResult);
      }, CANCEL_GRACE_MS);
    };

    const onAbort = () => {
      sendCancelWithGrace({
        ok: false,
        canceled: true,
        reason: 'Conversion canceled.',
      });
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

    worker.onmessage = (event: MessageEvent<unknown>) => {
      const parsed = parsePdfWorkerResponse(event.data);
      if (!parsed.ok) {
        finish({
          ok: false,
          reason: `Invalid message from PDF worker: ${parsed.error}`,
        });
        return;
      }
      const msg = parsed.data;
      if (msg.jobId !== jobId) {
        return;
      }
      switch (msg.type) {
        case 'PROGRESS':
          if (!cancelRequested) {
            options.onProgress?.({
              currentPage: msg.page,
              totalPages: msg.total,
              phase: msg.phase,
            });
          }
          return;
        case 'COMPLETE': {
          if (cancelRequested) {
            finish({ ok: false, canceled: true, reason: 'Conversion canceled.' });
            return;
          }
          const totalBytes = estimateSlidesByteSize(msg.slides);
          if (totalBytes > PDF_SECURITY_LIMITS.maxAggregateSlidesBytes) {
            finish({
              ok: false,
              reason: 'Converted slides exceed the browser storage safety limit.',
            });
            return;
          }
          finish({
            ok: true,
            pageCount: msg.pageCount,
            truncated: msg.truncated,
            truncationReason: msg.truncationReason,
            slides: msg.slides,
          });
          return;
        }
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

    timeoutTimer = setTimeout(() => {
      if (cancelRequested) {
        finish({
          ok: false,
          reason: `PDF processing exceeded the ${Math.round(totalProcessingTimeoutMs / 1000)}s safety timeout.`,
        });
        return;
      }
      sendCancelWithGrace({
        ok: false,
        reason: `PDF processing exceeded the ${Math.round(totalProcessingTimeoutMs / 1000)}s safety timeout.`,
      });
    }, totalProcessingTimeoutMs + 1000);

    const startMsg: PdfWorkerRequest = {
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'START',
      jobId,
      documentId: options.documentId,
      file: options.file,
      maxPages,
      maxTextItemsPerPage: WEB_PDF_BUDGET.maxTextItemsPerPage,
      maxTotalTextItems: PDF_SECURITY_LIMITS.maxTotalTextItems,
      maxCharsPerPage: PDF_SECURITY_LIMITS.maxCharsPerPage,
      maxExtractedChars,
      maxSlides,
      maxAggregateSlidesBytes: PDF_SECURITY_LIMITS.maxAggregateSlidesBytes,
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

/**
 * Main-thread PDF Worker Manager with bounded single-active-worker FIFO queue,
 * Zod-validated versioned protocol, and cooperative CANCEL -> grace -> terminate.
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
  if (
    activeWorkerCount >= PDF_SECURITY_LIMITS.maxConcurrentWorkers &&
    jobQueue.length >= PDF_SECURITY_LIMITS.maxWorkerQueueSize
  ) {
    return Promise.resolve({
      ok: false,
      reason: `PDF import queue is full (max ${PDF_SECURITY_LIMITS.maxWorkerQueueSize} queued). Wait for an active conversion to finish.`,
    });
  }

  const jobId = nextJobId();
  return new Promise<ExtractPdfResult>((resolve) => {
    const entry: QueuedJob = {
      jobId,
      options,
      resolve,
      removeAbortListener: () => undefined,
      cancelled: false,
    };

    if (options.signal) {
      const onQueuedAbort = () => {
        entry.cancelled = true;
        const idx = jobQueue.indexOf(entry);
        if (idx >= 0) {
          jobQueue.splice(idx, 1);
          entry.removeAbortListener();
          entry.resolve({
            ok: false,
            canceled: true,
            reason: 'Conversion canceled.',
          });
        }
      };
      options.signal.addEventListener('abort', onQueuedAbort, { once: true });
      entry.removeAbortListener = () => {
        options.signal?.removeEventListener('abort', onQueuedAbort);
      };
    }

    jobQueue.push(entry);
    pumpQueue();
  });
}
