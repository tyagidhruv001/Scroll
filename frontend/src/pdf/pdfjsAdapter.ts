import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import {
  HEADER_BAND_RATIO,
  FOOTER_BAND_RATIO,
  computeMedianFontSize,
  normalizePdfTextArtifacts,
  sliceUtf16Safe,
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
  dir?: string;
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
  isItalic: boolean;
  isRtl: boolean;
  hasEOL: boolean;
}

interface LineGroup {
  x: number;
  y: number;
  right: number;
  bottom: number;
  fontSize: number;
  fontSizeWeightedSum: number;
  boldChars: number;
  italicChars: number;
  totalChars: number;
  isBold: boolean;
  isItalic: boolean;
  isRtl: boolean;
  hasEOL: boolean;
  text: string;
  multiColumnRow: boolean;
}

const BOLD_FONT_PATTERN = /(bold|black|semibold|demi|heavy|medi\b)/i;
const ITALIC_FONT_PATTERN = /(italic|oblique|\bsl\b)/i;
const EXPLICIT_PAGE_MARKER_PATTERN =
  /^(page\s+\d+(\s*(of|\/)\s*\d+)?|\d+\s*(of|\/)\s*\d+)$/i;
const BARE_NUMBER_PATTERN = /^\d{1,5}$/;
const LIST_LINE_START_PATTERN = /^(?:[•◦▪‣∙·\-*–—]\s+|\d+[.)]\s+|\([a-z0-9]+\)\s+)/i;
const RTL_CHAR_PATTERN = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LTR_CHAR_PATTERN = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0900-\u097F]/g;

function isListItemStart(text: string): boolean {
  return LIST_LINE_START_PATTERN.test(text.trim());
}

function countMatches(text: string, re: RegExp): number {
  const m = text.match(re);
  return m ? m.length : 0;
}

function isRunRtl(item: PdfJsTextItemLike, text: string): boolean {
  if (item.dir === 'rtl') {
    return true;
  }
  if (item.dir === 'ltr') {
    return false;
  }
  const rtlCount = countMatches(text, RTL_CHAR_PATTERN);
  if (rtlCount === 0) {
    return false;
  }
  const ltrCount = countMatches(text, LTR_CHAR_PATTERN);
  return rtlCount > ltrCount;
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

function resolveFontFlags(
  fontName: string | undefined,
  styles: Record<string, PdfJsTextStyleLike | undefined> | undefined,
): { isBold: boolean; isItalic: boolean } {
  if (!fontName) {
    return { isBold: false, isItalic: false };
  }
  const family = styles?.[fontName]?.fontFamily ?? '';
  const combined = `${fontName} ${family}`;
  return {
    isBold: BOLD_FONT_PATTERN.test(combined),
    isItalic: ITALIC_FONT_PATTERN.test(combined),
  };
}

function joinRunsText(
  currentText: string,
  rawNextStr: string,
  gapPx: number,
  fontSize: number,
  isSuperOrSub: boolean,
): string {
  const hadLeadingSpace = /^\s/.test(rawNextStr);
  const next = rawNextStr.trimStart();
  if (!next) {
    return currentText;
  }
  if (!currentText) {
    return next;
  }
  if (currentText.endsWith(' ')) {
    return `${currentText}${next}`;
  }
  if (isSuperOrSub && gapPx <= Math.max(2, fontSize * 0.25) && !hadLeadingSpace) {
    return `${currentText}${next}`;
  }
  if (currentText.endsWith('-') && !hadLeadingSpace && gapPx <= Math.max(1.8, fontSize * 0.22)) {
    return `${currentText}${next}`;
  }
  const needsSpace = hadLeadingSpace || gapPx > Math.max(1.5, fontSize * 0.16);
  return needsSpace ? `${currentText} ${next}` : `${currentText}${next}`;
}

function isStandalonePageMarker(
  text: string,
  y: number,
  bottom: number,
  pageHeight: number,
  fontSize: number,
  medianFont: number,
): boolean {
  if (pageHeight <= 0) {
    return false;
  }
  const trimmed = text.trim();
  const inBand =
    y <= pageHeight * HEADER_BAND_RATIO || bottom >= pageHeight * FOOTER_BAND_RATIO;
  if (!inBand) {
    return false;
  }
  if (EXPLICIT_PAGE_MARKER_PATTERN.test(trimmed)) {
    return true;
  }
  if (!BARE_NUMBER_PATTERN.test(trimmed)) {
    return false;
  }
  const inOuterMargin = y <= pageHeight * 0.08 || bottom >= pageHeight * 0.92;
  if (!inOuterMargin) {
    return false;
  }
  const num = Number(trimmed);
  if (num >= 1900 && num <= 2100 && fontSize >= medianFont * 0.92) {
    return false;
  }
  return fontSize <= medianFont * 1.15;
}

function detectVerseBlock(
  blockLines: readonly LineGroup[],
  blockFontSize: number,
  pageMedianFont: number,
  pageColumnMeasure: number,
): boolean {
  if (blockLines.length < 2) {
    return false;
  }
  if (blockFontSize >= pageMedianFont * 1.18) {
    return false;
  }
  if (blockLines.some((l) => isListItemStart(l.text) || /\p{Ll}-$/u.test(l.text.trim()))) {
    return false;
  }
  if (blockLines.some((l) => /\.{3,}|\s·\s/.test(l.text))) {
    return false;
  }

  let couldPullNextWord = 0;
  let deliberateCapBreaks = 0;
  const maxWidth = Math.max(...blockLines.map((l) => l.right - l.x));

  for (let i = 0; i < blockLines.length - 1; i += 1) {
    const cur = blockLines[i]!;
    const nxt = blockLines[i + 1]!;
    const curW = Math.max(0, cur.right - cur.x);
    const nxtText = nxt.text.trim();
    const firstWordLen = (nxtText.split(/\s+/)[0] ?? '').length;
    const estFirstWordW = firstWordLen * blockFontSize * 0.52;
    const curTrimmed = cur.text.trim();
    const curEndsNonTerminal = /[,;:—–]$/.test(curTrimmed) || !/[.!?…।॥。！？؟"”'’]$/.test(curTrimmed);
    const nxtStartsCap = /^\p{Lu}/u.test(nxtText.replace(/^["“'‘(\[—–\s]+/, ''));

    if (curEndsNonTerminal && nxtStartsCap) {
      deliberateCapBreaks += 1;
    }
    if (pageColumnMeasure > 0 && curW + blockFontSize * 0.35 + estFirstWordW < pageColumnMeasure * 0.9) {
      couldPullNextWord += 1;
    }
  }

  const transitions = blockLines.length - 1;
  const shortMeasure = pageColumnMeasure > 0 && maxWidth < pageColumnMeasure * 0.85;

  if (blockLines.length === 2) {
    return (
      deliberateCapBreaks === 1 &&
      /[,;—–]$/.test(blockLines[0]!.text.trim()) &&
      couldPullNextWord === 1
    );
  }
  if (deliberateCapBreaks >= Math.max(2, Math.ceil(transitions * 0.6)) && couldPullNextWord >= 1) {
    return true;
  }
  if (shortMeasure && couldPullNextWord >= Math.ceil(transitions * 0.7) && deliberateCapBreaks >= 1) {
    return true;
  }
  if (blockLines.length >= 4 && shortMeasure && couldPullNextWord === transitions) {
    return true;
  }
  return false;
}

/**
 * 3-stage spatial converter from pdf.js text content into top-left `RawPageInput`:
 * 1. Runs: transform every item's bounding box through `viewport.transform`
 *    (handles 0°/90°/180°/270°, landscape, and CropBox offsets), normalize ligatures,
 *    and slice safely on UTF-16 code-point boundaries.
 * 2. Lines: cluster baseline runs with BiDi-aware RTL ordering, merge inline bold/italic/
 *    superscript spans tightly without crossing column/table gutters, and tag separated cells.
 * 3. Regions & Paragraphs: group lines using page-relative leading (double-spaced prose),
 *    indent/center alignment, and verse/poetry line-break detection.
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
    const str = normalizePdfTextArtifacts(rawItem.str).replace(/[\u00a0\u2007\u202f]/g, ' ');
    if (str.trim().length === 0) {
      continue;
    }
    if (inspectedChars + str.length > maxPageChars && runs.length > 0) {
      truncatedKind = truncatedKind ?? 'page-chars';
      break;
    }
    const clipped =
      inspectedChars + str.length > maxPageChars
        ? sliceUtf16Safe(str, Math.max(0, maxPageChars - inspectedChars))
        : str;
    if (clipped.trim().length === 0) {
      break;
    }
    inspectedChars += clipped.length;

    const fontSize = resolveFontSize(rawItem, vpTransform);
    const bounds = transformItemBounds(rawItem, vpTransform, fontSize);
    const fontFlags = resolveFontFlags(rawItem.fontName, textContent.styles);

    runs.push({
      str: clipped,
      x: bounds.x,
      y: bounds.y,
      right: bounds.right,
      bottom: bounds.bottom,
      width: bounds.width,
      height: bounds.height,
      fontSize,
      isBold: fontFlags.isBold,
      isItalic: fontFlags.isItalic,
      isRtl: isRunRtl(rawItem, clipped),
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
    return {
      page: { pageIndex, width: pageWidth, height: pageHeight, blocks: [] },
      truncatedKind,
      removedPageMarkers: [],
    };
  }

  // Group runs into top-to-bottom baseline bands so each line can apply BiDi-aware horizontal sorting.
  runs.sort((a, b) => a.y - b.y || a.x - b.x);
  const baselineClusters: PositionedRun[][] = [];
  for (const run of runs) {
    const cluster = baselineClusters[baselineClusters.length - 1];
    const anchor = cluster?.[0];
    if (!cluster || !anchor) {
      baselineClusters.push([run]);
      continue;
    }
    const tol = Math.max(2, Math.min(run.fontSize, anchor.fontSize) * 0.45);
    const isSuperOrSubOnAnchor =
      run.fontSize <= anchor.fontSize * 0.85 &&
      run.str.trim().length <= 8 &&
      run.y >= anchor.y - anchor.fontSize * 0.55 &&
      run.y <= anchor.bottom + anchor.fontSize * 0.25;
    if (Math.abs(run.y - anchor.y) <= tol || isSuperOrSubOnAnchor) {
      cluster.push(run);
    } else {
      baselineClusters.push([run]);
    }
  }

  // Stage 2: Group runs inside each baseline band WITHOUT merging across column/table gutters.
  const lines: LineGroup[] = [];
  for (const cluster of baselineClusters) {
    const rtlRuns = cluster.filter((r) => r.isRtl).length;
    const isRtlCluster = rtlRuns > cluster.length / 2;
    cluster.sort((a, b) => (isRtlCluster ? b.x - a.x : a.x - b.x));

    const bandLines: LineGroup[] = [];
    for (const run of cluster) {
      const prev = bandLines[bandLines.length - 1];
      const prevFont = prev ? prev.fontSizeWeightedSum / Math.max(1, prev.totalChars) : run.fontSize;
      const gapPx = prev
        ? isRtlCluster
          ? prev.x - run.right
          : run.x - prev.right
        : Number.POSITIVE_INFINITY;

      const isSuperOrSub =
        prev !== undefined &&
        run.fontSize <= prevFont * 0.85 &&
        run.str.trim().length <= 8 &&
        run.y >= prev.y - prevFont * 0.55 &&
        run.y <= prev.bottom + prevFont * 0.25;

      const sameBaseline =
        prev !== undefined &&
        (Math.abs(run.y - prev.y) <= Math.max(2, Math.min(run.fontSize, prevFont) * 0.45) ||
          isSuperOrSub);

      // Tight inline gaps merge mixed bold/italic/superscript runs into one continuous sentence.
      const maxInlineGap = prev ? Math.max(prevFont * 1.9, 20) : 0;
      const maxStyleDiffGap = prev ? Math.max(prevFont * 0.65, 8) : 0;
      const fontDiff = Math.abs(run.fontSize - prevFont);
      const compatibleInlineStyle =
        prev !== undefined &&
        (isSuperOrSub ||
          (fontDiff <= Math.max(1.5, prevFont * 0.15) &&
            (run.isBold === prev.isBold || gapPx <= maxStyleDiffGap)) ||
          (fontDiff <= Math.max(2.5, prevFont * 0.28) && gapPx <= maxStyleDiffGap));

      const isTocPageNumberBridge =
        !isRtlCluster &&
        prev !== undefined &&
        sameBaseline &&
        gapPx > maxInlineGap &&
        run.width < run.fontSize * 4.5 &&
        /^(?:\d{1,5}|[ivxlcdm]{1,6})$/i.test(run.str.trim()) &&
        prev.text.length <= 80 &&
        (/(?:\.\s*){2,}$/.test(prev.text) ||
          (pageWidth > 0 && prev.x < pageWidth * 0.35 && run.x > pageWidth * 0.65));

      if (prev && sameBaseline && compatibleInlineStyle && gapPx >= -4 && gapPx <= maxInlineGap) {
        const charLen = Math.max(1, run.str.trim().length);
        prev.text = joinRunsText(prev.text, run.str, gapPx, prevFont, isSuperOrSub);
        prev.x = Math.min(prev.x, run.x);
        prev.right = Math.max(prev.right, run.right);
        prev.y = isSuperOrSub ? prev.y : Math.min(prev.y, run.y);
        prev.bottom = Math.max(prev.bottom, run.bottom);
        prev.totalChars += charLen;
        if (run.isBold) prev.boldChars += charLen;
        if (run.isItalic) prev.italicChars += charLen;
        if (!isSuperOrSub) {
          prev.fontSizeWeightedSum += run.fontSize * charLen;
        } else {
          // Keep dominant baseline font size stable when attaching tiny footnote markers.
          prev.fontSizeWeightedSum += prevFont * charLen;
        }
        prev.fontSize = prev.fontSizeWeightedSum / Math.max(1, prev.totalChars);
        prev.isBold = prev.boldChars / Math.max(1, prev.totalChars) >= 0.65;
        prev.isItalic = prev.italicChars / Math.max(1, prev.totalChars) >= 0.65;
        prev.hasEOL = prev.hasEOL || run.hasEOL;
      } else if (prev && isTocPageNumberBridge) {
        const cleanedLabel = prev.text.replace(/\s*(?:\.\s*){2,}$/, '').trim();
        prev.text = `${cleanedLabel} · ${run.str.trim()}`;
        prev.right = Math.max(prev.right, run.right);
        prev.bottom = Math.max(prev.bottom, run.bottom);
      } else {
        const charLen = Math.max(1, run.str.trim().length);
        bandLines.push({
          x: run.x,
          y: run.y,
          right: run.right,
          bottom: run.bottom,
          fontSize: run.fontSize,
          fontSizeWeightedSum: run.fontSize * charLen,
          boldChars: run.isBold ? charLen : 0,
          italicChars: run.isItalic ? charLen : 0,
          totalChars: charLen,
          isBold: run.isBold,
          isItalic: run.isItalic,
          isRtl: run.isRtl || isRtlCluster,
          hasEOL: run.hasEOL,
          text: run.str.trim(),
          multiColumnRow: false,
        });
      }
    }

    // Respect RTL reading order for predominantly RTL baseline clusters; otherwise keep left-to-right.
    bandLines.sort((a, b) => (isRtlCluster ? b.x - a.x : a.x - b.x));
    lines.push(...bandLines);
  }

  const pageMedianFont = computeMedianFontSize(lines.map((l) => l.fontSize));

  // Filter standalone header/footer page numbers (e.g. "Page 4 of 12", outer-margin "14").
  const removedPageMarkers: string[] = [];
  const meaningfulLines = lines.filter((line) => {
    if (line.text.length === 0) return false;
    if (
      isStandalonePageMarker(
        line.text,
        line.y,
        line.bottom,
        pageHeight,
        line.fontSize,
        pageMedianFont,
      )
    ) {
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

  // Estimate page-relative typical line leading from single-column prose pairs (handles double-spaced PDFs).
  const proseGapSamples: number[] = [];
  let maxSingleColWidth = 0;
  for (let i = 0; i < meaningfulLines.length; i += 1) {
    const cur = meaningfulLines[i]!;
    if (!cur.multiColumnRow) {
      maxSingleColWidth = Math.max(maxSingleColWidth, cur.right - cur.x);
    }
    if (i === 0 || cur.multiColumnRow || isListItemStart(cur.text)) continue;
    const prev = meaningfulLines[i - 1]!;
    if (prev.multiColumnRow || isListItemStart(prev.text)) continue;
    const vGap = cur.y - prev.bottom;
    const sameFont = Math.abs(cur.fontSize - prev.fontSize) <= Math.max(1.2, prev.fontSize * 0.12);
    const sameCol = Math.abs(cur.x - prev.x) <= Math.max(12, prev.fontSize * 1.1);
    if (sameFont && sameCol && vGap >= 0 && vGap <= prev.fontSize * 1.8) {
      proseGapSamples.push(vGap);
    }
  }
  const typicalLeading =
    proseGapSamples.length >= 3
      ? [...proseGapSamples].sort((a, b) => a - b)[Math.floor(proseGapSamples.length / 2)]!
      : null;

  // Measure used for verse detection: real widest prose line or sensible 68% page width fallback.
  const pageColumnMeasure =
    maxSingleColWidth > pageWidth * 0.48 ? maxSingleColWidth : Math.max(0, pageWidth * 0.68);

  // Stage 3: Group lines into isolated regions / paragraphs.
  const blocks: RawTextBlock[] = [];
  const blockMultiColFlags: boolean[] = [];
  const blockLineGroups: LineGroup[][] = [];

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
        const candLines = blockLineGroups[i]!;
        const candBottom = candidate.y + candidate.height;
        const candRight = candidate.x + candidate.width;
        const vGap = line.y - candBottom;
        const candBand = getBand(candidate.y, candBottom);

        // Allow body prose crossing the 12% nominal header/footer band boundary (e.g. standard
        // 1-inch top margins) to merge when font size and vertical leading match continuously;
        // still strictly isolate outer-margin running headers/footers (<=6% / >=94%) and smaller fonts.
        if (candBand !== lineBand) {
          const candIsOuterEdge =
            pageHeight > 0 &&
            ((candBand === 'header' && candidate.y <= pageHeight * 0.06) ||
              (candBand === 'footer' && candBottom >= pageHeight * 0.94));
          const lineIsOuterEdge =
            pageHeight > 0 &&
            ((lineBand === 'header' && line.y <= pageHeight * 0.06) ||
              (lineBand === 'footer' && line.bottom >= pageHeight * 0.94));
          const smallMarginFont =
            candidate.fontSize < pageMedianFont * 0.92 || line.fontSize < pageMedianFont * 0.92;
          if (candIsOuterEdge || lineIsOuterEdge || smallMarginFont) {
            continue;
          }
        }

        // Prevent merging cells across distinct table/sidebar/column rows unless aligned in same column.
        const leftDelta = Math.abs(line.x - candidate.x);
        const candCenter = candidate.x + candidate.width / 2;
        const lineCenter = line.x + (line.right - line.x) / 2;
        const rightDelta = Math.abs(line.right - candRight);
        const sameLeftColumn = leftDelta <= Math.max(12, candidate.fontSize * 1.1);
        const sameCenteredColumn = Math.abs(lineCenter - candCenter) <= Math.max(10, candidate.fontSize * 0.9);
        const sameRtlRightColumn =
          line.isRtl && rightDelta <= Math.max(12, candidate.fontSize * 1.1);
        const isFirstLineIndentMatch =
          candLines.length === 1 &&
          line.x < candidate.x &&
          candidate.x - line.x >= 8 &&
          candidate.x - line.x <= candidate.fontSize * 4.2 &&
          !/[.!?।。！？؟]["”’']?$/.test(candidate.text.trim());
        const hasHorizontalOverlap =
          Math.min(line.right, candRight) > Math.max(line.x, candidate.x);

        if (
          (!sameLeftColumn && !sameCenteredColumn && !sameRtlRightColumn && !isFirstLineIndentMatch) ||
          !hasHorizontalOverlap
        ) {
          continue;
        }

        if (Boolean(blockMultiColFlags[i]) !== line.multiColumnRow) {
          continue;
        }

        const sameFontBand =
          Math.abs(line.fontSize - candidate.fontSize) <=
            Math.max(1.2, candidate.fontSize * 0.12) &&
          Boolean(candidate.isBold) === line.isBold;
        const baseMaxGap = Math.max(candidate.fontSize * 0.55, 7);
        const maxLineGap =
          typicalLeading !== null ? Math.max(baseMaxGap, typicalLeading * 1.32) : baseMaxGap;
        const paragraphBreakGap =
          typicalLeading !== null
            ? Math.max(candidate.fontSize * 0.42, typicalLeading * 1.28)
            : candidate.fontSize * 0.42;
        const looksLikeParagraphBreak =
          /[.!?।。！？؟]["”’']?$/.test(candidate.text.trim()) &&
          (vGap > paragraphBreakGap || line.x - candidate.x > 8);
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
      matched.isItalic = Boolean(matched.isItalic && line.isItalic);
      blockLineGroups[matchedIdx]!.push(line);
    } else {
      blocks.push({
        text: line.text,
        x: line.x,
        y: line.y,
        width: Math.max(0, line.right - line.x),
        height: Math.max(0, line.bottom - line.y),
        fontSize: line.fontSize,
        isBold: line.isBold,
        ...(line.isItalic ? { isItalic: true } : {}),
      });
      blockMultiColFlags.push(line.multiColumnRow);
      blockLineGroups.push([line]);
    }
  }

  // Flag poetry / verse / short hard-break stanzas so downstream blocks keep \n intact.
  for (let i = 0; i < blocks.length; i += 1) {
    if (!blockMultiColFlags[i] && detectVerseBlock(blockLineGroups[i]!, blocks[i]!.fontSize, pageMedianFont, pageColumnMeasure)) {
      blocks[i]!.preserveLineBreaks = true;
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
