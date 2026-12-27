import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import {
  runStreamingPdfExtraction,
  type StreamLoadingTaskLike,
} from './streamExtract';
import { WEB_PDF_BUDGET } from './webMemoryBudget';
import type { PdfWorkerMessage, PdfWorkerRequest } from './workerProtocol';

interface PdfJsWorkerModuleLike {
  GlobalWorkerOptions: { workerSrc: string };
  PDFDataRangeTransport?: new (
    length: number,
    initialData: Uint8Array | null,
    progressiveDone?: boolean,
  ) => {
    onDataRange(begin: number, chunk: Uint8Array | null): void;
    requestDataRange(begin: number, end: number): void;
    abort(): void;
  };
  getDocument(params: Record<string, unknown>): StreamLoadingTaskLike;
}

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<PdfWorkerRequest>) => void) | null;
  postMessage(message: PdfWorkerMessage): void;
};

let pdfjsPromise: Promise<PdfJsWorkerModuleLike> | null = null;
const activeJobs = new Map<string, AbortController>();

function loadPdfJsInWorker(): Promise<PdfJsWorkerModuleLike> {
  if (pdfjsPromise) {
    return pdfjsPromise;
  }
  const pending = (async () => {
    // External relative ESM import resolved at runtime from /pdfjs/pdf.min.mjs
    // (keeps pdf.min.mjs separate from process-worker.mjs).
    // @ts-expect-error -- runtime-served same-origin module in public/pdfjs/
    const mod = (await import('./pdf.min.mjs')) as unknown as PdfJsWorkerModuleLike;
    mod.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;
    return mod;
  })().catch((err: unknown) => {
    // Reset cached promise on every failure path so retries recover without reload.
    pdfjsPromise = null;
    throw err;
  });
  pdfjsPromise = pending;
  return pending;
}

function createBlobRangeOptions(pdfjs: PdfJsWorkerModuleLike, blob: Blob) {
  const RangeCtor = pdfjs.PDFDataRangeTransport;
  if (!RangeCtor) {
    throw new Error('PDF.js runtime is missing PDFDataRangeTransport.');
  }

  let aborted = false;

  class BlobRangeTransport extends RangeCtor {
    constructor() {
      super(blob.size, null, false);
    }

    override requestDataRange(begin: number, end: number): void {
      if (aborted) return;
      const safeBegin = Math.max(0, Math.min(blob.size, begin));
      const safeEnd = Math.max(safeBegin, Math.min(blob.size, end));
      void blob
        .slice(safeBegin, safeEnd)
        .arrayBuffer()
        .then((buf) => {
          if (aborted) return;
          this.onDataRange(safeBegin, new Uint8Array(buf));
        })
        .catch(() => {
          if (aborted) return;
          this.onDataRange(safeBegin, null);
        });
    }

    override abort(): void {
      aborted = true;
    }
  }

  const transport = new BlobRangeTransport();
  return {
    params: {
      length: blob.size,
      range: transport,
      rangeChunkSize: WEB_PDF_BUDGET.rangeChunkBytes,
      verbosity: 0,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
      useWorkerFetch: false,
      disableRange: false,
      disableStream: true,
      disableAutoFetch: true,
      stopAtErrors: false,
      maxImageSize: PDF_SECURITY_LIMITS.maxBitmapPixels,
    },
    abortRange: () => {
      aborted = true;
      transport.abort();
    },
  };
}

function post(msg: PdfWorkerMessage): void {
  workerScope.postMessage(msg);
}

workerScope.onmessage = (event: MessageEvent<PdfWorkerRequest>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') {
    return;
  }

  if (data.type === 'CANCEL') {
    const controller = activeJobs.get(data.jobId);
    controller?.abort();
    return;
  }

  if (data.type !== 'START') {
    return;
  }

  const controller = new AbortController();
  activeJobs.set(data.jobId, controller);

  void (async () => {
    try {
      const pdfjs = await loadPdfJsInWorker();
      if (controller.signal.aborted) {
        post({ type: 'CANCELED', jobId: data.jobId, reason: 'Conversion canceled.' });
        return;
      }

      const range = createBlobRangeOptions(pdfjs, data.file);
      const loadingTask = pdfjs.getDocument(range.params);

      const result = await runStreamingPdfExtraction({
        documentId: data.documentId,
        loadingTask,
        abortRange: range.abortRange,
        maxPages: data.maxPages,
        maxTextItemsPerPage: data.maxTextItemsPerPage,
        maxExtractedChars: data.maxExtractedChars,
        maxSlides: data.maxSlides,
        renderTimeoutMs: data.renderTimeoutMs,
        totalProcessingTimeoutMs: data.totalProcessingTimeoutMs,
        signal: controller.signal,
        onProgress: (page, total) => {
          post({
            type: 'PROGRESS',
            jobId: data.jobId,
            page,
            total,
            phase: 'converting',
          });
        },
      });

      if (!result.ok) {
        if (result.canceled) {
          post({ type: 'CANCELED', jobId: data.jobId, reason: result.reason });
        } else {
          post({ type: 'ERROR', jobId: data.jobId, message: result.reason });
        }
        return;
      }

      post({
        type: 'COMPLETE',
        jobId: data.jobId,
        pageCount: result.pageCount,
        truncated: result.truncated,
        truncationReason: result.truncationReason,
        slides: result.slides,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        post({ type: 'CANCELED', jobId: data.jobId, reason: 'Conversion canceled.' });
        return;
      }
      post({
        type: 'ERROR',
        jobId: data.jobId,
        message: err instanceof Error ? err.message : 'PDF worker failed unexpectedly.',
      });
    } finally {
      activeJobs.delete(data.jobId);
    }
  })();
};
