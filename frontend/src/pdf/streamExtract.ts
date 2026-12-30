import {
  PDF_SECURITY_LIMITS,
  SLIDE_EXTRACTION_VERSION,
  SLIDE_LAYOUT_VERSION,
  SlideSchema,
  estimateSlideByteSize,
  type Slide,
} from '@scroll/contracts';
import {
  createStreamingReflow,
  reflowPagesWithAudit,
  sliceUtf16Safe,
  type RawPageInput,
  type ReelSlideOutput,
} from '@scroll/reel-core';
import {
  convertPdfJsTextContentToPage,
  isPdfJsTextItem,
  type PdfJsTextContentLike,
  type PdfJsTextStyleLike,
} from './pdfjsAdapter';
import type { TruncationReasonKind } from './workerProtocol';

export type { TruncationReasonKind };

const DOC_CLEANUP_INTERVAL = 10;
const MAX_STYLES_ENTRIES = 512;
/** Buffer compact RawPageInput[] up to ~1M chars for document-wide median font & boilerplate scoring. */
const HYBRID_REFLOW_CHAR_BUDGET = 1_000_000;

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
  errorCode?: string;
  reason: string;
  canceled?: boolean;
}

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

function mergeStylesBounded(
  target: Record<string, PdfJsTextStyleLike | undefined>,
  source: Record<string, PdfJsTextStyleLike | undefined> | undefined,
  state: { count: number },
): void {
  if (!source || state.count >= MAX_STYLES_ENTRIES) {
    return;
  }
  for (const key of Object.keys(source)) {
    if (key in target) continue;
    if (state.count >= MAX_STYLES_ENTRIES) break;
    target[key] = source[key];
    state.count += 1;
  }
}

function applyTextItemAndCharLimits(params: {
  sourceItems: readonly unknown[];
  sourceStyles?: Record<string, PdfJsTextStyleLike | undefined>;
  outItems: unknown[];
  outStyles: Record<string, PdfJsTextStyleLike | undefined>;
  styleState: { count: number };
  state: { chars: number };
  maxPageItems: number;
  remainingDocItems: number;
  maxPageChars: number;
  remainingDocChars: number;
}): TruncationReasonKind | undefined {
  const {
    sourceItems,
    sourceStyles,
    outItems,
    outStyles,
    styleState,
    state,
    maxPageItems,
    remainingDocItems,
    maxPageChars,
    remainingDocChars,
  } = params;

  mergeStylesBounded(outStyles, sourceStyles, styleState);

  const itemLimit = Math.max(0, Math.min(maxPageItems, remainingDocItems));
  const charLimit = Math.max(0, Math.min(maxPageChars, remainingDocChars));

  for (let i = 0; i < sourceItems.length; i += 1) {
    if (outItems.length >= itemLimit) {
      return remainingDocItems <= maxPageItems ? 'total-text-items' : 'text-items';
    }
    const candidate = sourceItems[i];
    if (!isPdfJsTextItem(candidate)) {
      continue;
    }
    const len = candidate.str.length;
    if (len === 0) {
      continue;
    }
    if (state.chars + len > charLimit) {
      if (state.chars < charLimit) {
        const clipped = sliceUtf16Safe(candidate.str, charLimit - state.chars);
        if (clipped.length > 0) {
          outItems.push({ ...candidate, str: clipped });
          state.chars += clipped.length;
        }
      }
      return remainingDocChars <= maxPageChars ? 'char-budget' : 'page-chars';
    }
    outItems.push(candidate);
    state.chars += len;
  }
  return undefined;
}

async function readPageTextContentBounded(params: {
  page: StreamPageLike;
  pageNum: number;
  maxTextItems: number;
  remainingDocItems: number;
  maxPageChars: number;
  remainingDocChars: number;
  signal?: AbortSignal;
  timeoutMs: () => number;
  onTeardown: () => void;
}): Promise<{
  textContent: PdfJsTextContentLike;
  inspectedItems: number;
  inspectedChars: number;
  truncatedKind?: TruncationReasonKind;
}> {
  const {
    page,
    pageNum,
    maxTextItems,
    remainingDocItems,
    maxPageChars,
    remainingDocChars,
    signal,
    timeoutMs,
    onTeardown,
  } = params;

  const items: unknown[] = [];
  const styles: Record<string, PdfJsTextStyleLike | undefined> = Object.create(null);
  const styleState = { count: 0 };
  const charState = { chars: 0 };

  if (typeof page.streamTextContent !== 'function') {
    const fallback = await raceWithTeardown(
      page.getTextContent(),
      signal,
      timeoutMs(),
      `Extracting text on page ${pageNum}`,
      onTeardown,
    );
    const truncatedKind = applyTextItemAndCharLimits({
      sourceItems: fallback.items,
      sourceStyles: fallback.styles,
      outItems: items,
      outStyles: styles,
      styleState,
      state: charState,
      maxPageItems: maxTextItems,
      remainingDocItems,
      maxPageChars,
      remainingDocChars,
    });
    return {
      textContent: { items, styles },
      inspectedItems: items.length,
      inspectedChars: charState.chars,
      truncatedKind,
    };
  }

  const reader = page
    .streamTextContent({ includeMarkedContent: false })
    .getReader();
  let truncatedKind: TruncationReasonKind | undefined;
  let cancelled = false;

  const cancelReader = async () => {
    if (cancelled) return;
    cancelled = true;
    // pdfjs-dist v6.x sendWithStream asserts cancel reason is an Error instance.
    const cancelReason = new StreamAbortError('Stream extraction stopped.');
    await Promise.race([
      Promise.resolve()
        .then(() => reader.cancel(cancelReason))
        .catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 500)),
    ]);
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
      const hitLimit = applyTextItemAndCharLimits({
        sourceItems: chunk.items ?? [],
        sourceStyles: chunk.styles,
        outItems: items,
        outStyles: styles,
        styleState,
        state: charState,
        maxPageItems: maxTextItems,
        remainingDocItems,
        maxPageChars,
        remainingDocChars,
      });
      if (hitLimit) {
        truncatedKind = hitLimit;
        await cancelReader();
        break;
      }
    }
    return {
      textContent: { items, styles },
      inspectedItems: items.length,
      inspectedChars: charState.chars,
      truncatedKind,
    };
  } finally {
    if (!cancelled) {
      await cancelReader();
    }
  }
}

export async function runStreamingPdfExtraction(params: {
  documentId: string;
  loadingTask: StreamLoadingTaskLike;
  abortRange: () => void;
  maxPages: number;
  maxTextItemsPerPage: number;
  maxTotalTextItems?: number;
  maxCharsPerPage?: number;
  maxExtractedChars: number;
  maxSlides: number;
  maxAggregateSlidesBytes?: number;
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
    maxTotalTextItems = PDF_SECURITY_LIMITS.maxTotalTextItems,
    maxCharsPerPage = PDF_SECURITY_LIMITS.maxCharsPerPage,
    maxExtractedChars,
    maxSlides,
    maxAggregateSlidesBytes = PDF_SECURITY_LIMITS.maxAggregateSlidesBytes,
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
  let rangeAborted = false;
  let totalDocPages = 0;

  const teardown = () => {
    if (!rangeAborted) {
      rangeAborted = true;
      abortRange();
    }
    if (!taskDestroyed && typeof loadingTask.destroy === 'function') {
      taskDestroyed = true;
      void loadingTask.destroy().catch(() => undefined);
    }
  };

  let truncated = false;
  let truncationKind: TruncationReasonKind | undefined;
  let truncationReason: string | undefined;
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
  let bufferedPages: RawPageInput[] | null = [];
  let bufferedChars = 0;
  let flushedReflow = false;
  const slides: Slide[] = [];
  let totalSlidesBytes = 2;
  let hitSlidesCap = false;

  const splitOversizedSlide = (rawSlide: ReelSlideOutput, depth = 0): ReelSlideOutput[] => {
    if (depth >= 6) {
      return [rawSlide];
    }
    if (rawSlide.blocks && rawSlide.blocks.length >= 2) {
      const mid = Math.ceil(rawSlide.blocks.length / 2);
      const leftBlocks = rawSlide.blocks.slice(0, mid);
      const rightBlocks = rawSlide.blocks.slice(mid);
      const renderBlockText = (blocks: NonNullable<ReelSlideOutput['blocks']>) =>
        blocks
          .map((b) => {
            switch (b.type) {
              case 'heading': return `## ${b.text}`;
              case 'paragraph': return b.text;
              case 'list': return b.items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `• ${it}`)).join('\n');
              case 'quote': return `> ${b.text}`;
              case 'table': return b.rows.join('\n');
              case 'toc': return b.entries.join('\n');
              case 'equation': return b.text;
              case 'image': return '';
            }
          })
          .filter(Boolean)
          .join('\n\n');
      return [
        { ...rawSlide, id: `${rawSlide.id}a`, blocks: leftBlocks, body: renderBlockText(leftBlocks) },
        { ...rawSlide, id: `${rawSlide.id}b`, heading: undefined, blocks: rightBlocks, body: renderBlockText(rightBlocks) },
      ];
    }
    if (rawSlide.body.length > 200) {
      const half = Math.floor(rawSlide.body.length / 2);
      let cut = rawSlide.body.lastIndexOf('\n', half);
      if (cut < Math.floor(rawSlide.body.length * 0.25)) {
        cut = rawSlide.body.lastIndexOf(' ', half);
      }
      if (cut <= 0) {
        cut = sliceUtf16Safe(rawSlide.body, half).length;
      }
      const leftText = sliceUtf16Safe(rawSlide.body, cut).trim();
      const rightText = rawSlide.body.slice(cut).trim();
      if (leftText && rightText) {
        return [
          { ...rawSlide, id: `${rawSlide.id}a`, body: leftText, blocks: undefined },
          { ...rawSlide, id: `${rawSlide.id}b`, heading: undefined, body: rightText, blocks: undefined },
        ];
      }
    }
    return [rawSlide];
  };

  const pushSlides = (batch: readonly ReelSlideOutput[]) => {
    const queue: Array<{ slide: ReelSlideOutput; depth: number }> = batch.map((slide) => ({
      slide,
      depth: 0,
    }));
    while (queue.length > 0) {
      const entry = queue.shift()!;
      const rawSlide = entry.slide;
      if (signal?.aborted) {
        throw new StreamAbortError('Conversion canceled.');
      }
      if (slides.length >= maxSlides) {
        hitSlidesCap = true;
        markTruncated('slides', `Stopped at ${maxSlides}-slide limit.`);
        return false;
      }
      const parsed = SlideSchema.safeParse({
        ...rawSlide,
        extractionVersion: SLIDE_EXTRACTION_VERSION,
        layoutVersion: SLIDE_LAYOUT_VERSION,
      });
      if (!parsed.success) {
        if (entry.depth < 6) {
          const split = splitOversizedSlide(rawSlide, entry.depth);
          if (split.length > 1) {
            queue.unshift(...split.map((s) => ({ slide: s, depth: entry.depth + 1 })));
            continue;
          }
        }
        throw new Error(
          `Generated slide failed contract validation: ${parsed.error.issues[0]?.message ?? 'invalid slide'}`,
        );
      }
      const slideBytes = estimateSlideByteSize(parsed.data);
      if (slideBytes > PDF_SECURITY_LIMITS.maxSlideBytes) {
        if (entry.depth < 6) {
          const split = splitOversizedSlide(rawSlide, entry.depth);
          if (split.length > 1) {
            queue.unshift(...split.map((s) => ({ slide: s, depth: entry.depth + 1 })));
            continue;
          }
        }
        throw new Error(
          `Generated slide exceeds ${Math.round(PDF_SECURITY_LIMITS.maxSlideBytes / 1024)} KB safety limit.`,
        );
      }
      if (totalSlidesBytes + slideBytes + 1 > maxAggregateSlidesBytes) {
        hitSlidesCap = true;
        markTruncated(
          'slides-bytes',
          `Stopped at ${Math.round(maxAggregateSlidesBytes / (1024 * 1024))} MB converted slide budget.`,
        );
        return false;
      }
      slides.push(parsed.data);
      totalSlidesBytes += slideBytes + (slides.length > 1 ? 1 : 0);
    }
    return true;
  };

  const finalizeReflow = () => {
    if (flushedReflow || hitSlidesCap) {
      return;
    }
    flushedReflow = true;
    if (bufferedPages !== null) {
      const pagesToReflow = bufferedPages;
      bufferedPages = null;
      if (pagesToReflow.length > 0) {
        const audit = reflowPagesWithAudit(pagesToReflow, {
          documentId,
          stripHeadersFooters: true,
          repairHyphenation: true,
        });
        pushSlides(audit.slides);
      }
      return;
    }
    pushSlides(reflow.flush());
  };

  const ingestPage = (rawPage: RawPageInput, pageChars: number) => {
    if (bufferedPages !== null) {
      if (bufferedChars + pageChars <= HYBRID_REFLOW_CHAR_BUDGET) {
        bufferedPages.push(rawPage);
        bufferedChars += pageChars;
        return;
      }
      // Seamlessly spill into bounded histogram streaming mode for giant documents.
      const spill = bufferedPages;
      bufferedPages = null;
      for (const p of spill) {
        if (!pushSlides(reflow.pushPage(p))) {
          return;
        }
      }
    }
    pushSlides(reflow.pushPage(rawPage));
  };

  try {
    pdfDoc = await raceWithTeardown(
      loadingTask.promise,
      signal,
      remainingOpTimeoutMs(),
      'Opening PDF',
      teardown,
    );

    totalDocPages = Math.max(0, pdfDoc.numPages);
    if (totalDocPages === 0) {
      return { ok: false, errorCode: 'EMPTY_PDF', reason: 'PDF has zero readable pages.' };
    }

    const pagesToExtract = Math.min(totalDocPages, maxPages);
    if (totalDocPages > maxPages) {
      markTruncated('pages', `Stopped at ${maxPages}-page processing cap.`);
    }

    let totalExtractedChars = 0;
    let totalExtractedItems = 0;

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum += 1) {
      if (signal?.aborted) {
        teardown();
        return { ok: false, canceled: true, reason: 'Conversion canceled.' };
      }

      const remainingChars = maxExtractedChars - totalExtractedChars;
      if (remainingChars <= 0) {
        finalizeReflow();
        markTruncated(
          'char-budget',
          `Stopped at ${maxExtractedChars.toLocaleString()}-character document budget.`,
        );
        break;
      }

      const remainingItems = maxTotalTextItems - totalExtractedItems;
      if (remainingItems <= 0) {
        finalizeReflow();
        markTruncated(
          'total-text-items',
          `Stopped at ${maxTotalTextItems.toLocaleString()}-item document limit.`,
        );
        break;
      }

      if (Date.now() - startedAt > totalProcessingTimeoutMs) {
        teardown();
        finalizeReflow();
        if (slides.length > 0) {
          markTruncated(
            'timeout',
            `Stopped at ${Math.round(totalProcessingTimeoutMs / 1000)}s timeout (${slides.length} slides saved).`,
          );
          break;
        }
        return {
          ok: false,
          errorCode: 'TIMEOUT',
          reason: `PDF extraction timed out after ${Math.round(totalProcessingTimeoutMs / 1000)}s.`,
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
        const bounded = await readPageTextContentBounded({
          page,
          pageNum,
          maxTextItems: maxTextItemsPerPage,
          remainingDocItems: remainingItems,
          maxPageChars: maxCharsPerPage,
          remainingDocChars: remainingChars,
          signal,
          timeoutMs: remainingOpTimeoutMs,
          onTeardown: teardown,
        });

        totalExtractedItems += bounded.inspectedItems;
        totalExtractedChars += bounded.inspectedChars;

        if (signal?.aborted) {
          teardown();
          return { ok: false, canceled: true, reason: 'Conversion canceled.' };
        }

        const rawPage = convertPdfJsTextContentToPage({
          pageIndex: pageNum - 1,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          viewportTransform: viewport.transform,
          textContent: bounded.textContent,
          maxTextItems: Math.min(maxTextItemsPerPage, remainingItems),
          maxPageChars: Math.min(maxCharsPerPage, remainingChars),
        });

        if (signal?.aborted) {
          teardown();
          return { ok: false, canceled: true, reason: 'Conversion canceled.' };
        }

        ingestPage(rawPage, bounded.inspectedChars);

        if (bounded.truncatedKind === 'text-items') {
          markTruncated(
            'text-items',
            `Truncated page ${pageNum} at ${maxTextItemsPerPage.toLocaleString()} text items.`,
          );
        } else if (bounded.truncatedKind === 'total-text-items') {
          finalizeReflow();
          markTruncated(
            'total-text-items',
            `Stopped at ${maxTotalTextItems.toLocaleString()}-item document limit.`,
          );
          break;
        } else if (bounded.truncatedKind === 'page-chars') {
          markTruncated(
            'page-chars',
            `Truncated page ${pageNum} at ${maxCharsPerPage.toLocaleString()}-character page cap.`,
          );
        } else if (bounded.truncatedKind === 'char-budget') {
          finalizeReflow();
          markTruncated(
            'char-budget',
            `Stopped at ${maxExtractedChars.toLocaleString()}-character document budget.`,
          );
          break;
        }
      } finally {
        page.cleanup?.(true);
      }

      if (hitSlidesCap) {
        break;
      }

      if (pageNum % DOC_CLEANUP_INTERVAL === 0 && typeof pdfDoc.cleanup === 'function') {
        await pdfDoc.cleanup().catch(() => undefined);
      }

      if (yieldBetweenPages) {
        await yieldBetweenPages();
      }
    }

    finalizeReflow();

    if (signal?.aborted) {
      teardown();
      return { ok: false, canceled: true, reason: 'Conversion canceled.' };
    }

    if (slides.length === 0) {
      return {
        ok: false,
        errorCode: 'NO_TEXT',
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
    if (err instanceof StreamTimeoutError) {
      if (!hitSlidesCap && totalDocPages > 0) {
        try {
          finalizeReflow();
        } catch {
          // Ignore flush error on timeout fallback.
        }
      }
      if (slides.length > 0 && totalDocPages > 0) {
        markTruncated(
          'timeout',
          `Stopped at ${Math.round(totalProcessingTimeoutMs / 1000)}s timeout (${slides.length} slides saved).`,
        );
        return {
          ok: true,
          pageCount: totalDocPages,
          truncated: true,
          truncationKind,
          truncationReason,
          slides,
        };
      }
      return { ok: false, errorCode: 'TIMEOUT', reason: err.message };
    }
    const message =
      err instanceof Error ? err.message : 'Unable to parse PDF inside processing worker.';
    if (/password/i.test(message)) {
      return {
        ok: false,
        errorCode: 'PASSWORD_REQUIRED',
        reason: 'Password-protected PDFs are not supported yet.',
      };
    }
    return { ok: false, errorCode: 'PARSE_ERROR', reason: message };
  } finally {
    if (!rangeAborted) {
      rangeAborted = true;
      abortRange();
    }
    if (pdfDoc && typeof pdfDoc.cleanup === 'function') {
      await pdfDoc.cleanup().catch(() => undefined);
    }
    if (!taskDestroyed && typeof loadingTask.destroy === 'function') {
      taskDestroyed = true;
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}
