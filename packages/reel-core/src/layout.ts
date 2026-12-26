import { normalizeHeaderFooterKey } from './text';
import type { RawPageInput, RawTextBlock } from './types';

export const HEADER_BAND_RATIO = 0.12;
export const FOOTER_BAND_RATIO = 0.88;
const Y_LINE_TOLERANCE = 6;

function isFullWidthBlock(block: RawTextBlock, pageWidth: number): boolean {
  if (pageWidth <= 0) {
    return true;
  }
  return block.width >= pageWidth * 0.62;
}

const PAGE_REF_ONLY_PATTERN = /^(?:\d{1,5}|[ivxlcdm]{1,6}|p\.?\s*\d+)$/i;

function isTwoColumnSplit(
  leftCol: readonly RawTextBlock[],
  rightCol: readonly RawTextBlock[],
): boolean {
  if (leftCol.length < 2 || rightCol.length < 2) {
    return false;
  }
  // Avoid treating Table of Contents / Index pages (labels left, page numbers right) as 2-column prose.
  const substantiveRight = rightCol.filter(
    (b) => !PAGE_REF_ONLY_PATTERN.test(b.text.trim()),
  );
  return substantiveRight.length >= 2;
}

/**
 * Sorts extracted PDF text blocks into natural reading order.
 * Detects 2-column splits via the page center gutter while keeping full-width
 * banners/titles above columns, full-width footnotes below columns, and TOC rows paired.
 */
export function sortBlocksByReadingOrder(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
): RawTextBlock[] {
  if (blocks.length <= 1 || pageWidth <= 0) {
    return [...blocks];
  }

  const centerX = pageWidth * 0.5;
  const narrow = blocks.filter((b) => !isFullWidthBlock(b, pageWidth));

  const leftCol = narrow.filter((b) => b.x + b.width * 0.5 < centerX && b.x + b.width <= pageWidth * 0.56);
  const leftSet = new Set(leftCol);
  const rightCol = narrow.filter((b) => !leftSet.has(b) && b.x >= pageWidth * 0.44);

  const hasTwoColumns = isTwoColumnSplit(leftCol, rightCol);

  const yxSort = (a: RawTextBlock, b: RawTextBlock): number => {
    if (Math.abs(a.y - b.y) > Y_LINE_TOLERANCE) {
      return a.y - b.y;
    }
    return a.x - b.x;
  };

  if (!hasTwoColumns) {
    return [...blocks].sort(yxSort);
  }

  const rightSet = new Set(rightCol);
  const colTop = Math.min(...leftCol.map((b) => b.y), ...rightCol.map((b) => b.y));
  const colBottom = Math.max(
    ...leftCol.map((b) => b.y + b.height),
    ...rightCol.map((b) => b.y + b.height),
  );

  const headerBand: RawTextBlock[] = [];
  const footerBand: RawTextBlock[] = [];
  const middleOther: RawTextBlock[] = [];

  for (const block of blocks) {
    if (leftSet.has(block) || rightSet.has(block)) {
      continue;
    }
    if (block.y + block.height <= colTop + Y_LINE_TOLERANCE) {
      headerBand.push(block);
    } else if (block.y >= colBottom - Y_LINE_TOLERANCE) {
      footerBand.push(block);
    } else {
      middleOther.push(block);
    }
  }

  return [
    ...headerBand.sort(yxSort),
    ...leftCol.sort(yxSort),
    ...middleOther.sort(yxSort),
    ...rightCol.sort(yxSort),
    ...footerBand.sort(yxSort),
  ];
}

/**
 * Finds normalized running header/footer strings that repeat across at least
 * half of all pages (minimum 2 pages), ignoring volatile digits like page numbers.
 */
export function detectRepeatedHeadersFooters(
  pages: readonly RawPageInput[],
): Set<string> {
  const repeated = new Set<string>();
  if (pages.length < 2) {
    return repeated;
  }

  const pageCounts = new Map<string, Set<number>>();

  for (const page of pages) {
    if (page.height <= 0) {
      continue;
    }
    const headerMaxY = page.height * HEADER_BAND_RATIO;
    const footerMinY = page.height * FOOTER_BAND_RATIO;

    for (const block of page.blocks) {
      const inBand = block.y <= headerMaxY || block.y + block.height >= footerMinY;
      if (!inBand) {
        continue;
      }
      const key = normalizeHeaderFooterKey(block.text);
      if (key.length < 2) {
        continue;
      }
      let pagesSeen = pageCounts.get(key);
      if (!pagesSeen) {
        pagesSeen = new Set<number>();
        pageCounts.set(key, pagesSeen);
      }
      pagesSeen.add(page.pageIndex);
    }
  }

  const threshold = Math.max(2, Math.ceil(pages.length * 0.5));
  for (const [key, seen] of pageCounts.entries()) {
    if (seen.size >= threshold) {
      repeated.add(key);
    }
  }
  return repeated;
}
