import type { RawTextBlock } from './types';

const CHAPTER_PATTERN = /^(chapter|part|section)\s+(\d+|[ivxlcdm]+)\b/i;
const NUMBERED_SECTION_PATTERN = /^\d+(\.\d+){0,2}\s+[A-Z][^\n]{2,80}$/;
const TOC_LEADER_LINE_PATTERN = /(?:\.\s*){3,}(?:\d{1,5}|[ivxlcdm]{1,6})\s*$/i;

const SHORT_ACRONYMS = new Set(['AI', 'API', 'CPU', 'GPU', 'HTML', 'ID', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'PDF', 'RAM', 'SQL', 'TOC', 'UI', 'URL', 'UX', 'XML']);
const SMALL_TITLE_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'via', 'with']);

/**
 * Normalizes repeated/mixed PDF hyphen artifacts ("twenty-‐six", "wrought-\u00adiron")
 * while keeping normal compound hyphens ("well-known", "flat-nosed") intact.
 */
export function normalizeUnicodeHyphens(input: string): string {
  return input
    .replace(/\u00ad/g, '')
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/([A-Za-z])-{2,}([A-Za-z])/g, '$1-$2');
}

/**
 * Converts ALL-CAPS PDF header labels (e.g. "THE KITE RUNNER") into readable
 * title case while preserving normal mixed-case strings and common acronyms.
 */
export function toDisplayTitleCase(input: string): string {
  const cleaned = cleanText(input);
  const letters = cleaned.replace(/[^A-Za-z]/g, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) {
    return cleaned;
  }
  const words = cleaned.split(/\s+/);
  return words
    .map((word, idx) => {
      const bare = word.replace(/[^A-Za-z]/g, '');
      if (SHORT_ACRONYMS.has(bare)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (idx > 0 && idx < words.length - 1 && SMALL_TITLE_WORDS.has(lower)) {
        return lower;
      }
      return lower.replace(/[a-z]/, (ch) => ch.toUpperCase());
    })
    .join(' ');
}

/**
 * Collapses control characters, soft/duplicate hyphens, non-breaking spaces, and repeated whitespace.
 */
export function cleanText(input: string): string {
  return normalizeUnicodeHyphens(input)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Produces a stable comparison key for repeated running headers/footers.
 * Strips standalone page digits so "Journal — 4" and "Journal — 5" collide.
 */
export function normalizeHeaderFooterKey(text: string): string {
  return cleanText(text)
    .toLowerCase()
    .replace(/\bpage\s+\d+(\s*(of|\/)\s*\d+)?\b/gi, '')
    .replace(/\b\d+\b/g, '')
    .replace(/[\s\-–—|·•/]+/g, ' ')
    .trim();
}

/**
 * Repairs PDF line-break hyphenations (e.g. "archi-\ntecture" -> "architecture")
 * and duplicate Unicode hyphens while keeping normal compound hyphens ("well-known").
 */
export function repairHyphenation(text: string): string {
  return normalizeUnicodeHyphens(text)
    .replace(/([a-z])-\s*\n\s*([a-z])/g, '$1$2')
    .replace(/\n+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function computeMedianFontSize(sizes: readonly number[]): number {
  const valid = sizes.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (valid.length === 0) {
    return 12;
  }
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 0) {
    return ((valid[mid - 1] ?? 12) + (valid[mid] ?? 12)) / 2;
  }
  return valid[mid] ?? 12;
}

export function isChapterHeading(text: string, fontSize: number, medianFontSize: number): boolean {
  const cleaned = cleanText(text);
  if (TOC_LEADER_LINE_PATTERN.test(cleaned)) {
    return false;
  }
  if (CHAPTER_PATTERN.test(cleaned)) {
    return true;
  }
  return cleaned.length <= 72 && fontSize >= medianFontSize * 1.48;
}

export function isHeadingBlock(block: RawTextBlock, medianFontSize: number): boolean {
  const text = cleanText(block.text);
  if (text.length === 0 || text.length > 140) {
    return false;
  }
  if (TOC_LEADER_LINE_PATTERN.test(text)) {
    return false;
  }
  if (CHAPTER_PATTERN.test(text) || NUMBERED_SECTION_PATTERN.test(text)) {
    return true;
  }
  const words = text.split(/\s+/).length;
  if (words > 14) {
    return false;
  }
  if (block.fontSize >= medianFontSize * 1.18) {
    return true;
  }
  if (block.isBold && words <= 10 && !/[.!?]$/.test(text)) {
    return true;
  }
  return false;
}

export function splitIntoSentences(text: string): string[] {
  const cleaned = cleanText(text);
  if (!cleaned) {
    return [];
  }
  // Keep closing quotes/brackets attached to the sentence punctuation so dialogue
  // like `"Hello?" Baba asked.` never detaches the closing quote onto the next sentence.
  const parts = cleaned.match(/[^.!?]+[.!?]+["”’')\]}]*(?:\s+|$)|[^.!?]+$/g);
  return (parts ?? [cleaned]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Truncates text cleanly on a word boundary without breaking mid-word.
 */
export function truncateAtWordBoundary(text: string, maxChars: number): string {
  const cleaned = cleanText(text);
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  const slice = cleaned.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd().replace(/[,;:\-]+$/, '')}…`;
}

const TERMINAL_PUNCTUATION = /[.!?…"”'’)\]]$/;
const CONTINUATION_START = /^[a-z0-9,;:—–\-(]/;

/**
 * True when a paragraph ends mid-sentence (likely broken across a PDF page boundary).
 */
export function isUnfinishedParagraphEnd(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.endsWith(':')) {
    return false;
  }
  return !TERMINAL_PUNCTUATION.test(trimmed);
}

/**
 * True when the opening of the next page's first paragraph continues the prior sentence.
 */
export function isContinuationParagraphStart(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && CONTINUATION_START.test(trimmed);
}
