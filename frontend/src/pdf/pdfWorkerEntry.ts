import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import {
  runStreamingPdfExtraction,
  type StreamLoadingTaskLike,
} from './streamExtract';
import { WEB_PDF_BUDGET } from './webMemoryBudget';
import {
  PDF_WORKER_PROTOCOL_VERSION,
  parsePdfWorkerRequest,
  type PdfWorkerMessage,
} from './workerProtocol';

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
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: PdfWorkerMessage): void;
  pdfjsWorker?: { WorkerMessageHandler?: unknown };
};

// Capture native postMessage once so internal PDF.js worker bootstrap cannot hijack or break it.
const rawPostMessage = workerScope.postMessage.bind(workerScope);

let pdfjsPromise: Promise<PdfJsWorkerModuleLike> | null = null;
const activeJobs = new Map<string, AbortController>();

async function ensurePdfJsWorkerHandlerLoaded(): Promise<void> {
  if (workerScope.pdfjsWorker?.WorkerMessageHandler) {
    return;
  }
  // pdf.worker.min.mjs auto-calls WorkerMessageHandler.initializeFromPort(self) on module
  // evaluation when window is undefined and typeof self.postMessage === 'function'.
  // That leaks { sourceName: 'worker', targetName: 'main', action: 'ready' } onto the outer
  // worker channel and attaches a listener to self. Temporarily shadowing postMessage during
  // this import suppresses self-binding while preserving globalThis.pdfjsWorker so pdf.min.mjs
  // runs cleanly over its internal LoopbackPort inside this single dedicated worker thread.
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, 'postMessage');
  const prevDesc = hadOwn ? Object.getOwnPropertyDescriptor(globalThis, 'postMessage') : undefined;
  let shadowed = false;
  try {
    Object.defineProperty(globalThis, 'postMessage', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    shadowed = true;
  } catch {
    shadowed = false;
  }
  try {
    // @ts-expect-error -- runtime-served same-origin module in public/pdfjs/
    const workerMod = (await import('./pdf.worker.min.mjs')) as {
      WorkerMessageHandler?: unknown;
    };
    if (!workerScope.pdfjsWorker?.WorkerMessageHandler && workerMod?.WorkerMessageHandler) {
      workerScope.pdfjsWorker = { WorkerMessageHandler: workerMod.WorkerMessageHandler };
    }
  } finally {
    if (shadowed) {
      if (hadOwn && prevDesc) {
        Object.defineProperty(globalThis, 'postMessage', prevDesc);
      } else {
        delete (globalThis as { postMessage?: unknown }).postMessage;
      }
    }
  }
}

function loadPdfJsInWorker(): Promise<PdfJsWorkerModuleLike> {
  if (pdfjsPromise) {
    return pdfjsPromise;
  }
  const pending = (async () => {
    await ensurePdfJsWorkerHandlerLoaded();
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
      enableScripting: false,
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
  rawPostMessage(msg);
}

workerScope.onmessage = (event: MessageEvent<unknown>) => {
  const parsed = parsePdfWorkerRequest(event.data);
  if (!parsed.ok) {
    const rawObj =
      event.data && typeof event.data === 'object'
        ? (event.data as Record<string, unknown>)
        : null;
    const rawJobId =
      rawObj && typeof rawObj.jobId === 'string' && rawObj.jobId.length > 0
        ? rawObj.jobId.slice(0, 160)
        : 'unknown';
    post({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'ERROR',
      jobId: rawJobId,
      code: 'INVALID_REQUEST',
      message: parsed.error,
    });
    return;
  }

  const data = parsed.data;

  if (data.type === 'CANCEL') {
    const controller = activeJobs.get(data.jobId);
    controller?.abort();
    return;
  }

  if (activeJobs.size > 0) {
    post({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'ERROR',
      jobId: data.jobId,
      code: 'WORKER_BUSY',
      message: 'PDF processing worker is already running another job.',
    });
    return;
  }

  const controller = new AbortController();
  activeJobs.set(data.jobId, controller);

  void (async () => {
    try {
      const pdfjs = await loadPdfJsInWorker();
      if (controller.signal.aborted) {
        post({
          protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
          type: 'CANCELED',
          jobId: data.jobId,
          reason: 'Conversion canceled.',
        });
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
        maxTotalTextItems: data.maxTotalTextItems,
        maxCharsPerPage: data.maxCharsPerPage,
        maxExtractedChars: data.maxExtractedChars,
        maxSlides: data.maxSlides,
        maxAggregateSlidesBytes: data.maxAggregateSlidesBytes,
        renderTimeoutMs: data.renderTimeoutMs,
        totalProcessingTimeoutMs: data.totalProcessingTimeoutMs,
        signal: controller.signal,
        onProgress: (page, total) => {
          post({
            protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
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
          post({
            protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
            type: 'CANCELED',
            jobId: data.jobId,
            reason: result.reason,
          });
        } else {
          post({
            protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
            type: 'ERROR',
            jobId: data.jobId,
            code: result.errorCode ?? 'PARSE_ERROR',
            message: result.reason,
          });
        }
        return;
      }

      post({
        protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
        type: 'COMPLETE',
        jobId: data.jobId,
        pageCount: result.pageCount,
        truncated: result.truncated,
        ...(result.truncationKind ? { truncationKind: result.truncationKind } : {}),
        ...(result.truncationReason ? { truncationReason: result.truncationReason } : {}),
        slides: result.slides,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        post({
          protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
          type: 'CANCELED',
          jobId: data.jobId,
          reason: 'Conversion canceled.',
        });
        return;
      }
      post({
        protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
        type: 'ERROR',
        jobId: data.jobId,
        code: 'WORKER_CRASH',
        message: err instanceof Error ? err.message : 'PDF worker failed unexpectedly.',
      });
    } finally {
      activeJobs.delete(data.jobId);
    }
  })();
};
