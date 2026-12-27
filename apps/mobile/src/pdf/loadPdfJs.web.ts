import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import type { PdfJsTextContentLike } from './pdfjsAdapter';
import { WEB_PDF_BUDGET } from './webMemoryBudget';

const LOADER_TIMEOUT_MS = 15_000;
const LOADER_SCRIPT_ID = 'scroll-pdfjs-loader';

export interface PdfJsViewportLike {
  width: number;
  height: number;
}

export interface PdfJsRenderTaskLike {
  promise: Promise<void>;
  cancel(): void;
}

export interface PdfJsPageLike {
  getViewport(params: { scale: number }): PdfJsViewportLike;
  getTextContent(): Promise<PdfJsTextContentLike>;
  render(params: {
    canvas: HTMLCanvasElement;
    viewport: PdfJsViewportLike;
    annotationMode?: number;
  }): PdfJsRenderTaskLike;
  cleanup?(resetStats?: boolean): boolean;
}

export interface PdfJsDocLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPageLike>;
  cleanup?(keepLoadedFonts?: boolean): Promise<unknown>;
}

export interface PdfJsLoadingTaskLike {
  promise: Promise<PdfJsDocLike>;
  destroy(): Promise<void>;
}

export interface PdfJsRangeTransportInstance {
  onDataRange(begin: number, chunk: Uint8Array | null): void;
  requestDataRange(begin: number, end: number): void;
  abort(): void;
}

export type PdfJsRangeTransportCtor = new (
  length: number,
  initialData: Uint8Array | null,
  progressiveDone?: boolean,
) => PdfJsRangeTransportInstance;

export interface PdfJsModuleLike {
  AnnotationMode?: {
    DISABLE: number;
  };
  PDFDataRangeTransport?: PdfJsRangeTransportCtor;
  getDocument(params: Record<string, unknown>): PdfJsLoadingTaskLike;
}

declare global {
  var __scrollPdfJs: PdfJsModuleLike | undefined;
}

let loaderPromise: Promise<PdfJsModuleLike> | null = null;

/**
 * Builds untrusted-PDF hardened `getDocument()` options backed by a lazy
 * `PDFDataRangeTransport` reading `Blob.slice(begin, end)` chunks (64 KB default).
 * Eliminates full-file `ArrayBuffer` loads and duplicate `bytes.slice(0)` copies.
 */
export function createRangeDocumentOptions(
  pdfjs: PdfJsModuleLike,
  blob: Blob,
): { params: Record<string, unknown>; abortRange: () => void } {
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
      // Note: PDF.js `maxImageSize` enforces total pixel area only; independent
      // width/height caps are enforced via `isValidBitmapDimensions()` before canvas render.
      maxImageSize: PDF_SECURITY_LIMITS.maxBitmapPixels,
    },
    abortRange: () => {
      aborted = true;
      transport.abort();
    },
  };
}

export class AbortError extends Error {
  constructor(message = 'Operation canceled.') {
    super(message);
    this.name = 'AbortError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Races an async PDF.js operation against both a timeout AND an AbortSignal so
 * clicking Cancel rejects immediately instead of waiting for the active call.
 */
export function raceWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  ms: number,
  label: string,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new AbortError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`${label} timed out.`));
    }, ms);
    const onAbort = signal
      ? () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new AbortError());
        }
      : null;

    if (signal && onAbort) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

/**
 * Lazily loads vendored `/pdfjs/loader.mjs` once (same-origin, zero CDN, zero `unsafe-eval`).
 * Clears `loaderPromise` and removes the script tag on ANY failure (including timeout)
 * so subsequent retry attempts work cleanly without a full page reload.
 */
export function loadPdfJs(): Promise<PdfJsModuleLike> {
  if (globalThis.__scrollPdfJs) {
    return Promise.resolve(globalThis.__scrollPdfJs);
  }
  if (loaderPromise) {
    return loaderPromise;
  }
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.reject(new Error('PDF.js web loader requires a browser environment.'));
  }

  let scriptEl: HTMLScriptElement | null = null;
  const pending = withTimeout(
    new Promise<PdfJsModuleLike>((resolve, reject) => {
      const existing = document.getElementById(LOADER_SCRIPT_ID);
      if (existing) {
        existing.remove();
      }
      const script = document.createElement('script');
      scriptEl = script;
      script.id = LOADER_SCRIPT_ID;
      script.type = 'module';
      script.src = `${window.location.origin}/pdfjs/loader.mjs`;
      script.onload = () => {
        if (globalThis.__scrollPdfJs) {
          resolve(globalThis.__scrollPdfJs);
        } else {
          reject(new Error('PDF.js loader finished without initializing module.'));
        }
      };
      script.onerror = () => {
        reject(new Error('Failed to load local PDF.js worker runtime (/pdfjs/loader.mjs).'));
      };
      document.head.appendChild(script);
    }),
    LOADER_TIMEOUT_MS,
    'Loading PDF.js worker',
  ).catch((err: unknown) => {
    // Reset cached promise on EVERY failure path (timeout, onerror, missing export).
    loaderPromise = null;
    scriptEl?.remove();
    throw err;
  });

  loaderPromise = pending;
  return pending;
}
