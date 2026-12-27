import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import {
  HEADER_BAND_RATIO,
  FOOTER_BAND_RATIO,
  type RawPageInput,
  type RawTextBlock,
} from '@scroll/reel-core';

/**
 * Minimal structural subset of pdf.js TextContent types.
 * Keeps this adapter pure TypeScript (testable in Node/Vitest, zero pdfjs-dist import).
 */
export interface PdfJsTextItemLike {
  str: string;
  transform: readonly number[];
  width: number;
  height: number;
  fontName?: string;
  hasEOL?: boolean;
}

export interface PdfJsTextStyleLike {
  fontFamily?: string;
}

export interface PdfJsTextContentLike {
  items: readonly unknown[];
  styles?: Record<string, PdfJsTextStyleLike | undefined>;
}

interface PositionedRun {
  str: string;
  x: number;
  y: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  fontSize: number;
  isBold: boolean;
  hasEOL: boolean;
}

interface LineGroup {
  x: number;
  y: number;
  right: number;
  bottom: number;
  fontSize: number;
  isBold: boolean;
  text: string;
  multiColumnRow: boolean;
}

const BOLD_FONT_PATTERN = /(bold|black|semibold|demi|heavy|medi\b)/i;
const STANDALONE_PAGE_NUMBER_PATTERN =
  /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+|\d{1,5})$/i;
const LIST_LINE_START_PATTERN = /^(?:[•◦▪‣∙·\-*–—]\s+|\d+[.)]\s+|\([a-z0-9]+\)\s+)/i;

function isListItemStart(text: string): boolean {
  return LIST_LINE_START_PATTERN.test(text.trim());
}

export function isPdfJsTextItem(candidate: unknown): candidate is PdfJsTextItemLike {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.str === 'string' &&
    Array.isArray(obj.transform) &&
    obj.transform.length >= 6 &&
    typeof obj.width === 'number' &&
    typeof obj.height === 'number'
  );
}

function applyAffine(
  matrix: readonly number[],
  px: number,
  py: number,
): [number, number] {
  const a = matrix[0] ?? 1;
  const b = matrix[1] ?? 0;
  const c = matrix[2] ?? 0;
  const d = matrix[3] ?? 1;
  const e = matrix[4] ?? 0;
  const f = matrix[5] ?? 0;
  return [a * px + c * py + e, b * px + d * py + f];
}

function resolveFontSize(
  item: PdfJsTextItemLike,
  viewportTransform: readonly number[],
): number {
  const tx = item.transform[0] ?? 0;
  const ty = item.transform[1] ?? 0;
  const sx = item.transform[2] ?? 0;
  const sy = item.transform[3] ?? 0;
  const vpScaleX = Math.hypot(viewportTransform[0] ?? 1, viewportTransform[1] ?? 0) || 1;
  const vpScaleY = Math.hypot(viewportTransform[2] ?? 0, viewportTransform[3] ?? 1) || 1;
  const scaleY = Math.hypot(sx, sy) * vpScaleY;
  const scaleX = Math.hypot(tx, ty) * vpScaleX;
  const raw =
    Math.abs(item.height) > 0.5
      ? Math.abs(item.height) * vpScaleY
      : scaleY || scaleX || 12;
  return Number.isFinite(raw) && raw > 0 ? raw : 12;
}

/**
 * Transforms a PDF text item's local box into top-left viewport coordinates using
 * PDF.js's exact `viewport.transform` matrix — handles 0°, 90°, 180°, 270° rotation,
 * landscape pages, and non-default CropBox/MediaBox origins accurately.
 */
function transformItemBounds(
  item: PdfJsTextItemLike,
  viewportTransform: readonly number[],
  fontSize: number,
): { x: number; y: number; right: number; bottom: number; width: number; height: number } {
  const a = Number.isFinite(item.transform[0]) ? item.transform[0]! : 1;
  const b = Number.isFinite(item.transform[1]) ? item.transform[1]! : 0;
  const c = Number.isFinite(item.transform[2]) ? item.transform[2]! : 0;
  const d = Number.isFinite(item.transform[3]) ? item.transform[3]! : 1;
  const tx = Number.isFinite(item.transform[4]) ? item.transform[4]! : 0;
  const ty = Number.isFinite(item.transform[5]) ? item.transform[5]! : 0;

  const rawWidth = Number.isFinite(item.width) ? item.width : 0;
  const rawHeight =
    Math.abs(item.height) > 0.5 ? Math.abs(item.height) : fontSize;

  const baseLen = Math.hypot(a, b) || 1;
  const upLen = Math.hypot(c, d) || 1;
  const dirX = (a / baseLen) * rawWidth;
  const dirY = (b / baseLen) * rawWidth;
  const upX = (c / upLen) * rawHeight;
  const upY = (d / upLen) * rawHeight;

  const p0 = applyAffine(viewportTransform, tx, ty);
  const p1 = applyAffine(viewportTransform, tx + dirX, ty + dirY);
  const p2 = applyAffine(viewportTransform, tx + upX, ty + upY);
  const p3 = applyAffine(viewportTransform, tx + dirX + upX, ty + dirY + upY);

  const xs = [p0[0], p1[0], p2[0], p3[0]];
  const ys = [p0[1], p1[1], p2[1], p3[1]];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    x: minX,
    y: minY,
    right: maxX,
    bottom: maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(fontSize, maxY - minY),
  };
}

function isBoldFont(
  fontName: string | undefined,
  styles: Record<string, PdfJsTextStyleLike | undefined> | undefined,
): boolean {
  if (!fontName) {
    return false;
  }
  if (BOLD_FONT_PATTERN.test(fontName)) {
    return true;
  }
  const family = styles?.[fontName]?.fontFamily;
  return Boolean(family && BOLD_FONT_PATTERN.test(family));
}

function joinRunsText(
  currentText: string,
  nextStr: string,
  gapPx: number,
  fontSize: number,
): string {
  const next = nextStr.trimStart();
  if (!next) {
    return currentText;
  }
  if (!currentText) {
    return next;
  }
  if (currentText.endsWith(' ') || currentText.endsWith('-')) {
    return `${currentText}${next}`;
  }
  const needsSpace = gapPx > Math.max(1.5, fontSize * 0.16);
  return needsSpace ? `${currentText} ${next}` : `${currentText}${next}`;
}

function isStandalonePageMarker(
  text: string,
  y: number,
  bottom: number,
  pageHeight: number,
): boolean {
  if (pageHeight <= 0) {
    return false;
  }
  const inBand =
    y <= pageHeight * HEADER_BAND_RATIO || bottom >= pageHeight * FOOTER_BAND_RATIO;
  if (!inBand) {
    return false;
  }
  return STANDALONE_PAGE_NUMBER_PATTERN.test(text.trim());
}

/**
 * 3-stage spatial converter from pdf.js text content into top-left `RawPageInput`:
 * 1. Runs: transform every item's bounding box through `viewport.transform`
 *    (handles 0°/90°/180°/270°, landscape, and CropBox offsets).
 * 2. Lines: group adjacent runs on the same baseline without crossing column/table gutters;
 *    tag rows that share a baseline with multiple separate cells (`multiColumnRow`).
 * 3. Regions & Paragraphs: cluster lines within the same column region, keeping
 *    footnotes, sidebars, table cells, captions, and separate columns isolated.
 */
export interface PdfJsPageConvertResult {
  page: RawPageInput;
  truncatedKind?: 'text-items' | 'page-chars';
  removedPageMarkers: string[];
}

export function convertPdfJsTextContentToPageDetailed(params: {
  pageIndex: number;
  pageWidth: number;
  pageHeight: number;
  viewportTransform?: readonly number[];
  textContent: PdfJsTextContentLike;
  maxTextItems?: number;
  maxPageChars?: number;
}): PdfJsPageConvertResult {
  const {
    pageIndex,
    pageWidth,
    pageHeight,
    textContent,
    maxTextItems = PDF_SECURITY_LIMITS.maxTextItemsPerPage,
    maxPageChars = 250_000,
  } = params;
  const vpTransform: readonly number[] =
    params.viewportTransform && params.viewportTransform.length >= 6
      ? params.viewportTransform
      : [1, 0, 0, -1, 0, pageHeight];

  // Stage 1: Viewport-transformed positioned runs.
  const runs: PositionedRun[] = [];
  const itemLimit = Math.min(textContent.items.length, Math.max(0, maxTextItems));
  let inspectedChars = 0;
  let truncatedKind: 'text-items' | 'page-chars' | undefined =
    textContent.items.length > itemLimit ? 'text-items' : undefined;

  for (let idx = 0; idx < itemLimit; idx += 1) {
    const rawItem = textContent.items[idx];
    if (!isPdfJsTextItem(rawItem)) {
      continue;
    }
    const str = rawItem.str.replace(/\u00a0/g, ' ');
    if (str.trim().length === 0) {
      continue;
    }
    if (inspectedChars + str.length > maxPageChars && runs.length > 0) {
      truncatedKind = truncatedKind ?? 'page-chars';
      break;
    }
    const clipped =
      inspectedChars + str.length > maxPageChars
        ? str.slice(0, Math.max(0, maxPageChars - inspectedChars))
        : str;
    if (clipped.trim().length === 0) {
      break;
    }
    inspectedChars += clipped.length;

    const fontSize = resolveFontSize(rawItem, vpTransform);
    const bounds = transformItemBounds(rawItem, vpTransform, fontSize);

    runs.push({
      str: clipped,
      x: bounds.x,
      y: bounds.y,
      right: bounds.right,
      bottom: bounds.bottom,
      width: bounds.width,
      height: bounds.height,
      fontSize,
      isBold: isBoldFont(rawItem.fontName, textContent.styles),
      hasEOL: Boolean(rawItem.hasEOL),
    });

    if (inspectedChars >= maxPageChars) {
      if (idx + 1 < itemLimit) {
        truncatedKind = truncatedKind ?? 'page-chars';
      }
      break;
    }
  }

  if (runs.length === 0) {
    return { page: { pageIndex, width: pageWidth, height: pageHeight, blocks: [] }, truncatedKind, removedPageMarkers: [] };
  }

  // Sort top-to-bottom, then left-to-right in viewport coordinates.
  runs.sort((a, b) => {
    const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.y - b.y) > tol) {
      return a.y - b.y;
    }
    return a.x - b.x;
  });

  // Stage 2: Group runs into baseline lines WITHOUT merging across column/table gutters.
  const lines: LineGroup[] = [];
  for (const run of runs) {
    const prev = lines[lines.length - 1];
    const gapPx = prev ? run.x - prev.right : Number.POSITIVE_INFINITY;
    const sameBaseline =
      prev !== undefined &&
      Math.abs(run.y - prev.y) <= Math.max(2, Math.min(run.fontSize, prev.fontSize) * 0.45);
    const maxInlineGap = prev ? Math.max(prev.fontSize * 1.9, 20) : 0;
    const sameStyle =
      prev !== undefined &&
      Math.abs(run.fontSize - prev.fontSize) <= Math.max(1.5, prev.fontSize * 0.15) &&
      run.isBold === prev.isBold;

    const isTocPageNumberBridge =
      prev !== undefined &&
      sameBaseline &&
      gapPx > maxInlineGap &&
      run.width < run.fontSize * 4.5 &&
      /^(?:\d{1,5}|[ivxlcdm]{1,6})$/i.test(run.str.trim()) &&
      prev.text.length <= 80 &&
      (/(?:\.\s*){2,}$/.test(prev.text) ||
        (pageWidth > 0 && prev.x < pageWidth * 0.35 && run.x > pageWidth * 0.65));

    if (prev && sameBaseline && sameStyle && gapPx >= -4 && gapPx <= maxInlineGap) {
      prev.text = joinRunsText(prev.text, run.str, gapPx, prev.fontSize);
      prev.right = Math.max(prev.right, run.right);
      prev.bottom = Math.max(prev.bottom, run.bottom);
      prev.fontSize = Math.max(prev.fontSize, run.fontSize);
    } else if (prev && isTocPageNumberBridge) {
      const cleanedLabel = prev.text.replace(/\s*(?:\.\s*){2,}$/, '').trim();
      prev.text = `${cleanedLabel} · ${run.str.trim()}`;
      prev.right = Math.max(prev.right, run.right);
      prev.bottom = Math.max(prev.bottom, run.bottom);
    } else {
      lines.push({
        x: run.x,
        y: run.y,
        right: run.right,
        bottom: run.bottom,
        fontSize: run.fontSize,
        isBold: run.isBold,
        text: run.str.trim(),
        multiColumnRow: false,
      });
    }
  }

  // Filter standalone header/footer page numbers (e.g. "Page 4 of 12", "14").
  const removedPageMarkers: string[] = [];
  const meaningfulLines = lines.filter((line) => {
    if (line.text.length === 0) return false;
    if (isStandalonePageMarker(line.text, line.y, line.bottom, pageHeight)) {
      removedPageMarkers.push(line.text);
      return false;
    }
    return true;
  });

  // Identify rows sharing a baseline across separated horizontal cells (tables, sidebars, columns).
  for (let i = 0; i < meaningfulLines.length; i += 1) {
    const a = meaningfulLines[i]!;
    for (let j = i + 1; j < meaningfulLines.length; j += 1) {
      const b = meaningfulLines[j]!;
      const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
      if (Math.abs(a.y - b.y) > tol) {
        break;
      }
      if (b.x - a.right > Math.max(14, a.fontSize * 1.2)) {
        a.multiColumnRow = true;
        b.multiColumnRow = true;
      }
    }
  }

  // Stage 3: Group lines into isolated regions / paragraphs.
  // Lines belong to the same paragraph only when they share column alignment,
  // horizontal projection, band (header/body/footer), font/style, and tight vertical leading.
  const blocks: RawTextBlock[] = [];
  const blockMultiColFlags: boolean[] = [];

  const getBand = (y: number, bottom: number): 'header' | 'body' | 'footer' => {
    if (pageHeight <= 0) return 'body';
    if (y <= pageHeight * HEADER_BAND_RATIO) return 'header';
    if (bottom >= pageHeight * FOOTER_BAND_RATIO) return 'footer';
    return 'body';
  };

  for (const line of meaningfulLines) {
    const lineStartsList = isListItemStart(line.text);
    const lineBand = getBand(line.y, line.bottom);
    let matchedIdx = -1;

    if (!lineStartsList) {
      const lookbackStart = Math.max(0, blocks.length - 8);
      for (let i = blocks.length - 1; i >= lookbackStart; i -= 1) {
        const candidate = blocks[i]!;
        const candBottom = candidate.y + candidate.height;
        const candRight = candidate.x + candidate.width;
        const vGap = line.y - candBottom;
        const candBand = getBand(candidate.y, candBottom);

        if (candBand !== lineBand) {
          continue;
        }

        // Prevent merging cells across distinct table/sidebar/column rows unless both share
        // tight left-edge alignment in the exact same column.
        const leftDelta = Math.abs(line.x - candidate.x);
        const sameColumn = leftDelta <= Math.max(12, candidate.fontSize * 1.1);
        const hasHorizontalOverlap =
          Math.min(line.right, candRight) > Math.max(line.x, candidate.x);
        if (!sameColumn || !hasHorizontalOverlap) {
          continue;
        }

        // Do not mix a multi-column/table row line with a full-width prose/caption block.
        if (Boolean(blockMultiColFlags[i]) !== line.multiColumnRow) {
          continue;
        }

        const sameFontBand =
          Math.abs(line.fontSize - candidate.fontSize) <=
            Math.max(1.2, candidate.fontSize * 0.12) &&
          Boolean(candidate.isBold) === line.isBold;
        const maxLineGap = Math.max(candidate.fontSize * 0.55, 7);
        const looksLikeParagraphBreak =
          /[.!?]["”’']?$/.test(candidate.text.trim()) &&
          (vGap > candidate.fontSize * 0.42 || line.x - candidate.x > 8);
        const candidateIsList = isListItemStart(candidate.text);

        if (
          sameFontBand &&
          !candidateIsList &&
          !looksLikeParagraphBreak &&
          vGap >= -4 &&
          vGap <= maxLineGap
        ) {
          matchedIdx = i;
          break;
        }
      }
    }

    if (matchedIdx >= 0) {
      const matched = blocks[matchedIdx]!;
      const prevRight = matched.x + matched.width;
      matched.text = `${matched.text}\n${line.text}`;
      matched.x = Math.min(matched.x, line.x);
      matched.width = Math.max(prevRight, line.right) - matched.x;
      matched.height = Math.max(matched.height, line.bottom - matched.y);
      matched.fontSize = Math.max(matched.fontSize, line.fontSize);
    } else {
      blocks.push({
        text: line.text,
        x: line.x,
        y: line.y,
        width: Math.max(0, line.right - line.x),
        height: Math.max(0, line.bottom - line.y),
        fontSize: line.fontSize,
        isBold: line.isBold,
      });
      blockMultiColFlags.push(line.multiColumnRow);
    }
  }

  return {
    page: {
      pageIndex,
      width: pageWidth,
      height: pageHeight,
      blocks,
    },
    truncatedKind,
    removedPageMarkers,
  };
}

export function convertPdfJsTextContentToPage(params: {
  pageIndex: number;
  pageWidth: number;
  pageHeight: number;
  viewportTransform?: readonly number[];
  textContent: PdfJsTextContentLike;
  maxTextItems?: number;
  maxPageChars?: number;
}): RawPageInput {
  return convertPdfJsTextContentToPageDetailed(params).page;
}
