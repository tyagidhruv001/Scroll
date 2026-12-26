import { buildContentBlocks, formatContentBlock, splitOversizedBlock } from './blocks';
import {
  FOOTER_BAND_RATIO,
  HEADER_BAND_RATIO,
  detectRepeatedHeadersFooters,
  sortBlocksByReadingOrder,
} from './layout';
import {
  cleanText,
  computeMedianFontSize,
  isContinuationParagraphStart,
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
const STANDALONE_PAGE_MARKER = /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+|\d{1,5})$/i;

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
  if (!headingBlock && body.length > 0 && body.length <= 120 && !body.includes('\n')) {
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
  seenBandKeys: Map<string, number>;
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
    seenBandKeys: new Map<string, number>(),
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
        state.pendingBlocks.push({ type: 'toc', entries: [entry], blockIndex: piece.blockIndex });
        state.pendingChars = entry.length;
      } else {
        const tail = state.pendingBlocks[state.pendingBlocks.length - 1];
        if (tail && tail.type === 'toc') {
          tail.entries.push(entry);
          state.pendingChars += 1 + entry.length;
        } else {
          state.pendingBlocks.push({ type: 'toc', entries: [entry], blockIndex: piece.blockIndex });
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
  boilerplateKeys: ReadonlySet<string> | null,
  config: ReflowConfig,
  state: ReflowEngineState,
): ReelSlideOutput[] {
  const out: ReelSlideOutput[] = [];
  const ordered = sortBlocksByReadingOrder(page.blocks, page.width);

  const filtered = ordered.filter((block) => {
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
    if (STANDALONE_PAGE_MARKER.test(cleaned)) {
      return false;
    }
    const key = normalizeHeaderFooterKey(cleaned);
    if (boilerplateKeys) {
      return !boilerplateKeys.has(key);
    }
    if (key.length < 2) {
      return true;
    }
    const count = (state.seenBandKeys.get(key) ?? 0) + 1;
    if (state.seenBandKeys.size < 256 || state.seenBandKeys.has(key)) {
      state.seenBandKeys.set(key, count);
    }
    return count < 2;
  });

  const contentBlocks = buildContentBlocks(filtered, medianFont, config.fixHyphens);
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
        isUnfinishedParagraphEnd(last.text) &&
        isContinuationParagraphStart(block.text)
      ) {
        const joinHyphen =
          config.fixHyphens && /[a-z]-$/.test(last.text) && /^[a-z]/.test(block.text);
        const mergedText = joinHyphen
          ? `${last.text.slice(0, -1)}${block.text}`
          : `${last.text} ${block.text}`;

        const prevAnchorPage = state.pendingAnchorPageIndex;
        const prevAnchorOffset = state.pendingAnchorOffset;
        const prevChapterLabel = state.pendingChapterLabel;

        state.pendingBlocks.pop();
        state.pendingChars = formatSlideBlocks(state.pendingBlocks).length;

        const mergedPieces = splitOversizedBlock(
          { type: 'paragraph', text: mergedText, blockIndex: last.blockIndex },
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
        state.chapterCounter += 1;
        const stripped = block.text.replace(CHAPTER_PREFIX_STRIP, '').trim();
        const labelTitle = toDisplayTitleCase(stripped || block.text);
        state.activeChapterLabel = truncateAtWordBoundary(
          `Ch. ${String(state.chapterCounter).padStart(2, '0')} · ${labelTitle}`,
          MAX_CHAPTER_LABEL_CHARS,
        );

        // Start a fresh chapter slide ONLY when the buffered slide is already well-filled.
        // Sparse title, dedication, copyright, author, or short intro pages pack efficiently.
        if (state.pendingChars >= config.minFillChars) {
          flushPending(state, config, out);
        }

        if (!hasPendingContent(state)) {
          startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
          state.pendingHeading = block;
          state.pendingChapterLabel = state.activeChapterLabel;
          state.pendingChapterNum = state.chapterCounter;
        } else {
          // Keep exact reading order without wasting a slide on sparse front matter.
          const inlineLen = formatSlideBlock(block).length;
          if (state.pendingChars + 2 + inlineLen + minHeadingTail > config.maxChars) {
            flushPending(state, config, out);
            startAnchorIfEmpty(state, page.pageIndex, block.blockIndex);
            state.pendingHeading = block;
            state.pendingChapterLabel = state.activeChapterLabel;
            state.pendingChapterNum = state.chapterCounter;
          } else {
            state.pendingChapterLabel = state.activeChapterLabel;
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
      state.pendingImageUri = safeImages[imageCursor++];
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
  readonly slideCount: number;
}

/**
 * Incremental page-by-page reflow processor for memory-constrained environments.
 * Call `flush()` once all pages have been pushed to emit the final buffered slide.
 */
export function createStreamingReflow(options: ReflowOptions): StreamingReflowProcessor {
  const config = resolveConfig(options);
  const state = createInitialState();
  const sampledSizes: number[] = [];
  let runningMedianFont: number | undefined;

  return {
    pushPage(page: RawPageInput): ReelSlideOutput[] {
      if (sampledSizes.length < 64) {
        for (const b of page.blocks) {
          if (sampledSizes.length >= 64) break;
          if (Number.isFinite(b.fontSize) && b.fontSize > 0) {
            sampledSizes.push(b.fontSize);
          }
        }
        if (sampledSizes.length > 0) {
          runningMedianFont = computeMedianFontSize(sampledSizes);
        }
      }
      return processPageBlocks(page, runningMedianFont ?? 12, null, config, state);
    },
    flush(): ReelSlideOutput[] {
      const tail: ReelSlideOutput[] = [];
      flushPending(state, config, tail);
      return tail;
    },
    get slideCount() {
      return state.slideIndex;
    },
  };
}

/**
 * Converts raw extracted PDF pages into lossless, viewport-efficient vertical slides
 * with deterministic `(sourcePageIndex, blockOffset)` anchors.
 */
export function reflowPagesToSlides(
  pages: readonly RawPageInput[],
  options: ReflowOptions,
): ReelSlideOutput[] {
  const config = resolveConfig(options);
  const allFontSizes = pages.flatMap((p) => p.blocks.map((b) => b.fontSize));
  const medianFont = computeMedianFontSize(allFontSizes);
  const boilerplateKeys = config.stripBoilerplate
    ? detectRepeatedHeadersFooters(pages)
    : new Set<string>();

  const state = createInitialState();
  const slides: ReelSlideOutput[] = [];
  for (const page of pages) {
    slides.push(...processPageBlocks(page, medianFont, boilerplateKeys, config, state));
  }
  flushPending(state, config, slides);
  return slides;
}
