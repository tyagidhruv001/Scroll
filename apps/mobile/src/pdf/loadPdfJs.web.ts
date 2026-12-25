import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import type { PdfJsTextContentLike } from './pdfjsAdapter';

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

export interface PdfJsModuleLike {
  AnnotationMode?: {
    DISABLE: number;
  };
  getDocument(params: Record<string, unknown>): PdfJsLoadingTaskLike;
}

declare global {
  var __scrollPdfJs: PdfJsModuleLike | undefined;
}

let loaderPromise: Promise<PdfJsModuleLike> | null = null;

/**
 * Shared untrusted-PDF hardening flags for vendored `pdfjs-dist@6.5.438`.
 * - No `pdf.sandbox.mjs` (PDF JS actions disabled)
 * - No XFA forms, no system fonts, no WASM, no remote fetches
 * - Bitmap pixel ceiling enforced via `PDF_SECURITY_LIMITS.maxBitmapPixels`
 */
export function buildSafeDocumentOptions(bytes: ArrayBuffer): Record<string, unknown> {
  return {
    data: new Uint8Array(bytes.slice(0)),
    verbosity: 0,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    useWorkerFetch: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    stopAtErrors: false,
    maxImageSize: PDF_SECURITY_LIMITS.maxBitmapPixels,
  };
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
 * Lazily loads vendored `/pdfjs/loader.mjs` once (same-origin, zero CDN, zero `unsafe-eval`).
 * Strictly `.web.ts` — never imported on Android or iOS.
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

  loaderPromise = withTimeout(
    new Promise<PdfJsModuleLike>((resolve, reject) => {
      const existing = document.getElementById(LOADER_SCRIPT_ID);
      if (existing) {
        existing.remove();
      }
      const script = document.createElement('script');
      script.id = LOADER_SCRIPT_ID;
      script.type = 'module';
      script.src = `${window.location.origin}/pdfjs/loader.mjs`;
      script.onload = () => {
        if (globalThis.__scrollPdfJs) {
          resolve(globalThis.__scrollPdfJs);
        } else {
          script.remove();
          loaderPromise = null;
          reject(new Error('PDF.js loader finished without initializing module.'));
        }
      };
      script.onerror = () => {
        script.remove();
        loaderPromise = null;
        reject(new Error('Failed to load local PDF.js worker runtime (/pdfjs/loader.mjs).'));
      };
      document.head.appendChild(script);
    }),
    LOADER_TIMEOUT_MS,
    'Loading PDF.js worker',
  );

  return loaderPromise;
}
