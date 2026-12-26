import {
  cleanText,
  isChapterHeading,
  isHeadingBlock,
  repairHyphenation,
  splitIntoSentences,
} from './text';
import type { ContentBlock, ListBlock, RawTextBlock, TocBlock } from './types';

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

function isTableLine(text: string): boolean {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const pipeLines = lines.filter((l) => l.split('|').length >= 2);
  if (pipeLines.length >= 2) {
    return true;
  }
  if (lines.length === 1 && (lines[0]?.split('|').length ?? 0) >= 3) {
    return true;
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

function isQuoteText(text: string): boolean {
  if (text.startsWith('> ')) {
    return true;
  }
  const trimmed = text.trim();
  if (trimmed.length < 24) {
    return false;
  }
  return (
    (trimmed.startsWith('“') && trimmed.endsWith('”')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  );
}

/**
 * Classifies filtered raw PDF blocks into a typed structural IR (`ContentBlock[]`),
 * coalescing consecutive list items and preserving paragraph/table/quote/equation roles.
 */
export function buildContentBlocks(
  rawBlocks: readonly RawTextBlock[],
  medianFontSize: number,
  fixHyphens: boolean,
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
      blocks.push({ type: 'table', rows, blockIndex });
      continue;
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
        blocks.push({ type: 'list', ordered, items, blockIndex });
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
        blocks.push({ type: 'toc', entries: [entry], blockIndex });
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
        blocks.push({ type: 'toc', entries, blockIndex });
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
        };
        continue;
      }
    }

    if (isEquationText(normalized)) {
      blocks.push({ type: 'equation', text: normalized, blockIndex });
      continue;
    }

    if (isQuoteText(normalized)) {
      const text = normalized.startsWith('> ') ? normalized.slice(2).trim() : normalized;
      blocks.push({ type: 'quote', text, blockIndex });
      continue;
    }

    blocks.push({ type: 'paragraph', text: normalized, blockIndex });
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
        out.push({ type: 'list', ordered: block.ordered, items: currentItems, blockIndex: block.blockIndex });
        currentItems = [];
        currentLen = 0;
      }
      if (item.length > maxChars) {
        const parts = splitLongText(item, maxChars - 4);
        for (const p of parts) {
          out.push({ type: 'list', ordered: block.ordered, items: [p], blockIndex: block.blockIndex });
        }
      } else {
        currentItems.push(item);
        currentLen += itemLen;
      }
    }
    if (currentItems.length > 0) {
      out.push({ type: 'list', ordered: block.ordered, items: currentItems, blockIndex: block.blockIndex });
    }
    return out;
  }

  if (block.type === 'table') {
    const out: ContentBlock[] = [];
    let rows: string[] = [];
    let len = 0;
    for (const row of block.rows) {
      if (len + row.length + 1 > maxChars && rows.length > 0) {
        out.push({ type: 'table', rows, blockIndex: block.blockIndex });
        rows = [];
        len = 0;
      }
      rows.push(row);
      len += row.length + 1;
    }
    if (rows.length > 0) {
      out.push({ type: 'table', rows, blockIndex: block.blockIndex });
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
        out.push({ type: 'toc', entries, blockIndex: block.blockIndex });
        entries = [];
        len = 0;
      }
      if (entry.length > maxChars) {
        const parts = splitLongText(entry, maxChars);
        for (const p of parts) {
          out.push({ type: 'toc', entries: [p], blockIndex: block.blockIndex });
        }
      } else {
        entries.push(entry);
        len += sep + entry.length;
      }
    }
    if (entries.length > 0) {
      out.push({ type: 'toc', entries, blockIndex: block.blockIndex });
    }
    return out;
  }

  if (block.type === 'paragraph' || block.type === 'quote') {
    return splitLongText(block.text, maxChars).map((text) => ({ ...block, text }));
  }

  return [block];
}
