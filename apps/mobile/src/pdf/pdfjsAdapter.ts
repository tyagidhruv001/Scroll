import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import { HEADER_BAND_RATIO, FOOTER_BAND_RATIO, type RawPageInput, type RawTextBlock } from '@scroll/reel-core';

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
}

const BOLD_FONT_PATTERN = /(bold|black|semibold|demi|heavy|medi\b)/i;
const STANDALONE_PAGE_NUMBER_PATTERN = /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+|\d{1,5})$/i;
const LIST_LINE_START_PATTERN = /^(?:[•◦▪‣∙·\-*–—]\s+|\d+[.)]\s+|\([a-z0-9]+\)\s+)/i;

function isListItemStart(text: string): boolean {
  return LIST_LINE_START_PATTERN.test(text.trim());
}

function isTextItem(candidate: unknown): candidate is PdfJsTextItemLike {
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

function resolveFontSize(item: PdfJsTextItemLike): number {
  const tx = item.transform[0] ?? 0;
  const ty = item.transform[1] ?? 0;
  const sx = item.transform[2] ?? 0;
  const sy = item.transform[3] ?? 0;
  const scaleY = Math.hypot(sx, sy);
  const scaleX = Math.hypot(tx, ty);
  const raw = Math.abs(item.height) > 0.5 ? Math.abs(item.height) : scaleY || scaleX || 12;
  return Number.isFinite(raw) && raw > 0 ? raw : 12;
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

function joinRunsText(currentText: string, nextStr: string, gapPx: number, fontSize: number): string {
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
  // Insert a space when pdf.js omits whitespace between positioned spans.
  const needsSpace = gapPx > Math.max(1.5, fontSize * 0.16);
  return needsSpace ? `${currentText} ${next}` : `${currentText}${next}`;
}

function isStandalonePageMarker(text: string, y: number, bottom: number, pageHeight: number): boolean {
  if (pageHeight <= 0) {
    return false;
  }
  const inBand = y <= pageHeight * HEADER_BAND_RATIO || bottom >= pageHeight * FOOTER_BAND_RATIO;
  if (!inBand) {
    return false;
  }
  return STANDALONE_PAGE_NUMBER_PATTERN.test(text.trim());
}

/**
 * Converts pdf.js `getTextContent()` output into top-left `RawPageInput` blocks
 * suitable for `@scroll/reel-core`'s `reflowPagesToSlides`.
 */
export function convertPdfJsTextContentToPage(params: {
  pageIndex: number;
  pageWidth: number;
  pageHeight: number;
  textContent: PdfJsTextContentLike;
  maxTextItems?: number;
  maxPageChars?: number;
}): RawPageInput {
  const {
    pageIndex,
    pageWidth,
    pageHeight,
    textContent,
    maxTextItems = PDF_SECURITY_LIMITS.maxTextItemsPerPage,
    maxPageChars = 250_000,
  } = params;
  const runs: PositionedRun[] = [];
  const itemLimit = Math.min(textContent.items.length, Math.max(1, maxTextItems));
  let inspectedChars = 0;

  for (let idx = 0; idx < itemLimit; idx += 1) {
    const rawItem = textContent.items[idx];
    if (!isTextItem(rawItem)) {
      continue;
    }
    const str = rawItem.str.replace(/\u00a0/g, ' ');
    if (str.trim().length === 0) {
      continue;
    }
    inspectedChars += str.length;
    if (inspectedChars > maxPageChars) {
      break;
    }
    const fontSize = resolveFontSize(rawItem);
    const height = Math.max(fontSize, Math.abs(rawItem.height) || fontSize);
    const x = Number.isFinite(rawItem.transform[4]) ? rawItem.transform[4]! : 0;
    const pdfY = Number.isFinite(rawItem.transform[5]) ? rawItem.transform[5]! : 0;
    const topY = pageHeight > 0 ? Math.max(0, pageHeight - pdfY - height) : Math.max(0, pdfY);
    const width = Math.max(0, Number.isFinite(rawItem.width) ? rawItem.width : 0);

    runs.push({
      str,
      x,
      y: topY,
      width,
      height,
      fontSize,
      isBold: isBoldFont(rawItem.fontName, textContent.styles),
      hasEOL: Boolean(rawItem.hasEOL),
    });
  }

  if (runs.length === 0) {
    return { pageIndex, width: pageWidth, height: pageHeight, blocks: [] };
  }

  // Sort top-to-bottom, then left-to-right to reconstruct visual lines cleanly.
  runs.sort((a, b) => {
    const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.y - b.y) > tol) {
      return a.y - b.y;
    }
    return a.x - b.x;
  });

  // Step 1: Merge horizontally adjacent spans on the same baseline WITHOUT crossing column gutters.
  const lines: LineGroup[] = [];
  for (const run of runs) {
    const prev = lines[lines.length - 1];
    const gapPx = prev ? run.x - prev.right : Number.POSITIVE_INFINITY;
    const sameBaseline =
      prev !== undefined &&
      Math.abs(run.y - prev.y) <= Math.max(2, Math.min(run.fontSize, prev.fontSize) * 0.45);
    const maxInlineGap = prev ? Math.max(prev.fontSize * 2.2, 24) : 0;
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
      prev.right = Math.max(prev.right, run.x + run.width);
      prev.bottom = Math.max(prev.bottom, run.y + run.height);
      prev.fontSize = Math.max(prev.fontSize, run.fontSize);
    } else if (prev && isTocPageNumberBridge) {
      const cleanedLabel = prev.text.replace(/\s*(?:\.\s*){2,}$/, '').trim();
      prev.text = `${cleanedLabel} · ${run.str.trim()}`;
      prev.right = Math.max(prev.right, run.x + run.width);
      prev.bottom = Math.max(prev.bottom, run.y + run.height);
    } else {
      lines.push({
        x: run.x,
        y: run.y,
        right: run.x + run.width,
        bottom: run.y + run.height,
        fontSize: run.fontSize,
        isBold: run.isBold,
        text: run.str.trim(),
      });
    }
  }

  // Filter standalone header/footer page numbers (e.g. "Page 4 of 12", "14").
  const meaningfulLines = lines.filter(
    (line) =>
      line.text.length > 0 &&
      !isStandalonePageMarker(line.text, line.y, line.bottom, pageHeight),
  );

  // Step 2: Merge wrapped lines inside the same column & typography band into paragraph blocks.
  // Look back up to 8 recent blocks so interleaved 2- or 3-column lines still coalesce per column.
  // Keep real paragraph breaks and list markers separated so downstream reflow preserves structure.
  const blocks: RawTextBlock[] = [];
  for (const line of meaningfulLines) {
    const lineStartsList = isListItemStart(line.text);
    let matched: RawTextBlock | undefined;
    if (!lineStartsList) {
      const lookbackStart = Math.max(0, blocks.length - 8);
      for (let i = blocks.length - 1; i >= lookbackStart; i -= 1) {
        const candidate = blocks[i]!;
        const vGap = line.y - (candidate.y + candidate.height);
        const sameColumn =
          Math.abs(line.x - candidate.x) <= Math.max(12, candidate.fontSize * 1.1);
        const sameFontBand =
          Math.abs(line.fontSize - candidate.fontSize) <= Math.max(1.2, candidate.fontSize * 0.12) &&
          Boolean(candidate.isBold) === line.isBold;
        const maxLineGap = Math.max(candidate.fontSize * 0.55, 7);
        const looksLikeParagraphBreak =
          /[.!?]$/.test(candidate.text.trim()) &&
          (vGap > candidate.fontSize * 0.42 || line.x - candidate.x > 8);
        const candidateIsList = isListItemStart(candidate.text);

        if (
          sameColumn &&
          sameFontBand &&
          !candidateIsList &&
          !looksLikeParagraphBreak &&
          vGap >= -4 &&
          vGap <= maxLineGap
        ) {
          matched = candidate;
          break;
        }
      }
    }

    if (matched) {
      const prevRight = matched.x + matched.width;
      const lineRight = line.right;
      matched.text = `${matched.text}\n${line.text}`;
      matched.x = Math.min(matched.x, line.x);
      matched.width = Math.max(prevRight, lineRight) - matched.x;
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
    }
  }

  return {
    pageIndex,
    width: pageWidth,
    height: pageHeight,
    blocks,
  };
}
