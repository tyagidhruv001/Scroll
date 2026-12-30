import { computeMedianFontSize, normalizeHeaderFooterKey } from './text';
import type { RawPageInput, RawTextBlock } from './types';

export const HEADER_BAND_RATIO = 0.12;
export const FOOTER_BAND_RATIO = 0.88;
const Y_LINE_TOLERANCE = 6;
const PAGE_REF_ONLY_PATTERN = /^(?:\d{1,5}|[ivxlcdm]{1,6}|p\.?\s*\d+)$/i;

export type PageRegionType =
  | 'main_content'
  | 'sidebar'
  | 'header'
  | 'footer'
  | 'figure'
  | 'table'
  | 'caption';

export interface LayoutRegionNode {
  id: string;
  type?: PageRegionType;
  readingOrder?: number;
  confidence?: number;
  x: number;
  y: number;
  right: number;
  bottom: number;
  columnCount: number;
  blocks: RawTextBlock[];
}

export interface BoilerplateStats {
  key: string;
  score: number;
  pagesSeen: number;
  edgeConsistent: boolean;
  reason: string;
}

function yxSort(a: RawTextBlock, b: RawTextBlock): number {
  if (Math.abs(a.y - b.y) > Y_LINE_TOLERANCE) {
    return a.y - b.y;
  }
  return a.x - b.x;
}

function boundsOf(blocks: readonly RawTextBlock[]) {
  let x = Number.POSITIVE_INFINITY;
  let y = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const b of blocks) {
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x, y, right, bottom };
}

function isPageRefOnlyCluster(blocks: readonly RawTextBlock[]): boolean {
  if (blocks.length === 0) return false;
  return blocks.every((b) => PAGE_REF_ONLY_PATTERN.test(b.text.trim()));
}

/**
 * Finds disjoint X-axis column intervals using interval projection (supports 2, 3, 4+
 * columns, newspapers, magazines, and sidebars — zero hardcoded center=0.5 assumption).
 */
function isTabularGrid(columns: readonly (readonly RawTextBlock[])[], pageWidth: number): boolean {
  if (columns.length < 2) {
    return false;
  }
  const allShortSingleLine = columns.every((col) =>
    col.every(
      (b) =>
        !b.text.includes('\n') &&
        b.text.trim().length <= 48 &&
        b.height <= Math.max(24, b.fontSize * 1.9) &&
        b.width < pageWidth * 0.4,
    ),
  );
  if (!allShortSingleLine) {
    return false;
  }
  // Check whether rows align across at least 2 distinct columns on >= 2 Y baselines.
  // Two-pointer sweep keeps pathological dense grids O(N log N) instead of O(N^2).
  const firstColYs = columns[0]!.map((b) => b.y).sort((a, b) => a - b);
  const otherColsYs = columns
    .slice(1)
    .map((col) => col.map((b) => b.y).sort((a, b) => a - b));
  const colPtrs = new Array<number>(otherColsYs.length).fill(0);
  let alignedRows = 0;
  for (const y of firstColYs) {
    let matched = false;
    for (let c = 0; c < otherColsYs.length; c += 1) {
      const ys = otherColsYs[c]!;
      let ptr = colPtrs[c]!;
      while (ptr < ys.length && ys[ptr]! < y - Y_LINE_TOLERANCE) {
        ptr += 1;
      }
      colPtrs[c] = ptr;
      if (ptr < ys.length && ys[ptr]! <= y + Y_LINE_TOLERANCE) {
        matched = true;
      }
    }
    if (matched) {
      alignedRows += 1;
    }
  }
  // Tables typically have short cells aligned row-by-row with at least one numeric/metric value cell.
  const allBlocks = columns.flat();
  const shortWordCells = allBlocks.filter((b) => b.text.trim().split(/\s+/).length <= 3).length;
  const hasValueCell = allBlocks.some((b) =>
    /^(?:[$€£¥]?\d+(?:[.,]\d+)?%?(?:\s*[a-z]{1,4})?)$/i.test(b.text.trim()),
  );
  return (alignedRows >= 2 && shortWordCells >= Math.ceil(allBlocks.length * 0.75) && hasValueCell) || (alignedRows >= 3 && shortWordCells >= Math.ceil(allBlocks.length * 0.85));
}

function splitBandWithStrayBridges(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
): RawTextBlock[][] {
  const direct = findColumnBuckets(blocks, pageWidth);
  if (direct.length >= 2) {
    return direct;
  }
  if (blocks.length < 5) {
    return direct;
  }
  // Find ONLY narrow blocks whose single removal opens an X gutter >= minGutter
  // using a single O(N log N) sweep (avoids O(N^2 log N) blow-up on dense text pages).
  const minGutter = Math.max(12, pageWidth * 0.025);
  const intervals = blocks
    .map((b, idx) => ({ start: b.x, end: b.x + b.width, idx }))
    .sort((a, b) => a.start - b.start);
  const candidateIdxSet = new Set<number>();
  let max1End = Number.NEGATIVE_INFINITY;
  let max1OrigIdx = -1;
  let max2End = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < intervals.length - 1; k += 1) {
    const cur = intervals[k]!;
    if (cur.end > max1End) {
      max2End = max1End;
      max1End = cur.end;
      max1OrigIdx = cur.idx;
    } else if (cur.end > max2End) {
      max2End = cur.end;
    }
    const next = intervals[k + 1]!;
    if (max1OrigIdx !== -1 && next.start > max2End + minGutter) {
      candidateIdxSet.add(max1OrigIdx);
    }
    if (k + 2 < intervals.length && intervals[k + 2]!.start > max1End + minGutter) {
      candidateIdxSet.add(next.idx);
    }
  }
  const candidateIndices = Array.from(candidateIdxSet).sort((a, b) => a - b);
  for (const i of candidateIndices) {
    const candidate = blocks[i]!;
    if (candidate.width >= pageWidth * 0.25) {
      continue;
    }
    const rest = blocks.filter((_, idx) => idx !== i);
    const split = findColumnBuckets(rest, pageWidth);
    if (split.length >= 2 && split.every((c) => c.length >= 2)) {
      const leftMaxRight = Math.max(...split[0]!.map((b) => b.x + b.width));
      const rightMinLeft = Math.min(...split[1]!.map((b) => b.x));
      const candRight = candidate.x + candidate.width;
      const straddlesGutter =
        (candidate.x < leftMaxRight && candRight > leftMaxRight) ||
        (candidate.x < rightMinLeft && candRight > rightMinLeft) ||
        (candidate.x >= leftMaxRight && candRight <= rightMinLeft);
      if (straddlesGutter) {
        return [split[0]!, [candidate], ...split.slice(1)];
      }
    }
  }
  return direct;
}
/**
 * Finds disjoint X-axis column intervals using interval projection (supports 2, 3, 4+
 * columns, newspapers, magazines, and sidebars — zero hardcoded center=0.5 assumption).
 */
function findColumnBuckets(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
): RawTextBlock[][] {
  if (blocks.length <= 1 || pageWidth <= 0) {
    return [[...blocks]];
  }
  const minGutter = Math.max(12, pageWidth * 0.025);
  const intervals = blocks
    .map((b) => ({ start: b.x, end: b.x + b.width, block: b }))
    .sort((a, b) => a.start - b.start);

  const clusters: Array<{ start: number; end: number; blocks: RawTextBlock[] }> = [];
  for (const iv of intervals) {
    const prev = clusters[clusters.length - 1];
    if (!prev || iv.start > prev.end + minGutter) {
      clusters.push({ start: iv.start, end: iv.end, blocks: [iv.block] });
    } else {
      prev.end = Math.max(prev.end, iv.end);
      prev.blocks.push(iv.block);
    }
  }

  if (clusters.length < 2) {
    return [[...blocks]];
  }

  // Avoid treating TOC/Index rows (labels left, page numbers right) as vertical columns.
  const lastCluster = clusters[clusters.length - 1]!;
  if (clusters.length === 2 && isPageRefOnlyCluster(lastCluster.blocks)) {
    return [[...blocks]];
  }

  // Avoid transposing geometric tables into column-major order.
  const cols = clusters.map((c) => c.blocks);
  if (isTabularGrid(cols, pageWidth)) {
    return [[...blocks]];
  }

  return cols;
}

/**
 * Splits a set of blocks into horizontal bands whenever full-width elements
 * (headings, banners, wide figures, footnotes) span cleanly above/below column clusters.
 */
function splitIntoHorizontalBands(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
): RawTextBlock[][] {
  if (blocks.length <= 1 || pageWidth <= 0) {
    return [[...blocks]];
  }

  const fullWidthThreshold = pageWidth * 0.62;
  const sorted = [...blocks].sort(yxSort);
  const bands: RawTextBlock[][] = [];
  let currentColumnPool: RawTextBlock[] = [];

  const flushColumnPool = () => {
    if (currentColumnPool.length === 0) return;
    // Also split column pool whenever an unambiguous horizontal whitespace gap separates regions
    // (e.g., 2-column abstract above 3-column body with no full-width heading in between).
    const ySorted = [...currentColumnPool].sort(yxSort);
    const intervals: Array<{ start: number; end: number; blocks: RawTextBlock[] }> = [];
    for (const b of ySorted) {
      const prev = intervals[intervals.length - 1];
      const bEnd = b.y + Math.max(b.height, b.fontSize);
      if (!prev || b.y > prev.end + Y_LINE_TOLERANCE) {
        intervals.push({ start: b.y, end: bEnd, blocks: [b] });
      } else {
        prev.end = Math.max(prev.end, bEnd);
        prev.blocks.push(b);
      }
    }
    let group: RawTextBlock[] = [];
    let prevColCount = 0;
    for (const iv of intervals) {
      const ivCols = findColumnBuckets(iv.blocks, pageWidth).length;
      if (group.length > 0 && ivCols !== prevColCount && iv.blocks.length >= 2) {
        bands.push(group);
        group = [...iv.blocks];
        prevColCount = ivCols;
      } else {
        group.push(...iv.blocks);
        prevColCount = Math.max(prevColCount, ivCols);
      }
    }
    if (group.length > 0) {
      bands.push(group);
    }
    currentColumnPool = [];
  };

  for (const block of sorted) {
    const isSpanning = block.width >= fullWidthThreshold;
    if (isSpanning) {
      flushColumnPool();
      bands.push([block]);
    } else {
      currentColumnPool.push(block);
    }
  }
  flushColumnPool();
  return bands;
}

/**
 * Builds a directed acyclic region graph (top-to-bottom + left-to-right column edges)
 * and resolves reading order via Kahn's topological sort with deterministic spatial tie-breaking.
 */
const CAPTION_CUE_PATTERN = /^(?:fig(?:ure)?|table|chart|exhibit|plate|listing)\.?\s*\d+[:.\s]/i;
const FOOTNOTE_CUE_PATTERN = /^(?:\[\d+\]|\d+[.)]\s|[*†‡§]\s)/;

function isFooterRegion(region: LayoutRegionNode, pageHeight: number | undefined): boolean {
  if (!pageHeight || pageHeight <= 0 || region.blocks.length === 0) {
    return false;
  }
  const footerMinY = pageHeight * FOOTER_BAND_RATIO;
  return region.blocks.every(
    (b) => b.y >= footerMinY || (b.y + b.height >= footerMinY && FOOTNOTE_CUE_PATTERN.test(b.text.trim())),
  );
}

export function analyzePageRegions(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
  pageHeight?: number,
): LayoutRegionNode[] {
  if (blocks.length === 0) {
    return [];
  }

  // Normalize negative CropBox-shifted origins locally without mutating caller traceability coords.
  let minX = 0;
  for (const b of blocks) {
    if (Number.isFinite(b.x) && b.x < minX) {
      minX = b.x;
    }
  }
  const shiftX = minX < 0 ? -minX : 0;
  const origByWorking = new Map<RawTextBlock, RawTextBlock>();
  const workingBlocks: RawTextBlock[] =
    shiftX > 0
      ? blocks.map((b) => {
          const shifted = { ...b, x: b.x + shiftX };
          origByWorking.set(shifted, b);
          return shifted;
        })
      : [...blocks];

  // Partition bottom-band footer/footnote blocks BEFORE column bucketing so left-aligned
  // footnotes in 2-column papers are never swallowed into the left column region.
  const mainWorkingBlocks: RawTextBlock[] = [];
  const footerWorkingBlocks: RawTextBlock[] = [];
  const footerMinY = pageHeight && pageHeight > 0 ? pageHeight * FOOTER_BAND_RATIO : Number.POSITIVE_INFINITY;
  for (const wb of workingBlocks) {
    if (
      pageHeight &&
      pageHeight > 0 &&
      (wb.y >= footerMinY || (wb.y + wb.height >= footerMinY && FOOTNOTE_CUE_PATTERN.test(wb.text.trim())))
    ) {
      footerWorkingBlocks.push(wb);
    } else {
      mainWorkingBlocks.push(wb);
    }
  }

  const bands = splitIntoHorizontalBands(mainWorkingBlocks, pageWidth);
  const nodes: LayoutRegionNode[] = [];
  let seq = 0;

  for (const band of bands) {
    const columns = splitBandWithStrayBridges(band, pageWidth);
    if (columns.length === 1) {
      const sorted = [...columns[0]!].sort(yxSort);
      const b = boundsOf(sorted);
      nodes.push({
        id: `r${seq++}`,
        x: b.x,
        y: b.y,
        right: b.right,
        bottom: b.bottom,
        columnCount: 1,
        blocks: sorted,
      });
      continue;
    }

    for (const col of columns) {
      // Allow nested spanning sub-headings within a column region via recursion if large enough.
      const sorted = [...col].sort(yxSort);
      const b = boundsOf(sorted);
      nodes.push({
        id: `r${seq++}`,
        x: b.x,
        y: b.y,
        right: b.right,
        bottom: b.bottom,
        columnCount: columns.length,
        blocks: sorted,
      });
    }
  }

  // Construct DAG edges:
  // - Strict vertical separation: A completely above B -> A before B
  // - Same vertical band (side-by-side columns/sidebars): A strictly left of B -> A before B
  const n = nodes.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  const indegree = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i += 1) {
    const a = nodes[i]!;
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const b = nodes[j]!;
      const strictlyAbove = a.bottom <= b.y + Y_LINE_TOLERANCE;
      const overlapsVertically =
        Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y) - Y_LINE_TOLERANCE;
      const strictlyLeft = a.right <= b.x + 4;

      if (strictlyAbove || (overlapsVertically && strictlyLeft && b.bottom > a.y - Y_LINE_TOLERANCE)) {
        // Avoid adding opposite edge if A and B overlap vertically and B is not strictly above A.
        if (!strictlyAbove && b.bottom <= a.y + Y_LINE_TOLERANCE) {
          continue;
        }
        adj[i]!.push(j);
        indegree[j] = (indegree[j] ?? 0) + 1;
      }
    }
  }

  // Kahn's topological sort with spatial tie-break (x first within same vertical band, else y).
  const ordered: LayoutRegionNode[] = [];
  const emitted = new Set<number>();

  while (ordered.length < n) {
    const ready: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (!emitted.has(i) && (indegree[i] ?? 0) === 0) {
        ready.push(i);
      }
    }

    let pick: number;
    if (ready.length > 0) {
      ready.sort((ia, ib) => {
        const a = nodes[ia]!;
        const b = nodes[ib]!;
        const sameBand =
          Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y) + Y_LINE_TOLERANCE;
        if (sameBand) {
          return a.x - b.x || a.y - b.y;
        }
        return a.y - b.y || a.x - b.x;
      });
      pick = ready[0]!;
    } else {
      // Deterministic cycle-breaker for overlapping floating boxes.
      let best = -1;
      for (let i = 0; i < n; i += 1) {
        if (emitted.has(i)) continue;
        if (best === -1) {
          best = i;
        } else {
          const a = nodes[i]!;
          const b = nodes[best]!;
          if (a.y < b.y || (a.y === b.y && a.x < b.x)) {
            best = i;
          }
        }
      }
      pick = best;
    }

    emitted.add(pick);
    ordered.push(nodes[pick]!);
    for (const nxt of adj[pick]!) {
      indegree[nxt] = Math.max(0, (indegree[nxt] ?? 0) - 1);
    }
  }

  // Keep bottom-band footnotes/footers after main body columns so footnotes never interleave mid-column.
  const mainRegions: LayoutRegionNode[] = [];
  const footerRegions: LayoutRegionNode[] = [];
  for (const r of ordered) {
    if (isFooterRegion(r, pageHeight)) {
      footerRegions.push(r);
    } else {
      mainRegions.push(r);
    }
  }
  if (footerWorkingBlocks.length > 0) {
    const sortedFooter = [...footerWorkingBlocks].sort(yxSort);
    const fb = boundsOf(sortedFooter);
    footerRegions.push({
      id: `r${seq++}`,
      x: fb.x,
      y: fb.y,
      right: fb.right,
      bottom: fb.bottom,
      columnCount: 1,
      blocks: sortedFooter,
    });
  }
  const finalOrdered = [...mainRegions, ...footerRegions];
  const medianFont = computeMedianFontSize(blocks.map((b) => b.fontSize));

  for (let i = 0; i < finalOrdered.length; i += 1) {
    const r = finalOrdered[i]!;
    if (shiftX > 0) {
      r.x -= shiftX;
      r.right -= shiftX;
      r.blocks = r.blocks.map((wb) => origByWorking.get(wb) ?? wb);
    }
    r.readingOrder = i;
    const width = r.right - r.x;
    const allInHeaderBand =
      Boolean(pageHeight && pageHeight > 0) &&
      r.blocks.every((b) => b.y <= pageHeight! * HEADER_BAND_RATIO && b.fontSize <= medianFont * 1.05);
    const isCaption =
      r.blocks.length <= 2 &&
      r.blocks.some((b) => CAPTION_CUE_PATTERN.test(b.text.trim()));
    if (isFooterRegion(r, pageHeight)) {
      r.type = 'footer';
      r.confidence = 0.85;
    } else if (allInHeaderBand && i === 0 && r.blocks.length <= 2) {
      r.type = 'header';
      r.confidence = 0.75;
    } else if (isCaption) {
      r.type = 'caption';
      r.confidence = 0.82;
    } else if (r.columnCount === 1 && r.blocks.length >= 4) {
      const subCols = findColumnBuckets(r.blocks, pageWidth);
      if (subCols.length >= 2 && isTabularGrid(subCols, pageWidth)) {
        r.type = 'table';
        r.confidence = 0.72;
      } else {
        r.type = 'main_content';
        r.confidence = 0.9;
      }
    } else if (r.columnCount > 1 && width < pageWidth * 0.28) {
      r.type = 'sidebar';
      r.confidence = 0.8;
    } else {
      r.type = 'main_content';
      r.confidence = r.columnCount > 1 ? 0.8 : 0.9;
    }
  }
  return finalOrdered;
}

/**
 * Region-graph reading-order sort supporting 1, 2, 3+ columns, full-width headings
 * between column sections, newspapers, magazines, sidebars, footnotes, and paired TOC rows.
 */
export function sortBlocksByReadingOrder(
  blocks: readonly RawTextBlock[],
  pageWidth: number,
  pageHeight?: number,
): RawTextBlock[] {
  if (blocks.length <= 1 || pageWidth <= 0) {
    return [...blocks];
  }
  return analyzePageRegions(blocks, pageWidth, pageHeight).flatMap((region) => region.blocks);
}

interface CandidateOccurrence {
  pageIndex: number;
  yRatio: number;
  xRatio: number;
  fontSize: number;
  isBold: boolean;
  text: string;
}

/**
 * Multi-signal boilerplate analyzer (F07):
 * Evaluates edge distance, font size vs. document median, font weight, Y/X position
 * consistency, repetition ratio, and prose length so recurring textbook section headings
 * are NOT misclassified as running headers/footers.
 */
export function scoreRepeatedHeadersFooters(
  pages: readonly RawPageInput[],
): Map<string, BoilerplateStats> {
  const result = new Map<string, BoilerplateStats>();
  if (pages.length < 2) {
    return result;
  }

  const allSizes = pages.flatMap((p) => p.blocks.map((b) => b.fontSize));
  const medianFont = computeMedianFontSize(allSizes);
  const byKey = new Map<string, CandidateOccurrence[]>();

  for (const page of pages) {
    if (page.height <= 0) {
      continue;
    }
    const headerMaxY = page.height * HEADER_BAND_RATIO;
    const footerMinY = page.height * FOOTER_BAND_RATIO;

    for (const block of page.blocks) {
      const isHeader = block.y <= headerMaxY;
      const inBand = isHeader || block.y + block.height >= footerMinY;
      if (!inBand) {
        continue;
      }
      const key = normalizeHeaderFooterKey(block.text);
      if (key.length < 2) {
        continue;
      }
      let list = byKey.get(key);
      if (!list) {
        list = [];
        byKey.set(key, list);
      }
      list.push({
        pageIndex: page.pageIndex,
        yRatio: isHeader ? block.y / page.height : (block.y + block.height) / page.height,
        xRatio: page.width > 0 ? block.x / page.width : 0,
        fontSize: block.fontSize,
        isBold: Boolean(block.isBold),
        text: block.text.trim(),
      });
    }
  }

  const minPages = Math.max(2, Math.ceil(pages.length * 0.5));
  for (const [key, occs] of byKey.entries()) {
    const distinctPages = new Set(occs.map((o) => o.pageIndex)).size;
    if (distinctPages < minPages) {
      continue;
    }

    const avgYRatio = occs.reduce((s, o) => s + o.yRatio, 0) / occs.length;
    const minY = Math.min(...occs.map((o) => o.yRatio));
    const maxY = Math.max(...occs.map((o) => o.yRatio));
    const minX = Math.min(...occs.map((o) => o.xRatio));
    const maxX = Math.max(...occs.map((o) => o.xRatio));
    const avgFont = occs.reduce((s, o) => s + o.fontSize, 0) / occs.length;
    const boldRatio = occs.filter((o) => o.isBold).length / occs.length;
    const avgLen = occs.reduce((s, o) => s + o.text.length, 0) / occs.length;
    const hasMarker = occs.some((o) => /\bpage\b|[—–|·•]|\d+/i.test(o.text));

    let score = 0;
    const reasons: string[] = [];

    // Repetition ratio
    const repRatio = distinctPages / pages.length;
    score += repRatio >= 0.75 ? 3 : 2;
    reasons.push(`repeats on ${distinctPages}/${pages.length} pages`);

    // Edge proximity
    if (avgYRatio <= 0.06 || avgYRatio >= 0.92) {
      score += 2.5;
      reasons.push('page-edge band');
    } else {
      score += 1;
    }

    // Y / X positional consistency
    const edgeConsistent = maxY - minY <= 0.025;
    if (edgeConsistent) {
      score += 2;
      reasons.push('consistent Y');
    }
    if (maxX - minX <= 0.04) {
      score += 1;
      reasons.push('aligned X');
    }

    // Typography guard: protect larger / bold recurring section titles in textbooks!
    if (avgFont <= medianFont * 0.92) {
      score += 2;
      reasons.push('smaller than body');
    } else if (avgFont >= medianFont * 1.15) {
      score -= 3.5;
      reasons.push('larger heading font');
    }
    if (boldRatio >= 0.5 && avgFont >= medianFont * 0.95) {
      score -= 2;
      reasons.push('bold heading weight');
    }

    if (hasMarker) {
      score += 1;
    }
    if (avgLen > 96) {
      score -= 3;
    }

    if (score >= 4.5) {
      result.set(key, {
        key,
        score: Number(score.toFixed(2)),
        pagesSeen: distinctPages,
        edgeConsistent,
        reason: reasons.join(', '),
      });
    }
  }

  return result;
}

/**
 * Returns the set of normalized header/footer boilerplate keys classified by
 * multi-signal scoring (kept backwards-compatible for existing callers & tests).
 */
export function detectRepeatedHeadersFooters(
  pages: readonly RawPageInput[],
): Set<string> {
  return new Set(scoreRepeatedHeadersFooters(pages).keys());
}
