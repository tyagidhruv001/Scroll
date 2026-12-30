import { buildContentBlocks, formatContentBlock, splitOversizedBlock } from './blocks';
import {
  FOOTER_BAND_RATIO,
  HEADER_BAND_RATIO,
  scoreRepeatedHeadersFooters,
  sortBlocksByReadingOrder,
  type BoilerplateStats,
} from './layout';
import {
  cleanText,
  computeMedianFontSize,
  isContinuationParagraphStart,
  isExplicitChapterHeading,
  isUnfinishedParagraphEnd,
  normalizeHeaderFooterKey,
  toDisplayTitleCase,
  truncateAtWordBoundary,
} from './text';
import type {
  ContentBlock,
  HeadingBlock,
  RawPageInput,
  ReelSlideOutput,
  ReelSlideVariant,
  ReflowOptions,
  RemovedBoilerplateBlock,
} from './types';

/**
 * Storage chunk default matching the light, readable vertical card cadence;
 * the reader also dynamically repaginates to fit the live viewport.
 */
const DEFAULT_MAX_CHARS = 650;
const MAX_SLIDE_BODY_CHARS = 4000;
const MAX_CHAPTER_LABEL_CHARS = 80;
const MIN_INLINE_HEADING_TAIL = 80;
const SPARSE_FILL_RATIO = 0.55;
const KEYPOINT_CUE = /^(key takeaway|summary|theorem|definition|note|rule|principle)\b/i;
const CHAPTER_PREFIX_STRIP = /^(chapter|part|section)\s+(\d+|[ivxlcdm]+)\s*[:\-–—.]?\s*/i;
const EXPLICIT_PAGE_MARKER = /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+)$/i;
const BARE_NUMBER_MARKER = /^\d{1,5}$/;

function isMarginPageMarker(
  cleaned: string,
  y: number,
  bottom: number,
  pageHeight: number,
  fontSize: number,
  medianFont: number,
): boolean {
  if (EXPLICIT_PAGE_MARKER.test(cleaned)) {
    return true;
  }
  if (!BARE_NUMBER_MARKER.test(cleaned) || pageHeight <= 0) {
    return false;
  }
  const numeric = Number(cleaned);
  const inOuterMargin = y <= pageHeight * 0.08 || bottom >= pageHeight * 0.92;
  if (!inOuterMargin) {
    return false;
  }
  // Avoid stripping standalone publication/copyright years (e.g. 1999, 2024) at body size.
  if (numeric >= 1900 && numeric <= 2100 && fontSize >= medianFont * 0.92) {
    return false;
  }
  return fontSize <= medianFont * 1.15;
}

const LOCAL_IMAGE_URI_PREFIXES = ['file://', 'content://', 'asset://'] as const;

function isSafeImageUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed || trimmed.startsWith('//')) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  return LOCAL_IMAGE_URI_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function formatSlideBlock(block: ContentBlock): string {
  if (block.type === 'heading') {
    return `## ${block.text}`;
  }
  return formatContentBlock(block);
}

function formatSlideBlocks(blocks: readonly ContentBlock[]): string {
  return blocks
    .map(formatSlideBlock)
    .filter((s) => s.length > 0)
    .join('\n\n');
}

function classifyVariant(
  headingBlock: HeadingBlock | undefined,
  blocks: readonly ContentBlock[],
  body: string,
): ReelSlideVariant {
  if (headingBlock?.isChapter) {
    return 'chapter';
  }
  if (headingBlock && KEYPOINT_CUE.test(headingBlock.text)) {
    return 'keypoint';
  }
  if (!headingBlock && blocks.length === 1 && blocks[0]?.type === 'quote') {
    return 'quote';
  }
  if (
    !headingBlock &&
    body.length > 0 &&
    body.length <= 120 &&
    !body.includes('\n') &&
    !(blocks[0]?.type === 'paragraph' && blocks[0].preserveLineBreaks)
  ) {
    return 'quote';
  }
  return 'standard';
}

interface ReflowConfig {
  documentId: string;
  maxChars: number;
  minFillChars: number;
  stripBoilerplate: boolean;
  fixHyphens: boolean;
}

interface ReflowEngineState {
  slideIndex: number;
  activeChapterLabel: string | undefined;
  chapterCounter: number;
  seenBandEntries: Map<string, { count: number; minYRatio: number; maxYRatio: number }>;
  removedBlocks: RemovedBoilerplateBlock[];
  pendingHeading: HeadingBlock | undefined;
  pendingChapterLabel: string | undefined;
  pendingChapterNum: number | undefined;
  pendingAnchorPageIndex: number;
  pendingAnchorOffset: number;
  pendingBlocks: ContentBlock[];
  pendingChars: number;
  pendingImageUri: string | undefined;
}

function createInitialState(): ReflowEngineState {
  return {
    slideIndex: 0,
    activeChapterLabel: undefined,
    chapterCounter: 0,
    seenBandEntries: new Map(),
    removedBlocks: [],
    pendingHeading: undefined,
    pendingChapterLabel: undefined,
    pendingChapterNum: undefined,
    pendingAnchorPageIndex: 0,
    pendingAnchorOffset: 0,
    pendingBlocks: [],
    pendingChars: 0,
    pendingImageUri: undefined,
  };
}

function hasPendingContent(state: ReflowEngineState): boolean {
  return Boolean(state.pendingHeading || state.pendingBlocks.length > 0 || state.pendingImageUri);
}

function flushPending(
  state: ReflowEngineState,
  config: ReflowConfig,
  out: ReelSlideOutput[],
): void {
  if (!hasPendingContent(state)) {
    return;
  }
  const body = formatSlideBlocks(state.pendingBlocks);
  const slideHeading = state.pendingHeading?.text;
  const imageUri = state.pendingImageUri;

  if (slideHeading || body || imageUri) {
    const variant = classifyVariant(state.pendingHeading, state.pendingBlocks, body);
    const index = state.slideIndex++;

    out.push({
      id: `${config.documentId}:${index}`,
      kind: imageUri ? (body || slideHeading ? 'mixed' : 'image') : 'text',
      variant,
      label:
        variant === 'chapter' && state.pendingChapterNum !== undefined
          ? String(state.pendingChapterNum).padStart(2, '0')
          : undefined,
      chapterLabel: state.pendingChapterLabel ?? `Page ${state.pendingAnchorPageIndex + 1}`,
      heading: slideHeading,
      body,
      blocks: [
        ...(state.pendingHeading ? [state.pendingHeading] : []),
        ...state.pendingBlocks,
      ],
      imageUri,
      anchor: {
        documentId: config.documentId,
        sourcePageIndex: state.pendingAnchorPageIndex,
        blockOffset: state.pendingAnchorOffset,
      },
    });
  }

  state.pendingHeading = undefined;
  state.pendingChapterLabel = undefined;
  state.pendingChapterNum = undefined;
  state.pendingBlocks = [];
  state.pendingChars = 0;
  state.pendingImageUri = undefined;
}

function startAnchorIfEmpty(
  state: ReflowEngineState,
  pageIndex: number,
  blockOffset: number,
): void {
  if (!hasPendingContent(state)) {
    state.pendingAnchorPageIndex = pageIndex;
    state.pendingAnchorOffset = blockOffset;
    state.pendingChapterLabel = state.activeChapterLabel ?? `Page ${pageIndex + 1}`;
  }
}

function pushBlockPiece(
  state: ReflowEngineState,
  config: ReflowConfig,
  piece: ContentBlock,
  pageIndex: number,
  out: ReelSlideOutput[],
): void {
  const pieceLen = formatSlideBlock(piece).length;
  if (pieceLen === 0) {
    return;
  }

  // Merge consecutive TOC / Index blocks directly with single newline (no double-newline gap).
  const prevBlock = state.pendingBlocks[state.pendingBlocks.length - 1];
  if (prevBlock && prevBlock.type === 'toc' && piece.type === 'toc') {
    for (const entry of piece.entries) {
      if (state.pendingChars + 1 + entry.length > config.maxChars && state.pendingBlocks.length > 0) {
        flushPending(state, config, out);
        startAnchorIfEmpty(state, pageIndex, piece.blockIndex);
        state.pendingBlocks.push({ ...(piece.id ? { id: piece.id } : {}), ...(piece.sourcePage !== undefined ? { sourcePage: piece.sourcePage } : {}), ...(piece.sourceBlockIndex !== undefined ? { sourceBlockIndex: piece.sourceBlockIndex } : {}), ...(piece.bounds ? { bounds: piece.bounds } : {}), type: 'toc', entries: [entry], blockIndex: piece.blockIndex });
        state.pendingChars = entry.length;
      } else {
        const tail = state.pendingBlocks[state.pendingBlocks.length - 1];
        if (tail && tail.type === 'toc') {
          tail.entries.push(entry);
          state.pendingChars += 1 + entry.length;
        } else {
          state.pendingBlocks.push({ ...(piece.id ? { id: piece.id } : {}), ...(piece.sourcePage !== undefined ? { sourcePage: piece.sourcePage } : {}), ...(piece.sourceBlockIndex !== undefined ? { sourceBlockIndex: piece.sourceBlockIndex } : {}), ...(piece.bounds ? { bounds: piece.bounds } : {}), type: 'toc', entries: [entry], blockIndex: piece.blockIndex });
          state.pendingChars =
            (state.pendingBlocks.length > 1 ? state.pendingChars + 2 : 0) + entry.length;
        }
      }
    }
    return;
  }

  const sepLen = state.pendingBlocks.length > 0 ? 2 : 0;
  if (state.pendingBlocks.length > 0 && state.pendingChars + sepLen + pieceLen > config.maxChars) {
    flushPending(state, config, out);
  }

  startAnchorIfEmpty(state, pageIndex, piece.blockIndex);
  const effectiveSep = state.pendingBlocks.length > 0 ? 2 : 0;
  state.pendingBlocks.push(piece);
  state.pendingChars += effectiveSep + pieceLen;
}

/**
 * Lossless cross-page processor operating on typed `ContentBlock`s.
 * - Does NOT flush mid-sentence or on sparse intro / TOC / index page breaks.
 * - Stitches unfinished sentences seamlessly across PDF page boundaries.
 * - Packs sparse front matter, subheadings, and TOC/index entries efficiently.
 */
function processPageBlocks(
  page: RawPageInput,
  medianFont: number,
  boilerplateMap: ReadonlyMap<string, BoilerplateStats> | null,
  config: ReflowConfig,
  state: ReflowEngineState,
): ReelSlideOutput[] {
  const out: ReelSlideOutput[] = [];
  const ordered = sortBlocksByReadingOrder(page.blocks, page.width, page.height);

  const filtered = ordered.filter((block, blockIdx) => {
    const cleaned = cleanText(block.text);
    if (!cleaned) {
      return false;
    }
    if (!config.stripBoilerplate) {
      return true;
    }
    const inBand =
      page.height > 0 &&
      (block.y <= page.height * HEADER_BAND_RATIO ||
        block.y + block.height >= page.height * FOOTER_BAND_RATIO);
    if (!inBand) {
      return true;
    }
    if (isMarginPageMarker(cleaned, block.y, block.y + block.height, page.height, block.fontSize, medianFont)) {
      state.removedBlocks.push({
        pageIndex: page.pageIndex,
        blockIndex: blockIdx,
        text: cleaned,
        reason: 'standalone page marker in margin band',
        score: 8,
        y: block.y,
        height: block.height,
        fontSize: block.fontSize,
      });
      return false;
    }
    const key = normalizeHeaderFooterKey(cleaned);
    if (boilerplateMap) {
      const hit = boilerplateMap.get(key);
      if (hit) {
        state.removedBlocks.push({
          pageIndex: page.pageIndex,
          blockIndex: blockIdx,
          text: cleaned,
          reason: hit.reason,
          score: hit.score,
          y: block.y,
          height: block.height,
          fontSize: block.fontSize,
        });
        return false;
      }
      return true;
    }
    // Conservative streaming heuristic: protect larger/bold section headings from accidental removal.
    if (
      key.length < 2 ||
      block.fontSize >= medianFont * 1.1 ||
      (block.isBold && block.fontSize >= medianFont * 0.95)
    ) {
      return true;
    }
    const isHeaderBand = page.height > 0 && block.y <= page.height * HEADER_BAND_RATIO;
    const yRatio = page.height > 0 ? (isHeaderBand ? block.y / page.height : (block.y + block.height) / page.height) : 0;
    const prevEntry = state.seenBandEntries.get(key);
    const nextEntry = prevEntry
      ? {
          count: prevEntry.count + 1,
          minYRatio: Math.min(prevEntry.minYRatio, yRatio),
          maxYRatio: Math.max(prevEntry.maxYRatio, yRatio),
        }
      : { count: 1, minYRatio: yRatio, maxYRatio: yRatio };
    if (state.seenBandEntries.size < 256 || prevEntry) {
      state.seenBandEntries.set(key, nextEntry);
    }
    const edgeConsistent = nextEntry.maxYRatio - nextEntry.minYRatio <= 0.025;
    if (nextEntry.count >= 2 && edgeConsistent) {
      state.removedBlocks.push({
        pageIndex: page.pageIndex,
        blockIndex: blockIdx,
        text: cleaned,
        reason: `streaming repeat (${nextEntry.count} pages, consistent Y)`,
        score: 5,
        y: block.y,
        height: block.height,
        fontSize: block.fontSize,
      });
      return false;
    }
    return true;
  });

  const contentBlocks = buildContentBlocks(
    filtered,
    medianFont,
    config.fixHyphens,
    page.pageIndex,
    config.documentId,
  );
  const safeImages = (page.imageUris ?? []).filter(isSafeImageUri);

  // If this page carries embedded images, flush earlier-page text so figures keep exact page anchors.
  if (safeImages.length > 0 && hasPendingContent(state) && state.pendingAnchorPageIndex !== page.pageIndex) {
    flushPending(state, config, out);
  }

  let imageCursor = 0;

  const minHeadingTail = Math.min(MIN_INLINE_HEADING_TAIL, Math.round(config.maxChars * 0.2));

  for (let i = 0; i < contentBlocks.length; i += 1) {
    const block = contentBlocks[i]!;

    // Seamless cross-page continuation: stitch unfinished paragraph into next page's opener.
    if (i === 0 && block.type === 'paragraph' && state.pendingBlocks.length > 0) {
      const last = state.pendingBlocks[state.pendingBlocks.length - 1];
      if (
        last &&
        last.type === 'paragraph' &&
        !last.preserveLineBreaks &&
        !block.preserveLineBreaks &&
        isUnfinishedParagraphEnd(last.text) &&
        isContinuationParagraphStart(block.text)
      ) {
        const joinHyphen =
          config.fixHyphens && /\p{Ll}-$/u.test(last.text) && /^\p{Ll}/u.test(block.text);
        const mergedText = joinHyphen
          ? `${last.text.slice(0, -1)}${block.text}`
          : `${last.text} ${block.text}`;

        const prevAnchorPage = state.pendingAnchorPageIndex;
        const prevAnchorOffset = state.pendingAnchorOffset;
        const prevChapterLabel = state.pendingChapterLabel;

        state.pendingBlocks.pop();
        state.pendingChars = formatSlideBlocks(state.pendingBlocks).length;

        const mergedPieces = splitOversizedBlock(
          { ...(last.id ? { id: last.id } : {}), ...(last.sourcePage !== undefined ? { sourcePage: last.sourcePage } : {}), ...(last.sourceBlockIndex !== undefined ? { sourceBlockIndex: last.sourceBlockIndex } : {}), ...(last.bounds ? { bounds: last.bounds } : {}), type: 'paragraph', text: mergedText, blockIndex: last.blockIndex },
          config.maxChars,
        );
        mergedPieces.forEach((piece, pieceIdx) => {
          if (pieceIdx === 0 && !hasPendingContent(state)) {
            state.pendingAnchorPageIndex = prevAnchorPage;
            state.pendingAnchorOffset = prevAnchorOffset;
            state.pendingChapterLabel = prevChapterLabel;
            state.pendingBlocks.push(piece);
            state.pendingChars = formatSlideBlock(piece).length;
            return;
          }
          pushBlockPiece(state, config, piece, page.pageIndex, out);
        });
        continue;
      }
    }

    if (block.type === 'heading') {
      if (block.isChapter) {
        const isExplicit = isExplicitChapterHeading(block.text);
        let chapterNum: number | undefined;
        if (isExplicit) {
          state.chapterCounter += 1;
          chapterNum = state.chapterCounter;
          const stripped = block.text.replace(CHAPTER_PREFIX_STRIP, '').trim();
          const labelTitle = toDisplayTitleCase(stripped || block.text);
          state.activeChapterLabel = truncateAtWordBoundary(
            `Ch. ${String(chapterNum).padStart(2, '0')} · ${labelTitle}`,
            MAX_CHAPTER_LABEL_CHARS,
          );
        } else {
          // Implicit large headings (poem/essay/book titles) keep clean titles without bogus "Ch. NN ·" prefixes.
          state.activeChapterLabel = truncateAtWordBoundary(
            toDisplayTitleCase(block.text),
            MAX_CHAPTER_LABEL_CHARS,
          );
        }

        // Start a fresh chapter slide ONLY when the buffered slide is already well-filled.
        // Sparse title, dedication, copyright, author, or short intro pages pack efficiently.
        if (state.pendingChars >= config.minFillChars) {
          flushPending(state, config, out);
        }

        if (!hasPendingContent(state)) {
          startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
          state.pendingHeading = block;
          state.pendingChapterLabel = state.activeChapterLabel;
          state.pendingChapterNum = chapterNum;
        } else {
          // Keep exact reading order without wasting a slide on sparse front matter.
          const inlineLen = formatSlideBlock(block).length;
          if (state.pendingChars + 2 + inlineLen + minHeadingTail > config.maxChars) {
            flushPending(state, config, out);
            startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
            state.pendingHeading = block;
            state.pendingChapterLabel = state.activeChapterLabel;
            state.pendingChapterNum = chapterNum;
          } else {
            // Only replace the buffered slide's chapterLabel if it still holds a generic Page N placeholder
            // with short front-matter lead-in; never relabel a substantive previous chapter's slide.
            if (
              state.pendingHeading === undefined &&
              state.pendingChapterNum === undefined &&
              state.pendingChars <= 60 &&
              (!state.pendingChapterLabel || /^Page \d+$/.test(state.pendingChapterLabel))
            ) {
              state.pendingChapterLabel = state.activeChapterLabel;
              state.pendingChapterNum = chapterNum;
            }
            pushBlockPiece(state, config, block, page.pageIndex, out);
          }
        }
        continue;
      }

      // Non-chapter subheading: promote to slide headline when empty, otherwise keep inline
      // unless there isn't enough room left for the heading + following content.
      if (!hasPendingContent(state)) {
        startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
        state.pendingHeading = block;
      } else {
        const inlineLen = formatSlideBlock(block).length;
        if (
          state.pendingBlocks.length > 0 &&
          state.pendingChars + 2 + inlineLen + minHeadingTail > config.maxChars
        ) {
          flushPending(state, config, out);
          startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
          state.pendingHeading = block;
        } else {
          pushBlockPiece(state, config, block, page.pageIndex, out);
        }
      }
      continue;
    }

    const pieces = splitOversizedBlock(block, config.maxChars);
    for (const piece of pieces) {
      pushBlockPiece(state, config, piece, page.pageIndex, out);
    }
  }

  // Attach embedded local figure URIs to this page's slides (flushed per image page to keep exact anchors).
  if (safeImages.length > 0) {
    if (hasPendingContent(state) && !state.pendingImageUri) {
      const idx = imageCursor++;
      const uri = safeImages[idx]!;
      state.pendingImageUri = uri;
      state.pendingBlocks.push({
        id: `${config.documentId}:e1:p${page.pageIndex}:img${idx}`,
        type: 'image',
        uri,
        sourcePage: page.pageIndex,
        sourceBlockIndex: filtered.length + idx,
        blockIndex: state.pendingBlocks.length,
      });
      flushPending(state, config, out);
    }
    while (imageCursor < safeImages.length) {
      const imageUri = safeImages[imageCursor++]!;
      const index = state.slideIndex++;
      out.push({
        id: `${config.documentId}:${index}`,
        kind: 'image',
        variant: 'standard',
        chapterLabel: state.activeChapterLabel ?? `Page ${page.pageIndex + 1}`,
        heading: `Figure from page ${page.pageIndex + 1}`,
        body: `Embedded figure extracted from page ${page.pageIndex + 1}.`,
        blocks: [
          {
            id: `${config.documentId}:e1:p${page.pageIndex}:img${imageCursor - 1}`,
            type: 'image',
            uri: imageUri,
            sourcePage: page.pageIndex,
            sourceBlockIndex: filtered.length + imageCursor - 1,
            blockIndex: 0,
          },
        ],
        imageUri,
        anchor: {
          documentId: config.documentId,
          sourcePageIndex: page.pageIndex,
          blockOffset: filtered.length + imageCursor - 1,
        },
      });
    }
  }

  return out;
}

function resolveConfig(options: ReflowOptions): ReflowConfig {
  const maxChars = Math.min(
    MAX_SLIDE_BODY_CHARS,
    Math.max(1, options.maxCharsPerSlide ?? DEFAULT_MAX_CHARS),
  );
  return {
    documentId: options.documentId,
    maxChars,
    minFillChars: Math.max(1, Math.round(maxChars * SPARSE_FILL_RATIO)),
    stripBoilerplate: options.stripHeadersFooters ?? true,
    fixHyphens: options.repairHyphenation ?? true,
  };
}

export interface StreamingReflowProcessor {
  pushPage(page: RawPageInput): ReelSlideOutput[];
  flush(): ReelSlideOutput[];
  getRemovedBlocks(): RemovedBoilerplateBlock[];
  readonly slideCount: number;
}

export interface ReflowAuditResult {
  slides: ReelSlideOutput[];
  /** Reversible list of stripped header/footer blocks with scoring rationale. */
  removedBlocks: RemovedBoilerplateBlock[];
}

/**
 * Incremental page-by-page reflow processor for memory-constrained environments.
 * Call `flush()` once all pages have been pushed to emit the final buffered slide.
 */
function computeHistogramMedian(histogram: ReadonlyMap<number, number>, totalCount: number): number {
  if (totalCount <= 0 || histogram.size === 0) {
    return 12;
  }
  const buckets = Array.from(histogram.entries()).sort((a, b) => a[0] - b[0]);
  const target = (totalCount - 1) / 2;
  const loIdx = Math.floor(target);
  const hiIdx = Math.ceil(target);
  let seen = 0;
  let loVal = 12;
  let hiVal = 12;
  let foundLo = false;
  for (const [size, count] of buckets) {
    const nextSeen = seen + count;
    if (!foundLo && loIdx < nextSeen) {
      loVal = size;
      foundLo = true;
    }
    if (hiIdx < nextSeen) {
      hiVal = size;
      break;
    }
    seen = nextSeen;
  }
  return (loVal + hiVal) / 2;
}

export function createStreamingReflow(options: ReflowOptions): StreamingReflowProcessor {
  const config = resolveConfig(options);
  const state = createInitialState();
  // Bounded 0.5pt font-size frequency histogram so giant cover pages never poison the entire book.
  const fontHistogram = new Map<number, number>();
  let totalFontSamples = 0;
  let runningMedianFont: number | undefined;

  return {
    pushPage(page: RawPageInput): ReelSlideOutput[] {
      for (const b of page.blocks) {
        if (Number.isFinite(b.fontSize) && b.fontSize > 0) {
          const bucket = Math.round(b.fontSize * 2) / 2;
          const prev = fontHistogram.get(bucket);
          if (prev !== undefined || fontHistogram.size < 512) {
            fontHistogram.set(bucket, (prev ?? 0) + 1);
            totalFontSamples += 1;
          }
        }
      }
      if (totalFontSamples > 0) {
        runningMedianFont = computeHistogramMedian(fontHistogram, totalFontSamples);
      }
      return processPageBlocks(page, runningMedianFont ?? 12, null, config, state);
    },
    flush(): ReelSlideOutput[] {
      const tail: ReelSlideOutput[] = [];
      flushPending(state, config, tail);
      return tail;
    },
    getRemovedBlocks(): RemovedBoilerplateBlock[] {
      return [...state.removedBlocks];
    },
    get slideCount() {
      return state.slideIndex;
    },
  };
}

/**
 * Reflows extracted PDF pages and returns both structured slides and the reversible
 * list of stripped header/footer boilerplate blocks (F07/F08).
 */
export function reflowPagesWithAudit(
  pages: readonly RawPageInput[],
  options: ReflowOptions,
): ReflowAuditResult {
  const config = resolveConfig(options);
  const allFontSizes = pages.flatMap((p) => p.blocks.map((b) => b.fontSize));
  const medianFont = computeMedianFontSize(allFontSizes);
  const boilerplateMap = config.stripBoilerplate
    ? scoreRepeatedHeadersFooters(pages)
    : new Map<string, BoilerplateStats>();

  const state = createInitialState();
  const slides: ReelSlideOutput[] = [];
  for (const page of pages) {
    slides.push(...processPageBlocks(page, medianFont, boilerplateMap, config, state));
  }
  flushPending(state, config, slides);

  // Safety valve: if aggressive header/footer stripping removed 100% of a document whose
  // pages actually contain text (e.g. uniform slide decks, forms, repetitive templates),
  // retry without boilerplate stripping instead of misreporting a blank/scanned PDF.
  if (
    slides.length === 0 &&
    config.stripBoilerplate &&
    state.removedBlocks.length > 0 &&
    pages.some((p) => p.blocks.some((b) => cleanText(b.text).length > 0))
  ) {
    const retryConfig: ReflowConfig = { ...config, stripBoilerplate: false };
    const retryState = createInitialState();
    const retrySlides: ReelSlideOutput[] = [];
    for (const page of pages) {
      retrySlides.push(...processPageBlocks(page, medianFont, null, retryConfig, retryState));
    }
    flushPending(retryState, retryConfig, retrySlides);
    return { slides: retrySlides, removedBlocks: [] };
  }

  return { slides, removedBlocks: state.removedBlocks };
}

/**
 * Converts raw extracted PDF pages into lossless, viewport-efficient vertical slides
 * with deterministic `(sourcePageIndex, blockOffset)` anchors.
 */
export function reflowPagesToSlides(
  pages: readonly RawPageInput[],
  options: ReflowOptions,
): ReelSlideOutput[] {
  return reflowPagesWithAudit(pages, options).slides;
}
