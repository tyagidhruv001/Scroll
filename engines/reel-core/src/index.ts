/**
 * Pure TypeScript PDF-to-Reel core (zero RN / Node / DOM / Drizzle / Zod imports).
 */
export const REEL_CORE_VERSION = '0.1.0';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

/**
 * Checks whether the leading bytes match the required `%PDF-` signature.
 */
export function hasPdfMagicBytes(header: Uint8Array): boolean {
  if (header.byteLength < PDF_MAGIC.length) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC.length; i += 1) {
    if (header[i] !== PDF_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

export type {
  BlockSourceMeta,
  ContentBlock,
  EquationBlock,
  HeadingBlock,
  ImageBlock,
  ListBlock,
  ParagraphBlock,
  QuoteBlock,
  RawPageInput,
  RawTextBlock,
  ReelSlideAnchor,
  ReelSlideKind,
  ReelSlideOutput,
  ReelSlideVariant,
  ReflowOptions,
  RemovedBoilerplateBlock,
  TableBlock,
  TableRow,
  TocBlock,
} from './types';

export {
  buildContentBlocks,
  formatContentBlock,
  formatContentBlocks,
  splitOversizedBlock,
} from './blocks';

export {
  FOOTER_BAND_RATIO,
  HEADER_BAND_RATIO,
  analyzePageRegions,
  detectRepeatedHeadersFooters,
  scoreRepeatedHeadersFooters,
  sortBlocksByReadingOrder,
} from './layout';
export type { BoilerplateStats, LayoutRegionNode } from './layout';
export {
  cleanText,
  computeMedianFontSize,
  isChapterHeading,
  isExplicitChapterHeading,
  normalizePdfTextArtifacts,
  repairHyphenationPreservingLines,
  sliceUtf16Safe,
  isContinuationParagraphStart,
  isHeadingBlock,
  isUnfinishedParagraphEnd,
  normalizeHeaderFooterKey,
  normalizeUnicodeHyphens,
  repairHyphenation,
  splitIntoSentences,
  toDisplayTitleCase,
  truncateAtWordBoundary,
} from './text';
export {
  createStreamingReflow,
  reflowPagesToSlides,
  reflowPagesWithAudit,
} from './chunker';
export type { ReflowAuditResult, StreamingReflowProcessor } from './chunker';
export { countWrappedLines, repaginateSlidesForViewport } from './paginate';
export type {
  PaginatableSlide,
  RepaginatedSlide,
  ViewportFitOptions,
} from './paginate';
