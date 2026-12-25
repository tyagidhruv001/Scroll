import {
  FOOTER_BAND_RATIO,
  HEADER_BAND_RATIO,
  detectRepeatedHeadersFooters,
  sortBlocksByReadingOrder,
} from './layout';
import {
  cleanText,
  computeMedianFontSize,
  extractTakeaway,
  isChapterHeading,
  isHeadingBlock,
  normalizeHeaderFooterKey,
  repairHyphenation,
  splitIntoSentences,
  summarizeForKeyPoints,
  truncateAtWordBoundary,
} from './text';
import type {
  RawPageInput,
  ReelSlideOutput,
  ReelSlideVariant,
  ReflowOptions,
} from './types';

const DEFAULT_MAX_CHARS = 520;
const DEFAULT_MAX_SUMMARY = 220;
const MAX_SLIDE_BODY_CHARS = 4000;
const MAX_SLIDE_SUMMARY_CHARS = 1000;
const MAX_CHAPTER_LABEL_CHARS = 80;
const KEYPOINT_CUE = /^(key takeaway|summary|theorem|definition|note|rule|principle)\b/i;
const CHAPTER_PREFIX_STRIP = /^(chapter|part|section)\s+(\d+|[ivxlcdm]+)\s*[:\-–—.]?\s*/i;
const STANDALONE_PAGE_MARKER = /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+|\d{1,5})$/i;

function isSafeImageUri(uri: string): boolean {
  const trimmed = uri.trim();
  const lower = trimmed.toLowerCase();
  return trimmed.length > 0 && !lower.startsWith('data:') && !lower.startsWith('javascript:');
}

function chunkParagraph(text: string, maxChars: number): string[] {
  const cleaned = cleanText(text);
  if (!cleaned) {
    return [];
  }
  if (cleaned.length <= maxChars) {
    return [cleaned];
  }

  const sentences = splitIntoSentences(cleaned);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      // Split unusually long run-on sentences cleanly on word boundaries
      const words = sentence.split(/\s+/);
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (candidate.length > maxChars && line) {
          chunks.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) {
        current = line;
      }
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }

  if (current) {
    chunks.push(current);
  }
  return chunks;
}

function classifyVariant(
  isChapter: boolean,
  heading: string | undefined,
  body: string,
): ReelSlideVariant {
  if (isChapter) {
    return 'chapter';
  }
  if (heading && KEYPOINT_CUE.test(heading)) {
    return 'keypoint';
  }
  if (KEYPOINT_CUE.test(body)) {
    return 'keypoint';
  }
  if (!heading && body.length > 0 && body.length <= 120) {
    return 'quote';
  }
  return 'standard';
}

/**
 * Converts raw extracted PDF pages into viewport-fitted vertical Reel slides
 * with deterministic `(sourcePageIndex, blockOffset)` anchors.
 */
export function reflowPagesToSlides(
  pages: readonly RawPageInput[],
  options: ReflowOptions,
): ReelSlideOutput[] {
  const maxChars = Math.min(
    MAX_SLIDE_BODY_CHARS,
    Math.max(1, options.maxCharsPerSlide ?? DEFAULT_MAX_CHARS),
  );
  const maxSummary = Math.min(
    MAX_SLIDE_SUMMARY_CHARS,
    Math.max(1, options.maxSummaryChars ?? DEFAULT_MAX_SUMMARY),
  );
  const stripBoilerplate = options.stripHeadersFooters ?? true;
  const fixHyphens = options.repairHyphenation ?? true;

  const allFontSizes = pages.flatMap((p) => p.blocks.map((b) => b.fontSize));
  const medianFont = computeMedianFontSize(allFontSizes);
  const boilerplateKeys = stripBoilerplate
    ? detectRepeatedHeadersFooters(pages)
    : new Set<string>();

  const slides: ReelSlideOutput[] = [];
  let activeChapterLabel: string | undefined;
  let chapterCounter = 0;

  for (const page of pages) {
    const ordered = sortBlocksByReadingOrder(page.blocks, page.width);
    const filtered = ordered.filter((block) => {
      const cleaned = cleanText(block.text);
      if (!cleaned) {
        return false;
      }
      if (!stripBoilerplate) {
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
      return !boilerplateKeys.has(normalizeHeaderFooterKey(cleaned));
    });

    const safeImages = (page.imageUris ?? []).filter(isSafeImageUri);
    let imageCursor = 0;

    let pendingHeading: string | undefined;
    let pendingIsChapter = false;
    let pendingOffset = 0;
    let pendingParagraphs: string[] = [];

    const flush = () => {
      const joinedBody = pendingParagraphs.join(' ').trim();
      if (!pendingHeading && !joinedBody) {
        return;
      }

      const chunks = joinedBody ? chunkParagraph(joinedBody, maxChars) : [''];
      for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx += 1) {
        const chunkBody = chunks[chunkIdx] ?? '';
        const isFirstChunk = chunkIdx === 0;
        const slideHeading = isFirstChunk ? pendingHeading : undefined;
        const imageUri =
          isFirstChunk && imageCursor < safeImages.length
            ? safeImages[imageCursor++]
            : undefined;
        const variant = classifyVariant(
          isFirstChunk && pendingIsChapter,
          slideHeading,
          chunkBody,
        );
        const index = slides.length;
        const summary = chunkBody
          ? summarizeForKeyPoints(chunkBody, maxSummary)
          : (slideHeading ?? '');
        const takeaway = extractTakeaway(chunkBody, slideHeading);

        slides.push({
          id: `${options.documentId}:${index}`,
          kind: imageUri ? (chunkBody || slideHeading ? 'mixed' : 'image') : 'text',
          variant,
          label: variant === 'chapter' ? String(chapterCounter).padStart(2, '0') : undefined,
          chapterLabel: activeChapterLabel ?? `Page ${page.pageIndex + 1}`,
          heading: slideHeading,
          summary,
          body: chunkBody,
          takeaway,
          imageUri,
          anchor: {
            documentId: options.documentId,
            sourcePageIndex: page.pageIndex,
            blockOffset: pendingOffset,
          },
        });
      }

      pendingHeading = undefined;
      pendingIsChapter = false;
      pendingParagraphs = [];
    };

    for (let blockIdx = 0; blockIdx < filtered.length; blockIdx += 1) {
      const block = filtered[blockIdx]!;
      const normalized = fixHyphens
        ? repairHyphenation(cleanText(block.text))
        : cleanText(block.text);
      if (!normalized) {
        continue;
      }

      if (isHeadingBlock(block, medianFont)) {
        flush();
        pendingHeading = normalized;
        pendingOffset = blockIdx;
        pendingIsChapter = isChapterHeading(normalized, block.fontSize, medianFont);
        if (pendingIsChapter) {
          chapterCounter += 1;
          const stripped = normalized.replace(CHAPTER_PREFIX_STRIP, '').trim();
          const labelTitle = stripped || normalized;
          activeChapterLabel = truncateAtWordBoundary(
            `Ch. ${String(chapterCounter).padStart(2, '0')} · ${labelTitle}`,
            MAX_CHAPTER_LABEL_CHARS,
          );
        }
        continue;
      }

      if (KEYPOINT_CUE.test(normalized) && pendingParagraphs.length > 0) {
        flush();
      }

      if (!pendingHeading && pendingParagraphs.length === 0) {
        pendingOffset = blockIdx;
      }
      pendingParagraphs.push(normalized);

      const totalPending = pendingParagraphs.join(' ').length;
      if (totalPending >= maxChars) {
        flush();
      }
    }

    flush();

    // Emit image-only slides for any remaining rasterized figures on the page
    while (imageCursor < safeImages.length) {
      const imageUri = safeImages[imageCursor++]!;
      const index = slides.length;
      slides.push({
        id: `${options.documentId}:${index}`,
        kind: 'image',
        variant: 'standard',
        chapterLabel: activeChapterLabel ?? `Page ${page.pageIndex + 1}`,
        heading: `Figure from page ${page.pageIndex + 1}`,
        summary: `Source figure on page ${page.pageIndex + 1}.`,
        body: `Embedded figure extracted from page ${page.pageIndex + 1}.`,
        takeaway: `Inspect source page ${page.pageIndex + 1} for full figure resolution.`,
        imageUri,
        anchor: {
          documentId: options.documentId,
          sourcePageIndex: page.pageIndex,
          blockOffset: filtered.length + imageCursor - 1,
        },
      });
    }
  }

  return slides;
}
