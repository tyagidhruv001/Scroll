import {
  SLIDE_EXTRACTION_VERSION,
  SLIDE_LAYOUT_VERSION,
  SlideSchema,
  type Slide,
} from '@scroll/contracts';
import { createStreamingReflow } from '@scroll/reel-core';
import {
  convertPdfJsTextContentToPage,
  isPdfJsTextItem,
  type PdfJsTextContentLike,
  type PdfJsTextStyleLike,
} from './pdfjsAdapter';

const DOC_CLEANUP_INTERVAL = 10;
const MAX_SINGLE_PAGE_CHARS = 250_000;

export class StreamAbortError extends Error {
  constructor(message = 'Operation canceled.') {
    super(message);
    this.name = 'StreamAbortError';
  }
}

export class StreamTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamTimeoutError';
  }
}

export interface StreamReaderLike {
  read(): Promise<{ value?: unknown; done: boolean }>;
  cancel(reason?: unknown): Promise<unknown>;
}

export interface StreamPageLike {
  getViewport(params: { scale: number }): {
    width: number;
    height: number;
    transform?: readonly number[];
  };
  streamTextContent?(params?: {
    includeMarkedContent?: boolean;
    disableNormalization?: boolean;
  }): { getReader(): StreamReaderLike };
  getTextContent(): Promise<PdfJsTextContentLike>;
  cleanup?(resetStats?: boolean): boolean;
}

export interface StreamDocLike {
  numPages: number;
  getPage(pageNumber: number): Promise<StreamPageLike>;
  cleanup?(keepLoadedFonts?: boolean): Promise<unknown>;
}

export interface StreamLoadingTaskLike {
  promise: Promise<StreamDocLike>;
  destroy(): Promise<void>;
}

export type TruncationReasonKind =
  | 'pages'
  | 'text-items'
  | 'page-chars'
  | 'char-budget'
  | 'slides'
  | 'timeout';

export interface StreamingExtractionResult {
  ok: true;
  pageCount: number;
  truncated: boolean;
  truncationKind?: TruncationReasonKind;
  truncationReason?: string;
  slides: Slide[];
}

export interface StreamingExtractionFailure {
  ok: false;
  reason: string;
  canceled?: boolean;
}

/**
 * Races an async PDF.js step against both AbortSignal AND a timeout, invoking `onCancelOrTimeout`
 * on EITHER failure so underlying PDF.js work/readers are actively torn down (F03).
 */
export function raceWithTeardown<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  ms: number,
  label: string,
  onCancelOrTimeout: () => void,
): Promise<T> {
  if (signal?.aborted) {
    onCancelOrTimeout();
    return Promise.reject(new StreamAbortError());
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
      onCancelOrTimeout();
      reject(new StreamTimeoutError(`${label} timed out.`));
    }, ms);
    const onAbort = signal
      ? () => {
          if (settled) return;
          settled = true;
          cleanup();
          onCancelOrTimeout();
          reject(new StreamAbortError());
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
 * Incrementally consumes `page.streamTextContent()` chunk by chunk (F01),
 * canceling the underlying PDF.js stream immediately when `maxTextItems` or
 * `maxPageChars` is reached instead of materializing an unbounded array first.
 */
async function readPageTextContentStreaming(params: {
  page: StreamPageLike;
  pageNum: number;
  maxTextItems: number;
  maxPageChars: number;
  remainingDocChars: number;
  signal?: AbortSignal;
  timeoutMs: () => number;
  onTeardown: () => void;
}): Promise<{
  textContent: PdfJsTextContentLike;
  truncatedKind?: 'text-items' | 'page-chars' | 'char-budget';
}> {
  const {
    page,
    pageNum,
    maxTextItems,
    maxPageChars,
    remainingDocChars,
    signal,
    timeoutMs,
    onTeardown,
  } = params;

  const charLimit = Math.max(0, Math.min(maxPageChars, remainingDocChars));
  if (typeof page.streamTextContent !== 'function') {
    const fallback = await raceWithTeardown(
      page.getTextContent(),
      signal,
      timeoutMs(),
      `Extracting text on page ${pageNum}`,
      onTeardown,
    );
    return { textContent: fallback };
  }

  const reader = page
    .streamTextContent({ includeMarkedContent: false })
    .getReader();
  const items: unknown[] = [];
  const styles: Record<string, PdfJsTextStyleLike | undefined> = Object.create(null);
  let chars = 0;
  let truncatedKind: 'text-items' | 'page-chars' | 'char-budget' | undefined;
  let cancelled = false;

  const cancelReader = async () => {
    if (cancelled) return;
    cancelled = true;
    await reader.cancel().catch(() => undefined);
  };

  try {
    for (;;) {
      const { value, done } = await raceWithTeardown(
        reader.read(),
        signal,
        timeoutMs(),
        `Streaming text on page ${pageNum}`,
        () => {
          void cancelReader();
          onTeardown();
        },
      );
      if (done) {
        break;
      }
      if (!value || typeof value !== 'object') {
        continue;
      }
      const chunk = value as {
        items?: readonly unknown[];
        styles?: Record<string, PdfJsTextStyleLike | undefined>;
      };
      if (chunk.styles) {
        Object.assign(styles, chunk.styles);
      }
      const chunkItems = chunk.items ?? [];
      for (let i = 0; i < chunkItems.length; i += 1) {
        if (items.length >= maxTextItems) {
          truncatedKind = 'text-items';
          await cancelReader();
          return { textContent: { items, styles }, truncatedKind };
        }
        const candidate = chunkItems[i];
        if (!isPdfJsTextItem(candidate)) {
          continue;
        }
        const len = candidate.str.length;
        if (len === 0) {
          continue;
        }
        if (chars + len > charLimit) {
          truncatedKind =
            remainingDocChars <= maxPageChars ? 'char-budget' : 'page-chars';
          if (chars < charLimit) {
            items.push({ ...candidate, str: candidate.str.slice(0, charLimit - chars) });
            chars = charLimit;
          }
          await cancelReader();
          return { textContent: { items, styles }, truncatedKind };
        }
        items.push(candidate);
        chars += len;
      }
    }
    return { textContent: { items, styles }, truncatedKind };
  } finally {
    if (!cancelled) {
      await cancelReader();
    }
  }
}

/**
 * Pure-TS streaming extraction pipeline executed inside the dedicated PDF Processing Worker
 * (and directly unit-testable in Node/Vitest without a browser).
 */
export async function runStreamingPdfExtraction(params: {
  documentId: string;
  loadingTask: StreamLoadingTaskLike;
  abortRange: () => void;
  maxPages: number;
  maxTextItemsPerPage: number;
  maxExtractedChars: number;
  maxSlides: number;
  renderTimeoutMs: number;
  totalProcessingTimeoutMs: number;
  signal?: AbortSignal;
  onProgress?: (page: number, total: number) => void;
  yieldBetweenPages?: () => Promise<void>;
}): Promise<StreamingExtractionResult | StreamingExtractionFailure> {
  const {
    documentId,
    loadingTask,
    abortRange,
    maxPages,
    maxTextItemsPerPage,
    maxExtractedChars,
    maxSlides,
    renderTimeoutMs,
    totalProcessingTimeoutMs,
    signal,
    onProgress,
    yieldBetweenPages,
  } = params;

  const startedAt = Date.now();
  const remainingOpTimeoutMs = () =>
    Math.max(
      1,
      Math.min(renderTimeoutMs, totalProcessingTimeoutMs - (Date.now() - startedAt)),
    );

  let pdfDoc: StreamDocLike | null = null;
  let taskDestroyed = false;

  const teardown = () => {
    abortRange();
    if (!taskDestroyed && typeof loadingTask.destroy === 'function') {
      taskDestroyed = true;
      void loadingTask.destroy().catch(() => undefined);
    }
  };

  try {
    pdfDoc = await raceWithTeardown(
      loadingTask.promise,
      signal,
      remainingOpTimeoutMs(),
      'Opening PDF',
      teardown,
    );

    const totalDocPages = Math.max(0, pdfDoc.numPages);
    if (totalDocPages === 0) {
      return { ok: false, reason: 'PDF has zero readable pages.' };
    }

    const pagesToExtract = Math.min(totalDocPages, maxPages);
    let truncated = totalDocPages > maxPages;
    let truncationKind: TruncationReasonKind | undefined = truncated ? 'pages' : undefined;
    let truncationReason = truncated
      ? `Stopped at ${maxPages}-page processing cap.`
      : undefined;

    const markTruncated = (kind: TruncationReasonKind, reason: string) => {
      truncated = true;
      if (!truncationKind) {
        truncationKind = kind;
        truncationReason = reason;
      }
    };

    const reflow = createStreamingReflow({
      documentId,
      stripHeadersFooters: true,
      repairHyphenation: true,
    });

    const slides: Slide[] = [];
    let totalExtractedChars = 0;
    const pushSlides = (batch: ReturnType<typeof reflow.pushPage>) => {
      for (const rawSlide of batch) {
        if (slides.length >= maxSlides) {
          markTruncated('slides', `Stopped at ${maxSlides}-slide limit.`);
          return false;
        }
        slides.push(
          SlideSchema.parse({
            ...rawSlide,
            extractionVersion: SLIDE_EXTRACTION_VERSION,
            layoutVersion: SLIDE_LAYOUT_VERSION,
          }),
        );
      }
      return true;
    };

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum += 1) {
      if (signal?.aborted) {
        teardown();
        return { ok: false, canceled: true, reason: 'Conversion canceled.' };
      }

      const remainingChars = maxExtractedChars - totalExtractedChars;
      if (remainingChars <= 0) {
        pushSlides(reflow.flush());
        markTruncated(
          'char-budget',
          `Stopped at ${maxExtractedChars.toLocaleString()}-character document budget.`,
        );
        break;
      }

      if (Date.now() - startedAt > totalProcessingTimeoutMs) {
        teardown();
        pushSlides(reflow.flush());
        if (slides.length > 0) {
          markTruncated(
            'timeout',
            `Stopped at ${Math.round(totalProcessingTimeoutMs / 1000)}s timeout (${slides.length} slides saved).`,
          );
          break;
        }
        return {
          ok: false,
          reason: `PDF extraction exceeded the ${Math.round(totalProcessingTimeoutMs / 1000)}s safety timeout.`,
        };
      }

      onProgress?.(pageNum, pagesToExtract);

      const page = await raceWithTeardown(
        pdfDoc.getPage(pageNum),
        signal,
        remainingOpTimeoutMs(),
        `Reading page ${pageNum}`,
        teardown,
      );

      try {
        const viewport = page.getViewport({ scale: 1 });
        const streamed = await readPageTextContentStreaming({
          page,
          pageNum,
          maxTextItems: maxTextItemsPerPage,
          maxPageChars: MAX_SINGLE_PAGE_CHARS,
          remainingDocChars: remainingChars,
          signal,
          timeoutMs: remainingOpTimeoutMs,
          onTeardown: teardown,
        });

        const rawPage = convertPdfJsTextContentToPage({
          pageIndex: pageNum - 1,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          viewportTransform: viewport.transform,
          textContent: streamed.textContent,
          maxTextItems: maxTextItemsPerPage,
          maxPageChars: Math.min(MAX_SINGLE_PAGE_CHARS, remainingChars),
        });

        let pageChars = 0;
        for (const block of rawPage.blocks) {
          pageChars += block.text.length;
        }
        totalExtractedChars += Math.min(pageChars, remainingChars);

        const pageSlides = reflow.pushPage(rawPage);
        pushSlides(pageSlides);

        if (streamed.truncatedKind === 'text-items') {
          markTruncated(
            'text-items',
            `Truncated page ${pageNum} at ${maxTextItemsPerPage.toLocaleString()} text items.`,
          );
        } else if (streamed.truncatedKind === 'page-chars') {
          markTruncated(
            'page-chars',
            `Truncated page ${pageNum} at ${MAX_SINGLE_PAGE_CHARS.toLocaleString()}-character page cap.`,
          );
        } else if (streamed.truncatedKind === 'char-budget') {
          pushSlides(reflow.flush());
          markTruncated(
            'char-budget',
            `Stopped at ${maxExtractedChars.toLocaleString()}-character document budget.`,
          );
          break;
        }
      } finally {
        page.cleanup?.(true);
      }

      if (slides.length >= maxSlides) {
        break;
      }

      if (pageNum % DOC_CLEANUP_INTERVAL === 0 && typeof pdfDoc.cleanup === 'function') {
        await pdfDoc.cleanup().catch(() => undefined);
      }

      if (yieldBetweenPages) {
        await yieldBetweenPages();
      }
    }

    if (slides.length < maxSlides) {
      pushSlides(reflow.flush());
    }

    if (slides.length === 0) {
      return {
        ok: false,
        reason:
          'No selectable text found. Scanned/image-only PDFs need OCR (not supported yet).',
      };
    }

    return {
      ok: true,
      pageCount: totalDocPages,
      truncated,
      truncationKind,
      truncationReason,
      slides,
    };
  } catch (err: unknown) {
    if (err instanceof StreamAbortError || signal?.aborted) {
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }
    const message =
      err instanceof Error ? err.message : 'Unable to parse PDF inside processing worker.';
    if (/password/i.test(message)) {
      return {
        ok: false,
        reason: 'Password-protected PDFs are not supported yet.',
      };
    }
    return { ok: false, reason: message };
  } finally {
    abortRange();
    if (pdfDoc && typeof pdfDoc.cleanup === 'function') {
      await pdfDoc.cleanup().catch(() => undefined);
    }
    if (!taskDestroyed && typeof loadingTask.destroy === 'function') {
      taskDestroyed = true;
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}
