import {
  cleanText,
  isChapterHeading,
  isHeadingBlock,
  repairHyphenation,
  repairHyphenationPreservingLines,
  splitIntoSentences,
} from './text';
import type {
  ContentBlock,
  ListBlock,
  RawTextBlock,
  TableBlock,
  TableRow,
  TocBlock,
} from './types';

function makeSourceMeta(
  sourcePage: number | undefined,
  blockIndex: number,
  raw?: RawTextBlock,
  documentId?: string,
) {
  const bounds =
    raw &&
    Number.isFinite(raw.x) &&
    Number.isFinite(raw.y) &&
    Number.isFinite(raw.width) &&
    Number.isFinite(raw.height)
      ? {
          x: Math.round(raw.x * 100) / 100,
          y: Math.round(raw.y * 100) / 100,
          width: Math.max(0, Math.round(raw.width * 100) / 100),
          height: Math.max(0, Math.round(raw.height * 100) / 100),
        }
      : undefined;
  const id =
    sourcePage !== undefined
      ? documentId
        ? `${documentId}:e1:p${sourcePage}:b${blockIndex}`
        : `${sourcePage}:${blockIndex}`
      : undefined;
  return {
    ...(id ? { id } : {}),
    ...(sourcePage !== undefined ? { sourcePage } : {}),
    sourceBlockIndex: blockIndex,
    ...(bounds ? { bounds } : {}),
  };
}

function copyBlockMeta(block: ContentBlock) {
  return {
    ...(block.id ? { id: block.id } : {}),
    ...(block.sourcePage !== undefined ? { sourcePage: block.sourcePage } : {}),
    ...(block.sourceBlockIndex !== undefined ? { sourceBlockIndex: block.sourceBlockIndex } : {}),
    ...(block.bounds ? { bounds: block.bounds } : {}),
  };
}

function parseDelimitedRow(line: string): TableRow {
  const cells = line.includes('|')
    ? line.split('|').map((c) => c.trim())
    : line.split('\t').map((c) => c.trim());
  return { cells };
}

/**
 * Attempts geometric table reconstruction (F09) on consecutive undelimited blocks
 * sharing baseline rows across >= 2 aligned columns.
 * Always marks inferred tables `tableConfidence: 'low'` and `uncertain: true`.
 */
function tryReconstructGeometricTable(
  rawBlocks: readonly RawTextBlock[],
  startIndex: number,
  sourcePage: number | undefined,
  documentId?: string,
): { block: TableBlock; consumed: number } | null {
  const rowGroups: Array<{ y: number; cells: RawTextBlock[] }> = [];
  let cursor = startIndex;

  while (cursor < rawBlocks.length) {
    const first = rawBlocks[cursor]!;
    const firstText = cleanText(first.text);
    if (!firstText || firstText.includes('\n') || firstText.length > 64) {
      break;
    }
    const tol = Math.max(4, first.fontSize * 0.45);
    const cells: RawTextBlock[] = [first];
    let probe = cursor + 1;
    while (probe < rawBlocks.length) {
      const next = rawBlocks[probe]!;
      const nextText = cleanText(next.text);
      if (
        !nextText ||
        nextText.includes('\n') ||
        nextText.length > 64 ||
        Math.abs(next.y - first.y) > tol
      ) {
        break;
      }
      cells.push(next);
      probe += 1;
    }
    if (cells.length < 2) {
      break;
    }
    // Require genuine horizontal separation between cells (avoid split prose phrases).
    cells.sort((a, b) => a.x - b.x);
    let separated = true;
    for (let i = 1; i < cells.length; i += 1) {
      const gap = cells[i]!.x - (cells[i - 1]!.x + cells[i - 1]!.width);
      if (gap < Math.max(10, first.fontSize * 0.8)) {
        separated = false;
        break;
      }
    }
    if (!separated) {
      break;
    }
    rowGroups.push({ y: first.y, cells });
    cursor = probe;
  }

  if (rowGroups.length < 2) {
    return null;
  }

  // Guard against treating 2-column prose sentences (without numeric cells) as tables.
  const allCells = rowGroups.flatMap((r) => r.cells);
  const hasNumericCell = allCells.some((c) => /\d/.test(c.text));
  const proseLikeCells = allCells.filter(
    (c) => c.text.trim().split(/\s+/).length >= 6 && /[.!?]$/.test(c.text.trim()),
  ).length;
  if (!hasNumericCell && proseLikeCells >= 2) {
    return null;
  }

  // Cluster column anchors using left, right (for right-aligned numbers), OR center edges.
  const fontSizes = allCells.map((c) => c.fontSize).filter((f) => f > 0).sort((a, b) => a - b);
  const medianRowFont = fontSizes.length > 0 ? fontSizes[Math.floor(fontSizes.length / 2)]! : 12;
  const colTol = Math.max(12, medianRowFont * 1.4);

  interface ColAnchor {
    left: number;
    center: number;
    right: number;
    count: number;
  }
  const anchorDistance = (a: ColAnchor, cell: RawTextBlock): number => {
    const right = cell.x + cell.width;
    const center = cell.x + cell.width / 2;
    return Math.min(
      Math.abs(cell.x - a.left),
      Math.abs(right - a.right),
      Math.abs(center - a.center) * 1.25,
    );
  };

  const colAnchors: ColAnchor[] = [];
  for (const row of rowGroups) {
    for (const cell of row.cells) {
      const right = cell.x + cell.width;
      const center = cell.x + cell.width / 2;
      let bestIdx = -1;
      let bestDist = colTol + 0.001;
      for (let i = 0; i < colAnchors.length; i += 1) {
        const d = anchorDistance(colAnchors[i]!, cell);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const a = colAnchors[bestIdx]!;
        const n = a.count + 1;
        a.left = (a.left * a.count + cell.x) / n;
        a.center = (a.center * a.count + center) / n;
        a.right = (a.right * a.count + right) / n;
        a.count = n;
      } else {
        colAnchors.push({ left: cell.x, center, right, count: 1 });
      }
    }
  }
  colAnchors.sort((a, b) => a.center - b.center);
  if (colAnchors.length < 2) {
    return null;
  }

  const tableRows: TableRow[] = rowGroups.map((row) => {
    const slots = new Array<string>(colAnchors.length).fill('');
    for (const cell of row.cells) {
      let bestCol = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let c = 0; c < colAnchors.length; c += 1) {
        const d = anchorDistance(colAnchors[c]!, cell);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      const txt = cleanText(cell.text);
      slots[bestCol] = slots[bestCol] ? `${slots[bestCol]} ${txt}` : txt;
    }
    return { cells: slots };
  });

  const block: TableBlock = {
    type: 'table',
    rows: tableRows.map((r) => r.cells.join(' | ')),
    tableRows,
    tableConfidence: 'low',
    uncertain: true,
    blockIndex: startIndex,
    ...makeSourceMeta(sourcePage, startIndex, rawBlocks[startIndex], documentId),
  };
  return { block, consumed: cursor - startIndex };
}

const UNORDERED_LIST_PATTERN = /^(?:[•◦▪‣∙·\-*–—]\s+)(.+)$/;
const ORDERED_LIST_PATTERN = /^(?:\d+[.)]\s+|\([a-z0-9]+\)\s+)(.+)$/i;
const EQUATION_SYMBOLS = /[=∑∫√≈≠≤≥±∈∉∀∃→⇒∞∂λμσθπ]/;
const DOT_LEADER_PAGE_PATTERN = /(?:\.\s*){3,}(?:\d{1,5}|[ivxlcdm]{1,6})\s*$/i;
const COMMA_INDEX_PATTERN = /^[^\n.!?]{2,76}(?:,\s*(?:\d{1,5}|[ivxlcdm]{1,6}))+\s*$/i;
const TRAILING_PAGE_ENTRY_PATTERN = /^[^\n.!?]{2,76}\s+(?:·\s*)?(?:\d{1,5}|[ivxlcdm]{1,6})\s*$/i;

/**
 * Collapses long Table of Contents spacer dot-leaders ("Chapter 1 . . . . . 14" -> "Chapter 1 · 14")
 * while keeping both the entry label and page reference intact.
 */
export function normalizeDotLeaders(line: string): string {
  return line
    .replace(/\s*(?:\.\s*){3,}\s*/g, ' · ')
    .replace(/\s*·\s*·\s*/g, ' · ')
    .trim();
}

function isStrongTocEntry(line: string): boolean {
  if (line.length > 140) {
    return false;
  }
  return DOT_LEADER_PAGE_PATTERN.test(line) || COMMA_INDEX_PATTERN.test(line);
}

function isCandidateTocEntry(line: string): boolean {
  if (line.length > 96) {
    return false;
  }
  return isStrongTocEntry(line) || TRAILING_PAGE_ENTRY_PATTERN.test(line);
}

const MATH_ABS_OR_COND_PATTERN = /(?:\|[a-z0-9_+\-*/()\s]{1,18}\|\s*[=<>≤≥≠≈]|[=<>≤≥≠≈]\s*\|[a-z0-9_+\-*/()\s]{1,18}\||\b[PQ]\s*\([^()]+\|[^()]+\))/i;

function isTableLine(text: string): boolean {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const pipeLines = lines.filter((l) => {
    if (MATH_ABS_OR_COND_PATTERN.test(l)) {
      return false;
    }
    const parts = l.split('|');
    if (parts.length < 2) {
      return false;
    }
    return l.includes(' | ') || parts.length >= 3;
  });
  if (pipeLines.length >= 2) {
    return true;
  }
  if (lines.length === 1) {
    const only = lines[0] ?? '';
    if (!MATH_ABS_OR_COND_PATTERN.test(only) && only.split(' | ').length >= 3) {
      return true;
    }
  }
  const tabLines = lines.filter((l) => l.includes('\t'));
  return tabLines.length >= 2;
}

function isEquationText(text: string): boolean {
  if (text.length > 140 || /\n/.test(text)) {
    return false;
  }
  if (!EQUATION_SYMBOLS.test(text)) {
    return false;
  }
  // Distinguish standalone equations from prose that happens to mention "x = y."
  const words = text.split(/\s+/).filter((w) => /^[A-Za-z]{4,}[.,;:!?]?$/.test(w));
  return words.length <= 2;
}

const DIALOGUE_TAG_PATTERN = /\b(?:he|she|they|i|we)\s+(?:said|asked|replied|whispered|shouted|muttered|answered|cried|added|laughed|smiled|sighed|murmured)\b|\b(?:said|asked|replied|whispered|shouted|muttered|answered)\s+\p{Lu}/iu;

function isVerseBlockText(text: string): boolean {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return false;
  }
  if (lines.some((l) => l.length > 76 || /\p{Ll}-$/u.test(l))) {
    return false;
  }
  if (
    lines.some(
      (l) =>
        UNORDERED_LIST_PATTERN.test(l) ||
        ORDERED_LIST_PATTERN.test(l) ||
        DOT_LEADER_PAGE_PATTERN.test(l) ||
        isCandidateTocEntry(l),
    )
  ) {
    return false;
  }
  let deliberateBreaks = 0;
  for (let i = 0; i < lines.length - 1; i += 1) {
    const cur = lines[i]!;
    const nxt = lines[i + 1]!;
    const curEndsNonTerminal = /[,;:—–]$/.test(cur) || !/[.!?…।॥。！？؟"”'’]$/.test(cur);
    const nxtStartsCap = /^\p{Lu}/u.test(nxt.replace(/^["“'‘(\[—–\s]+/, ''));
    if (curEndsNonTerminal && nxtStartsCap) {
      deliberateBreaks += 1;
    }
  }
  if (lines.length === 2) {
    return deliberateBreaks === 1 && /[,;—–]$/.test(lines[0]!) && lines[0]!.length <= 64 && lines[1]!.length <= 64;
  }
  const avgLen = lines.reduce((sum, l) => sum + l.length, 0) / lines.length;
  return deliberateBreaks >= Math.max(2, Math.ceil((lines.length - 1) * 0.6)) || (lines.length >= 4 && avgLen <= 48 && deliberateBreaks >= 1);
}

function isQuoteText(text: string): boolean {
  if (text.startsWith('> ')) {
    return true;
  }
  const trimmed = text.trim();
  if (trimmed.length < 40) {
    return false;
  }
  if (DIALOGUE_TAG_PATTERN.test(trimmed)) {
    return false;
  }
  return (
    (trimmed.startsWith('“') && trimmed.endsWith('”')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  );
}

/**
 * Classifies filtered raw PDF blocks into a typed structural IR (`ContentBlock[]`),
 * preserving source page/block IDs, coalescing consecutive lists & TOC rows, and
 * reconstructing delimited (`high` confidence) and geometric (`low` / `uncertain`) tables.
 */
export function buildContentBlocks(
  rawBlocks: readonly RawTextBlock[],
  medianFontSize: number,
  fixHyphens: boolean,
  sourcePage?: number,
  documentId?: string,
): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let prevRawY = Number.NaN;

  for (let blockIndex = 0; blockIndex < rawBlocks.length; blockIndex += 1) {
    const raw = rawBlocks[blockIndex]!;
    const cleaned = cleanText(raw.text);
    if (!cleaned) {
      continue;
    }

    const prevBlockForRow = blocks[blocks.length - 1];
    if (
      prevBlockForRow &&
      prevBlockForRow.type === 'toc' &&
      Number.isFinite(prevRawY) &&
      Math.abs(raw.y - prevRawY) <= 6 &&
      /^(?:\d{1,5}|[ivxlcdm]{1,6})$/i.test(cleaned) &&
      prevBlockForRow.entries.length > 0
    ) {
      const lastIdx = prevBlockForRow.entries.length - 1;
      prevBlockForRow.entries[lastIdx] = `${prevBlockForRow.entries[lastIdx]} · ${cleaned}`;
      continue;
    }
    prevRawY = raw.y;

    // Check table before hyphenation collapse so row newlines survive.
    if (isTableLine(cleaned)) {
      const rows = cleaned
        .split('\n')
        .map((r) => r.trim())
        .filter(Boolean);
      const tableRows = rows.map(parseDelimitedRow);
      const colCounts = new Set(tableRows.map((r) => r.cells.length));
      blocks.push({
        type: 'table',
        rows,
        tableRows,
        tableConfidence: colCounts.size === 1 ? 'high' : 'low',
        uncertain: colCounts.size > 1,
        blockIndex,
        ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
      });
      continue;
    }

    // Attempt geometric table detection on undelimited row/column cells (skip TOC rows).
    if (!isStrongTocEntry(cleaned) && !isCandidateTocEntry(cleaned)) {
      const geoTable = tryReconstructGeometricTable(rawBlocks, blockIndex, sourcePage, documentId);
      if (geoTable) {
        blocks.push(geoTable.block);
        blockIndex += geoTable.consumed - 1;
        continue;
      }
    }

    // Check multi-line list inside a single raw block before collapsing newlines.
    const rawLines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
    const firstUnordered = rawLines[0] ? UNORDERED_LIST_PATTERN.exec(rawLines[0]) : null;
    const firstOrdered = rawLines[0] ? ORDERED_LIST_PATTERN.exec(rawLines[0]) : null;
    if (firstUnordered || firstOrdered) {
      const ordered = Boolean(firstOrdered);
      const markerRe = ordered ? ORDERED_LIST_PATTERN : UNORDERED_LIST_PATTERN;
      const items: string[] = [];
      for (const line of rawLines) {
        const m = markerRe.exec(line);
        if (m?.[1]) {
          items.push(fixHyphens ? repairHyphenation(m[1]) : m[1].trim());
        } else if (items.length > 0) {
          const prev = items[items.length - 1]!;
          const joined = fixHyphens ? repairHyphenation(`${prev}\n${line}`) : `${prev} ${line}`;
          items[items.length - 1] = joined;
        }
      }
      const prevBlock = blocks[blocks.length - 1];
      if (prevBlock && prevBlock.type === 'list' && prevBlock.ordered === ordered) {
        prevBlock.items.push(...items);
      } else {
        blocks.push({
          type: 'list',
          ordered,
          items,
          blockIndex,
          ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
        });
      }
      continue;
    }

    const keepLineBreaks =
      Boolean(raw.preserveLineBreaks) ||
      (!isHeadingBlock(raw, medianFontSize) && isVerseBlockText(cleaned));
    if (keepLineBreaks) {
      const verseText = repairHyphenationPreservingLines(cleaned);
      if (verseText) {
        blocks.push({
          type: 'paragraph',
          text: verseText,
          preserveLineBreaks: true,
          blockIndex,
          ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
        });
      }
      continue;
    }

    const normalized = fixHyphens ? repairHyphenation(cleaned) : cleaned;
    if (!normalized) {
      continue;
    }

    // Catch explicit dot-leader TOC / comma-separated Index entries before heading detection
    // so "Chapter 1 . . . . 1" is never misclassified as a chapter opener.
    if (isStrongTocEntry(normalized)) {
      const entry = normalizeDotLeaders(normalized);
      const prevBlock = blocks[blocks.length - 1];
      if (prevBlock && prevBlock.type === 'toc') {
        prevBlock.entries.push(entry);
      } else {
        blocks.push({
          type: 'toc',
          entries: [entry],
          blockIndex,
          ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
        });
      }
      continue;
    }

    if (isHeadingBlock(raw, medianFontSize)) {
      const isChapter = isChapterHeading(normalized, raw.fontSize, medianFontSize);
      const level: 1 | 2 | 3 = isChapter
        ? 1
        : raw.fontSize >= medianFontSize * 1.25
          ? 2
          : 3;
      blocks.push({
        type: 'heading',
        text: normalized,
        level,
        isChapter,
        fontSize: raw.fontSize,
        blockIndex,
        ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
      });
      continue;
    }

    // Coalesce multi-line Table of Contents / Index blocks into compact single-newline entries.
    if (rawLines.length >= 2 && rawLines.every((l) => isCandidateTocEntry(l))) {
      const entries = rawLines.map(normalizeDotLeaders);
      const prevBlock = blocks[blocks.length - 1];
      if (prevBlock && prevBlock.type === 'toc') {
        prevBlock.entries.push(...entries);
      } else {
        blocks.push({
          type: 'toc',
          entries,
          blockIndex,
          ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
        });
      }
      continue;
    }

    if (
      isCandidateTocEntry(normalized) &&
      !isChapterHeading(normalized, raw.fontSize, medianFontSize)
    ) {
      const prevBlock = blocks[blocks.length - 1];
      const entry = normalizeDotLeaders(normalized);
      if (prevBlock && prevBlock.type === 'toc') {
        prevBlock.entries.push(entry);
        continue;
      }
      if (
        prevBlock &&
        prevBlock.type === 'paragraph' &&
        isCandidateTocEntry(prevBlock.text)
      ) {
        blocks[blocks.length - 1] = {
          type: 'toc',
          entries: [normalizeDotLeaders(prevBlock.text), entry],
          blockIndex: prevBlock.blockIndex,
          ...makeSourceMeta(sourcePage, prevBlock.blockIndex, raw, documentId),
        };
        continue;
      }
    }

    if (isEquationText(normalized)) {
      blocks.push({
        type: 'equation',
        text: normalized,
        blockIndex,
        ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
      });
      continue;
    }

    if (isQuoteText(normalized)) {
      const text = normalized.startsWith('> ') ? normalized.slice(2).trim() : normalized;
      blocks.push({
        type: 'quote',
        text,
        blockIndex,
        ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
      });
      continue;
    }

    blocks.push({
      type: 'paragraph',
      text: normalized,
      blockIndex,
      ...makeSourceMeta(sourcePage, blockIndex, raw, documentId),
    });
  }

  return blocks;
}

/**
 * Formats one structured `ContentBlock` into readable text without losing list,
 * quote, table, or equation formatting.
 */
export function formatContentBlock(block: ContentBlock): string {
  switch (block.type) {
    case 'heading':
      return block.text;
    case 'paragraph':
      return block.text;
    case 'list':
      return block.items
        .map((item, idx) => (block.ordered ? `${idx + 1}. ${item}` : `• ${item}`))
        .join('\n');
    case 'quote':
      return `> ${block.text}`;
    case 'table':
      return block.rows.join('\n');
    case 'toc':
      return block.entries.join('\n');
    case 'equation':
      return block.text;
    case 'image':
      return '';
  }
}

/**
 * Joins distinct structural blocks with double newlines so paragraph boundaries
 * survive into slides, search snippets, and Markdown exports.
 */
export function formatContentBlocks(blocks: readonly ContentBlock[]): string {
  return blocks
    .map(formatContentBlock)
    .filter((s) => s.length > 0)
    .join('\n\n');
}

function splitLongText(text: string, maxChars: number): string[] {
  const cleaned = text.trim();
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

/**
 * Splits an oversized `ContentBlock` cleanly along its own natural boundary:
 * - lists split between items (never mid-bullet)
 * - tables split between rows
 * - paragraphs/quotes split between sentences
 */
export function splitOversizedBlock(block: ContentBlock, maxChars: number): ContentBlock[] {
  if (formatContentBlock(block).length <= maxChars) {
    return [block];
  }

  if (block.type === 'list') {
    const out: ListBlock[] = [];
    let currentItems: string[] = [];
    let currentLen = 0;

    for (const item of block.items) {
      const itemLen = item.length + 4;
      if (currentLen + itemLen > maxChars && currentItems.length > 0) {
        out.push({ ...copyBlockMeta(block), type: 'list', ordered: block.ordered, items: currentItems, blockIndex: block.blockIndex });
        currentItems = [];
        currentLen = 0;
      }
      if (item.length > maxChars) {
        const parts = splitLongText(item, maxChars - 4);
        for (const p of parts) {
          out.push({ ...copyBlockMeta(block), type: 'list', ordered: block.ordered, items: [p], blockIndex: block.blockIndex });
        }
      } else {
        currentItems.push(item);
        currentLen += itemLen;
      }
    }
    if (currentItems.length > 0) {
      out.push({ ...copyBlockMeta(block), type: 'list', ordered: block.ordered, items: currentItems, blockIndex: block.blockIndex });
    }
    return out;
  }

  if (block.type === 'table') {
    const out: ContentBlock[] = [];
    const hasAlignedRows = Boolean(block.tableRows && block.tableRows.length === block.rows.length);
    let rows: string[] = [];
    let tableRows: TableRow[] = [];
    let len = 0;
    for (let i = 0; i < block.rows.length; i += 1) {
      const row = block.rows[i]!;
      if (len + row.length + 1 > maxChars && rows.length > 0) {
        out.push({
          ...copyBlockMeta(block),
          type: 'table',
          rows,
          ...(hasAlignedRows ? { tableRows } : {}),
          ...(block.tableConfidence ? { tableConfidence: block.tableConfidence } : {}),
          ...(block.uncertain !== undefined ? { uncertain: block.uncertain } : {}),
          blockIndex: block.blockIndex,
        });
        rows = [];
        tableRows = [];
        len = 0;
      }
      rows.push(row);
      if (hasAlignedRows) tableRows.push(block.tableRows![i]!);
      len += row.length + 1;
    }
    if (rows.length > 0) {
      out.push({
        ...copyBlockMeta(block),
        type: 'table',
        rows,
        ...(hasAlignedRows ? { tableRows } : {}),
        ...(block.tableConfidence ? { tableConfidence: block.tableConfidence } : {}),
        ...(block.uncertain !== undefined ? { uncertain: block.uncertain } : {}),
        blockIndex: block.blockIndex,
      });
    }
    return out;
  }

  if (block.type === 'toc') {
    const out: TocBlock[] = [];
    let entries: string[] = [];
    let len = 0;
    for (const entry of block.entries) {
      const sep = entries.length > 0 ? 1 : 0;
      if (len + sep + entry.length > maxChars && entries.length > 0) {
        out.push({ ...copyBlockMeta(block), type: 'toc', entries, blockIndex: block.blockIndex });
        entries = [];
        len = 0;
      }
      if (entry.length > maxChars) {
        const parts = splitLongText(entry, maxChars);
        for (const p of parts) {
          out.push({ ...copyBlockMeta(block), type: 'toc', entries: [p], blockIndex: block.blockIndex });
        }
      } else {
        entries.push(entry);
        len += sep + entry.length;
      }
    }
    if (entries.length > 0) {
      out.push({ ...copyBlockMeta(block), type: 'toc', entries, blockIndex: block.blockIndex });
    }
    return out;
  }

  if (block.type === 'paragraph' && block.preserveLineBreaks) {
    const lines = block.text.split('\n').filter((l) => l.length > 0);
    const out: ContentBlock[] = [];
    let buf: string[] = [];
    let len = 0;
    for (const line of lines) {
      const sep = buf.length > 0 ? 1 : 0;
      if (len + sep + line.length > maxChars && buf.length > 0) {
        out.push({ ...block, text: buf.join('\n') });
        buf = [];
        len = 0;
      }
      if (line.length > maxChars) {
        for (const piece of splitLongText(line, maxChars)) {
          out.push({ ...block, text: piece });
        }
      } else {
        buf.push(line);
        len += (buf.length > 1 ? 1 : 0) + line.length;
      }
    }
    if (buf.length > 0) {
      out.push({ ...block, text: buf.join('\n') });
    }
    return out;
  }

  if (block.type === 'paragraph' || block.type === 'quote') {
    return splitLongText(block.text, maxChars).map((text) => ({ ...block, text }));
  }

  return [block];
}
