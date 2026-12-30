import {
  isContinuationParagraphStart,
  isUnfinishedParagraphEnd,
  normalizeUnicodeHyphens,
  splitIntoSentences,
  toDisplayTitleCase,
} from './text';
import type {
  BlockSourceMeta,
  ContentBlock,
  ReelSlideAnchor,
  ReelSlideKind,
  ReelSlideVariant,
  TableRow,
} from './types';

export interface PaginatableSlide {
  id: string;
  kind: ReelSlideKind;
  variant?: ReelSlideVariant;
  label?: string;
  chapterLabel?: string;
  heading?: string;
  body?: string;
  /** Structured blocks preserved from reflow (preferred over string re-parsing when present). */
  blocks?: ContentBlock[];
  summary?: string;
  imageUri?: string;
  anchor: ReelSlideAnchor;
}

export interface ViewportFitOptions {
  /** Approximate characters fitting on one body line inside the live viewport. */
  charsPerLine: number;
  /** Maximum body lines fitting cleanly inside the live viewport without scroll overflow. */
  maxLines: number;
}

export interface RepaginatedSlide<T extends PaginatableSlide = PaginatableSlide> {
  slide: T;
  primarySourceIndex: number;
  sourceSlideIndices: number[];
  sourceSlideIds: string[];
}

type BodySegment = (
  | { kind: 'heading'; text: string; level: 2 | 3 }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | {
      kind: 'table';
      lines: string[];
      tableRows?: TableRow[];
      tableConfidence?: 'high' | 'low';
      uncertain?: boolean;
    }
  | { kind: 'equation'; text: string }
  | { kind: 'mono'; lines: string[] }
  | { kind: 'compact'; lines: string[] }
  | { kind: 'paragraph'; text: string; preserveLineBreaks?: boolean }
) & { meta?: BlockSourceMeta };

const BLOCK_GAP_LINES = 0.45;
const LIST_ITEM_GAP_LINES = 0.18;
const COMPACT_LINE_SCALE = 0.88;
const MONO_LINE_SCALE = 0.92;
const HEADING_MIN_TAIL_LINES = 2.2;
const CHAPTER_FLUSH_FILL_RATIO = 0.55;

function isWideGlyph(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

function visualWidth(str: string): number {
  let width = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      width += 1.5;
      i += 1;
    } else if (isWideGlyph(code)) {
      width += 1.85;
    } else {
      width += 1;
    }
  }
  return width;
}

function countSingleLineWrapped(line: string, cpl: number): number {
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return 0;
  }
  let lines = 1;
  let col = 0;
  for (const word of words) {
    const wLen = visualWidth(word);
    if (col === 0) {
      if (wLen > cpl) {
        const extra = Math.ceil(wLen / cpl) - 1;
        lines += extra;
        col = wLen - extra * cpl;
      } else {
        col = wLen;
      }
    } else if (col + 1 + wLen <= cpl) {
      col += 1 + wLen;
    } else {
      lines += 1;
      if (wLen > cpl) {
        const extra = Math.ceil(wLen / cpl) - 1;
        lines += extra;
        col = wLen - extra * cpl;
      } else {
        col = wLen;
      }
    }
  }
  return lines;
}

export function countWrappedLines(text: string, charsPerLine: number): number {
  const cpl = Math.max(8, Math.floor(charsPerLine));
  if (!text.includes('\n')) {
    return countSingleLineWrapped(text, cpl);
  }
  const hardLines = text.split('\n');
  let total = 0;
  for (const rawLine of hardLines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      total += 0.6;
    } else {
      total += countSingleLineWrapped(trimmed, cpl);
    }
  }
  return Math.ceil(total);
}

/**
 * Converts preserved structured `ContentBlock[]` directly into pagination segments (F08/F09)
 * without re-parsing formatted text strings.
 */
function segmentsFromStructuredBlocks(
  blocks: readonly ContentBlock[],
  skipTopHeadingText: string | undefined,
): BodySegment[] {
  const out: BodySegment[] = [];
  let skippedTop = false;

  for (const block of blocks) {
    const meta: BlockSourceMeta = {
      ...(block.id ? { id: block.id } : {}),
      ...(block.sourcePage !== undefined ? { sourcePage: block.sourcePage } : {}),
      ...(block.sourceBlockIndex !== undefined ? { sourceBlockIndex: block.sourceBlockIndex } : {}),
      ...(block.bounds ? { bounds: block.bounds } : {}),
    };
    switch (block.type) {
      case 'heading':
        if (!skippedTop && skipTopHeadingText && block.text === skipTopHeadingText) {
          skippedTop = true;
          continue;
        }
        out.push({
          kind: 'heading',
          text: normalizeUnicodeHyphens(block.text),
          level: block.level === 3 ? 3 : 2,
          meta,
        });
        break;
      case 'quote':
        out.push({ kind: 'quote', text: normalizeUnicodeHyphens(block.text), meta });
        break;
      case 'list':
        out.push({
          kind: 'list',
          ordered: block.ordered,
          items: block.items.map((item, idx) =>
            block.ordered
              ? `${idx + 1}. ${normalizeUnicodeHyphens(item)}`
              : `• ${normalizeUnicodeHyphens(item)}`,
          ),
          meta,
        });
        break;
      case 'table':
        out.push({
          kind: 'table',
          lines: block.rows.map((r) => normalizeUnicodeHyphens(r)),
          tableRows: block.tableRows?.map((row) => ({
            cells: row.cells.map((cell) => normalizeUnicodeHyphens(cell)),
          })),
          tableConfidence: block.tableConfidence,
          uncertain: block.uncertain,
          meta,
        });
        break;
      case 'equation':
        out.push({ kind: 'equation', text: normalizeUnicodeHyphens(block.text), meta });
        break;
      case 'toc':
        out.push({
          kind: 'compact',
          lines: block.entries.map((e) => normalizeUnicodeHyphens(e)),
          meta,
        });
        break;
      case 'paragraph':
        out.push({
          kind: 'paragraph',
          text: normalizeUnicodeHyphens(block.text),
          ...(block.preserveLineBreaks ? { preserveLineBreaks: true } : {}),
          meta,
        });
        break;
      case 'image':
        break;
    }
  }
  return out;
}

/**
 * Legacy fallback parser for previously persisted slides that only store formatted `body: string`.
 */
function parseBodySegments(rawBody: string): BodySegment[] {
  const chunks = rawBody
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);
  const segments: BodySegment[] = [];

  for (const chunk of chunks) {
    if (chunk.startsWith('### ')) {
      segments.push({ kind: 'heading', text: chunk.slice(4).trim(), level: 3 });
      continue;
    }
    if (chunk.startsWith('## ')) {
      segments.push({ kind: 'heading', text: chunk.slice(3).trim(), level: 2 });
      continue;
    }
    if (chunk.startsWith('> ')) {
      segments.push({ kind: 'quote', text: chunk.slice(2).trim() });
      continue;
    }
    const lines = chunk.split('\n').map((l) => l.trimEnd()).filter(Boolean);
    if (lines.length > 0 && lines.every((l) => /^(?:• |\d+\. )/.test(l.trim()))) {
      const ordered = lines.every((l) => /^\d+\. /.test(l.trim()));
      segments.push({ kind: 'list', ordered, items: lines.map((l) => l.trim()) });
      continue;
    }
    const isTable = lines.some((l) => l.includes('|') || l.includes('\t'));
    const isEquation =
      lines.length === 1 &&
      chunk.length <= 120 &&
      /[=∑∫√≈≠≤≥±∈∀∃]/.test(chunk) &&
      chunk.split(/\s+/).filter((w) => /^[A-Za-z]{4,}[.,;:!?]?$/.test(w)).length <= 2;
    if (isTable) {
      segments.push({ kind: 'table', lines });
      continue;
    }
    if (isEquation) {
      segments.push({ kind: 'equation', text: chunk });
      continue;
    }
    if (lines.length >= 2) {
      const looksLikeToc = lines.every((l) =>
        /(?:\s·\s(?:\d{1,5}|[ivxlcdm]{1,6})|(?:\.\s*){3,}(?:\d{1,5}|[ivxlcdm]{1,6})|,\s*\d{1,5}|\s+(?:\d{1,5}|[ivxlcdm]{1,6}))\s*$/i.test(
          l.trim(),
        ),
      );
      if (looksLikeToc) {
        segments.push({ kind: 'compact', lines });
      } else {
        segments.push({ kind: 'paragraph', text: lines.join('\n'), preserveLineBreaks: true });
      }
      continue;
    }
    segments.push({ kind: 'paragraph', text: chunk });
  }

  return segments;
}

function formatSegment(seg: BodySegment): string {
  switch (seg.kind) {
    case 'heading':
      return `${seg.level === 3 ? '###' : '##'} ${seg.text}`;
    case 'quote':
      return `> ${seg.text}`;
    case 'list':
      return seg.items.join('\n');
    case 'table':
      return seg.lines.join('\n');
    case 'equation':
      return seg.text;
    case 'mono':
      return seg.lines.join('\n');
    case 'compact':
      return seg.lines.join('\n');
    case 'paragraph':
      return seg.text;
  }
}

function segmentToContentBlock(
  seg: BodySegment,
  blockIndex: number,
  fallbackSourcePage: number,
): ContentBlock {
  const sharedMeta = {
    ...(seg.meta?.id ? { id: seg.meta.id } : {}),
    sourcePage: seg.meta?.sourcePage ?? fallbackSourcePage,
    sourceBlockIndex: seg.meta?.sourceBlockIndex ?? blockIndex,
    ...(seg.meta?.bounds ? { bounds: seg.meta.bounds } : {}),
    blockIndex,
  };
  switch (seg.kind) {
    case 'heading':
      return {
        ...sharedMeta,
        type: 'heading',
        text: seg.text,
        level: seg.level,
        isChapter: false,
        fontSize: seg.level === 2 ? 18 : 15,
      };
    case 'quote':
      return {
        ...sharedMeta,
        type: 'quote',
        text: seg.text,
      };
    case 'list':
      return {
        ...sharedMeta,
        type: 'list',
        ordered: seg.ordered,
        items: seg.items.map((item) => item.replace(/^(?:• |\d+\.\s*)/, '').trim()),
      };
    case 'table':
      return {
        ...sharedMeta,
        type: 'table',
        rows: seg.lines,
        ...(seg.tableRows ? { tableRows: seg.tableRows } : {}),
        ...(seg.tableConfidence ? { tableConfidence: seg.tableConfidence } : {}),
        ...(seg.uncertain !== undefined ? { uncertain: seg.uncertain } : {}),
      };
    case 'equation':
      return {
        ...sharedMeta,
        type: 'equation',
        text: seg.text,
      };
    case 'mono':
      return {
        ...sharedMeta,
        type: 'table',
        rows: seg.lines,
        tableConfidence: 'low',
        uncertain: true,
      };
    case 'compact':
      return {
        ...sharedMeta,
        type: 'toc',
        entries: seg.lines,
      };
    case 'paragraph':
      return {
        ...sharedMeta,
        type: 'paragraph',
        text: seg.text,
        ...(seg.preserveLineBreaks ? { preserveLineBreaks: true } : {}),
      };
  }
}

function estimateTopHeadingLines(heading: string, cpl: number): number {
  const headingCpl = Math.max(10, Math.floor(cpl * 0.62));
  return countWrappedLines(heading, headingCpl) * 1.48 + 0.45;
}

function estimateSegmentLines(seg: BodySegment, cpl: number): number {
  switch (seg.kind) {
    case 'heading': {
      const factor = seg.level === 2 ? 0.78 : 0.88;
      const heightMult = seg.level === 2 ? 1.38 : 1.22;
      return countWrappedLines(seg.text, Math.max(12, Math.floor(cpl * factor))) * heightMult + 0.3;
    }
    case 'quote':
      return countWrappedLines(seg.text, Math.max(12, cpl - 3)) + 0.2;
    case 'list':
      return (
        seg.items.reduce((sum, item) => sum + countWrappedLines(item, cpl), 0) +
        Math.max(0, seg.items.length - 1) * LIST_ITEM_GAP_LINES
      );
    case 'table':
    case 'mono': {
      const monoCpl = Math.max(12, Math.floor(cpl * 1.05));
      return (
        seg.lines.reduce((sum, line) => sum + countWrappedLines(line, monoCpl), 0) *
        MONO_LINE_SCALE
      );
    }
    case 'equation': {
      const monoCpl = Math.max(12, Math.floor(cpl * 1.05));
      return countWrappedLines(seg.text, monoCpl) * MONO_LINE_SCALE;
    }
    case 'compact': {
      const compactCpl = Math.max(12, Math.floor(cpl * 1.06));
      return (
        seg.lines.reduce((sum, line) => sum + countWrappedLines(line, compactCpl), 0) *
        COMPACT_LINE_SCALE
      );
    }
    case 'paragraph':
      return countWrappedLines(seg.text, cpl);
  }
}

/**
 * Splits text so the head fills up to `maxLines` cleanly — preferring sentence
 * boundaries first, then word boundaries — without dropping a single character.
 */
function splitTextToFitLines(
  text: string,
  cpl: number,
  maxLines: number,
): { head: string; rest: string } {
  const available = Math.max(1, Math.floor(maxLines));
  const sentences = splitIntoSentences(text);

  if (sentences.length > 1) {
    let head = '';
    let usedIdx = 0;
    for (let i = 0; i < sentences.length; i += 1) {
      const candidate = head ? `${head} ${sentences[i]}` : sentences[i]!;
      if (countWrappedLines(candidate, cpl) <= available) {
        head = candidate;
        usedIdx = i + 1;
      } else {
        break;
      }
    }
    // Keep whole-sentence split when it uses at least ~45% of available room or >= 3 lines.
    if (head && (countWrappedLines(head, cpl) >= Math.min(3, available) || countWrappedLines(head, cpl) >= available * 0.45)) {
      return {
        head,
        rest: sentences.slice(usedIdx).join(' ').trim(),
      };
    }
  }

  // Word-boundary split for long run-on sentences or tight remaining space.
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    return { head: text.trim(), rest: '' };
  }
  let head = '';
  let cut = 0;
  for (let i = 0; i < words.length; i += 1) {
    const candidate = head ? `${head} ${words[i]}` : words[i]!;
    if (countWrappedLines(candidate, cpl) <= available) {
      head = candidate;
      cut = i + 1;
    } else {
      break;
    }
  }
  if (!head) {
    return { head: words[0]!, rest: words.slice(1).join(' ') };
  }
  return {
    head,
    rest: words.slice(cut).join(' ').trim(),
  };
}

function splitLinesSegmentToFit(
  lines: readonly string[],
  maxLines: number,
  cpl: number,
  lineScale: number,
  itemGap: number,
): { head: string[]; rest: string[] } {
  const head: string[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const cost = countWrappedLines(line, cpl) * lineScale + (head.length > 0 ? itemGap : 0);
    if (head.length > 0 && used + cost > maxLines) {
      return { head, rest: lines.slice(i) };
    }
    head.push(line);
    used += cost;
  }
  return { head, rest: [] };
}

/**
 * Losslessly repaginates stored slides to match the live reader viewport (`charsPerLine` x `maxLines`),
 * stitching unfinished sentences across old chunk boundaries and filling every card efficiently
 * without dropping a single character or mutating persisted storage.
 */
export function repaginateSlidesForViewport<T extends PaginatableSlide>(
  slides: readonly T[],
  fit: ViewportFitOptions,
): RepaginatedSlide<T>[] {
  if (slides.length === 0) {
    return [];
  }

  const cpl = Math.max(18, Math.floor(fit.charsPerLine));
  const maxLines = Math.max(6, Math.floor(fit.maxLines));
  const minChapterFlushLines = Math.max(3, maxLines * CHAPTER_FLUSH_FILL_RATIO);

  const out: RepaginatedSlide<T>[] = [];
  let pagePartCounter = 0;

  let curHeading: string | undefined;
  let curVariant: ReelSlideVariant = 'standard';
  let curLabel: string | undefined;
  let curChapterLabel: string | undefined;
  let curTemplate: T | undefined;
  let curSegments: BodySegment[] = [];
  let curUsedLines = 0;
  let curSourceIndices: number[] = [];
  let curSourceIds: string[] = [];
  let curSourceIdSet = new Set<string>();
  let curSourceIdxSet = new Set<number>();

  const hasBuffer = () => Boolean(curTemplate && (curHeading || curSegments.length > 0));

  const trackSource = (source: T, sourceIndex: number) => {
    if (!curTemplate) {
      curTemplate = source;
      curChapterLabel = source.chapterLabel;
    }
    if (!curSourceIdxSet.has(sourceIndex)) {
      curSourceIdxSet.add(sourceIndex);
      curSourceIndices.push(sourceIndex);
    }
    if (!curSourceIdSet.has(source.id)) {
      curSourceIdSet.add(source.id);
      curSourceIds.push(source.id);
    }
  };

  const flush = () => {
    if (!hasBuffer() || !curTemplate) {
      return;
    }
    const body = curSegments.map(formatSegment).filter(Boolean).join('\n\n');
    if (curHeading || body) {
      const partIdx = pagePartCounter++;
      const singleSource = curSourceIds.length === 1;
      const sourcePage = curTemplate.anchor.sourcePageIndex;
      const blocks = curSegments.map((seg, idx) =>
        segmentToContentBlock(seg, idx, sourcePage),
      );
      const slide = {
        ...curTemplate,
        id: singleSource ? `${curTemplate.id}:v${partIdx}` : `${curTemplate.id}:m${partIdx}`,
        variant: curVariant,
        label: curVariant === 'chapter' ? curLabel : undefined,
        chapterLabel: normalizeChapterLabel(curChapterLabel ?? curTemplate.chapterLabel),
        heading: curHeading,
        body,
        blocks,
      } as T;
      out.push({
        slide,
        primarySourceIndex: curSourceIndices[0] ?? 0,
        sourceSlideIndices: curSourceIndices,
        sourceSlideIds: curSourceIds,
      });
    }
    curHeading = undefined;
    curVariant = 'standard';
    curLabel = undefined;
    curChapterLabel = undefined;
    curTemplate = undefined;
    curSegments = [];
    curUsedLines = 0;
    curSourceIndices = [];
    curSourceIds = [];
    curSourceIdSet = new Set<string>();
    curSourceIdxSet = new Set<number>();
  };

  const pushSegment = (seg: BodySegment, source: T, sourceIndex: number) => {
    // Coalesce adjacent compact TOC / index runs without double-newline gaps.
    const lastSeg = curSegments[curSegments.length - 1];
    if (seg.kind === 'compact' && lastSeg && lastSeg.kind === 'compact') {
      let remainingLines = [...seg.lines];
      while (remainingLines.length > 0) {
        const room = maxLines - curUsedLines;
        const compactCpl = Math.max(12, Math.floor(cpl * 1.06));
        const { head, rest } = splitLinesSegmentToFit(
          remainingLines,
          room,
          compactCpl,
          COMPACT_LINE_SCALE,
          0,
        );
        if (head.length === 0) {
          if (hasBuffer()) {
            flush();
            continue;
          }
          head.push(remainingLines[0]!);
          rest.splice(0, 1);
        }
        trackSource(source, sourceIndex);
        const tailSeg = curSegments[curSegments.length - 1];
        if (tailSeg && tailSeg.kind === 'compact') {
          tailSeg.lines.push(...head);
          curUsedLines += head.reduce(
            (sum, line) => sum + countWrappedLines(line, compactCpl) * COMPACT_LINE_SCALE,
            0,
          );
        } else {
          const added: BodySegment = { kind: 'compact', lines: head, meta: seg.meta };
          curUsedLines +=
            (curSegments.length > 0 ? BLOCK_GAP_LINES : 0) + estimateSegmentLines(added, cpl);
          curSegments.push(added);
        }
        remainingLines = rest;
        if (remainingLines.length > 0) {
          flush();
        }
      }
      return;
    }

    if (seg.kind === 'heading') {
      const hCost = estimateSegmentLines(seg, cpl);
      const gap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
      if (hasBuffer() && curUsedLines + gap + hCost + HEADING_MIN_TAIL_LINES > maxLines) {
        flush();
      }
      trackSource(source, sourceIndex);
      if (!curHeading && curSegments.length === 0) {
        curHeading = seg.text;
        curUsedLines += estimateTopHeadingLines(seg.text, cpl);
      } else {
        curUsedLines += (curSegments.length > 0 ? BLOCK_GAP_LINES : 0) + hCost;
        curSegments.push(seg);
      }
      return;
    }

    if (seg.kind === 'paragraph' && seg.preserveLineBreaks) {
      let remainingLines = seg.text.split('\n').filter((l) => l.length > 0);
      while (remainingLines.length > 0) {
        const gap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
        const room = maxLines - curUsedLines - gap;
        if (hasBuffer() && room < 1.8) {
          flush();
          continue;
        }
        const { head, rest } = splitLinesSegmentToFit(remainingLines, room, cpl, 1, 0);
        if (head.length === 0) {
          if (hasBuffer()) {
            flush();
            continue;
          }
          head.push(remainingLines[0]!);
          rest.splice(0, 1);
        }
        trackSource(source, sourceIndex);
        const pieceSeg: BodySegment = {
          kind: 'paragraph',
          text: head.join('\n'),
          preserveLineBreaks: true,
          meta: seg.meta,
        };
        curSegments.push(pieceSeg);
        curUsedLines += gap + estimateSegmentLines(pieceSeg, cpl);
        remainingLines = rest;
        if (remainingLines.length > 0) {
          flush();
        }
      }
      return;
    }

    if (seg.kind === 'paragraph' || seg.kind === 'quote') {
      let remainingText = seg.text;
      while (remainingText) {
        const gap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
        const room = maxLines - curUsedLines - gap;
        const segForEstimate: BodySegment =
          seg.kind === 'quote'
            ? { kind: 'quote', text: remainingText, meta: seg.meta }
            : { kind: 'paragraph', text: remainingText, meta: seg.meta };
        const needed = estimateSegmentLines(segForEstimate, cpl);

        if (needed <= room) {
          trackSource(source, sourceIndex);
          curSegments.push(segForEstimate);
          curUsedLines += gap + needed;
          break;
        }

        // If buffer is already nearly full (< 1.8 lines free), start fresh instead of squeezing 1 orphan line.
        if (hasBuffer() && room < 1.8) {
          flush();
          continue;
        }

        // Avoid splitting tiny remaining space on quotes if buffer is populated.
        if (seg.kind === 'quote' && hasBuffer() && room < 3) {
          flush();
          continue;
        }

        const fitLines = Math.max(1, Math.floor(room));
        const effCpl = seg.kind === 'quote' ? Math.max(12, cpl - 3) : cpl;
        const { head, rest } = splitTextToFitLines(remainingText, effCpl, fitLines);
        if (!head) {
          if (hasBuffer()) {
            flush();
            continue;
          }
          break;
        }

        // If `splitTextToFitLines` had to emit on an empty buffer, always consume `head`.
        trackSource(source, sourceIndex);
        const pieceSeg: BodySegment =
          seg.kind === 'quote'
            ? { kind: 'quote', text: head, meta: seg.meta }
            : { kind: 'paragraph', text: head, meta: seg.meta };
        curSegments.push(pieceSeg);
        curUsedLines += gap + estimateSegmentLines(pieceSeg, cpl);
        remainingText = rest;
        if (remainingText) {
          flush();
        }
      }
      return;
    }

    if (seg.kind === 'equation') {
      const cost = estimateSegmentLines(seg, cpl);
      const gap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
      if (hasBuffer() && curUsedLines + gap + cost > maxLines) {
        flush();
      }
      trackSource(source, sourceIndex);
      curSegments.push(seg);
      curUsedLines += (curSegments.length > 1 ? BLOCK_GAP_LINES : 0) + cost;
      return;
    }

    if (
      seg.kind === 'list' ||
      seg.kind === 'compact' ||
      seg.kind === 'mono' ||
      seg.kind === 'table'
    ) {
      let remainingLines = seg.kind === 'list' ? [...seg.items] : [...seg.lines];
      let remainingRows =
        seg.kind === 'table' && seg.tableRows && seg.tableRows.length === seg.lines.length
          ? [...seg.tableRows]
          : undefined;
      const lineScale =
        seg.kind === 'compact'
          ? COMPACT_LINE_SCALE
          : seg.kind === 'mono' || seg.kind === 'table'
            ? MONO_LINE_SCALE
            : 1;
      const itemGap = seg.kind === 'list' ? LIST_ITEM_GAP_LINES : 0;
      const effCpl =
        seg.kind === 'compact'
          ? Math.max(12, Math.floor(cpl * 1.06))
          : seg.kind === 'mono' || seg.kind === 'table'
            ? Math.max(12, Math.floor(cpl * 1.05))
            : cpl;

      while (remainingLines.length > 0) {
        const gap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
        const room = maxLines - curUsedLines - gap;
        if (hasBuffer() && room < 1.2) {
          flush();
          continue;
        }
        const { head, rest } = splitLinesSegmentToFit(
          remainingLines,
          room,
          effCpl,
          lineScale,
          itemGap,
        );
        if (head.length === 0) {
          if (hasBuffer()) {
            flush();
            continue;
          }
          head.push(remainingLines[0]!);
          rest.splice(0, 1);
        }
        const headRows = remainingRows ? remainingRows.slice(0, head.length) : undefined;
        remainingRows = remainingRows ? remainingRows.slice(head.length) : undefined;
        trackSource(source, sourceIndex);
        const pieceSeg: BodySegment =
          seg.kind === 'list'
            ? { kind: 'list', ordered: seg.ordered, items: head, meta: seg.meta }
            : seg.kind === 'compact'
              ? { kind: 'compact', lines: head, meta: seg.meta }
              : seg.kind === 'table'
                ? {
                    kind: 'table',
                    lines: head,
                    ...(headRows ? { tableRows: headRows } : {}),
                    ...(seg.tableConfidence ? { tableConfidence: seg.tableConfidence } : {}),
                    ...(seg.uncertain !== undefined ? { uncertain: seg.uncertain } : {}),
                    meta: seg.meta,
                  }
                : { kind: 'mono', lines: head, meta: seg.meta };
        curSegments.push(pieceSeg);
        curUsedLines += gap + estimateSegmentLines(pieceSeg, cpl);
        remainingLines = rest;
        if (remainingLines.length > 0) {
          flush();
        }
      }
    }
  };

  const normalizeChapterLabel = (label: string | undefined): string | undefined => {
    if (!label) return undefined;
    const match = /^(Ch\.\s*\d+\s*·\s*)(.+)$/.exec(label);
    if (match?.[1] && match[2]) {
      return `${match[1]}${toDisplayTitleCase(match[2])}`;
    }
    return toDisplayTitleCase(label);
  };

  for (let i = 0; i < slides.length; i += 1) {
    const source = slides[i]!;
    const rawBody = normalizeUnicodeHyphens((source.body ?? source.summary ?? '').trim());
    const sourceHeading = source.heading ? normalizeUnicodeHyphens(source.heading) : undefined;
    const sourceChapterLabel = normalizeChapterLabel(source.chapterLabel);

    // Never merge across documents.
    if (curTemplate && curTemplate.anchor.documentId !== source.anchor.documentId) {
      flush();
    }

    // Keep slides with embedded images intact so figures stay anchored cleanly.
    if (source.imageUri) {
      flush();
      out.push({
        slide: source,
        primarySourceIndex: i,
        sourceSlideIndices: [i],
        sourceSlideIds: [source.id],
      });
      continue;
    }

    const isChapter = source.variant === 'chapter';
    if (isChapter && hasBuffer() && curUsedLines >= minChapterFlushLines) {
      flush();
    }

    const segments =
      source.blocks && source.blocks.length > 0
        ? segmentsFromStructuredBlocks(source.blocks, sourceHeading)
        : rawBody
          ? parseBodySegments(rawBody)
          : [];

    // Handle source slide's top heading.
    if (sourceHeading) {
      if (!hasBuffer()) {
        trackSource(source, i);
        curHeading = sourceHeading;
        curVariant = source.variant ?? 'standard';
        curLabel = source.label;
        curChapterLabel = sourceChapterLabel;
        curUsedLines += estimateTopHeadingLines(sourceHeading, cpl);
      } else {
        if (isChapter && sourceChapterLabel) {
          curChapterLabel = sourceChapterLabel;
        }
        pushSegment({ kind: 'heading', text: sourceHeading, level: 2 }, source, i);
      }
    } else if (isChapter && !hasBuffer()) {
      trackSource(source, i);
      curVariant = 'chapter';
      curLabel = source.label;
      curChapterLabel = sourceChapterLabel;
    }

    // Stitch unfinished sentence directly across old chunk boundary (e.g. "...it was" + "dried mulberries and walnuts.").
    let startIdx = 0;
    if (
      !sourceHeading &&
      segments.length > 0 &&
      segments[0]!.kind === 'paragraph' &&
      curSegments.length > 0
    ) {
      const lastSeg = curSegments[curSegments.length - 1];
      const nextSeg = segments[0]!;
      if (
        lastSeg &&
        lastSeg.kind === 'paragraph' &&
        !lastSeg.preserveLineBreaks &&
        !nextSeg.preserveLineBreaks &&
        isUnfinishedParagraphEnd(lastSeg.text) &&
        isContinuationParagraphStart(nextSeg.text)
      ) {
        const joinHyphen = /\p{Ll}-$/u.test(lastSeg.text) && /^\p{Ll}/u.test(nextSeg.text);
        const mergedText = joinHyphen
          ? `${lastSeg.text.slice(0, -1)}${nextSeg.text}`
          : `${lastSeg.text} ${nextSeg.text}`;
        curSegments.pop();
        const prevGap = curSegments.length > 0 ? BLOCK_GAP_LINES : 0;
        curUsedLines = Math.max(0, curUsedLines - estimateSegmentLines(lastSeg, cpl) - prevGap);
        pushSegment({ kind: 'paragraph', text: mergedText, meta: lastSeg.meta }, source, i);
        startIdx = 1;
      }
    }

    for (let s = startIdx; s < segments.length; s += 1) {
      pushSegment(segments[s]!, source, i);
    }

    if (!hasBuffer() && !sourceHeading && segments.length === 0) {
      // Preserve completely empty slide metadata only if it carries nothing? Skip empty noise.
      continue;
    }

    if (curChapterLabel === undefined && sourceChapterLabel) {
      curChapterLabel = sourceChapterLabel;
    }
  }

  flush();
  return out;
}
