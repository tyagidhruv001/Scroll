import type { RawTextBlock } from './types';

const CHAPTER_PATTERN = /^(chapter|part|section)\s+(\d+|[ivxlcdm]+)\b/i;
const NUMBERED_SECTION_PATTERN = /^\d+(\.\d+){0,2}\s+[A-Z][^\n]{2,80}$/;

/**
 * Collapses control characters, non-breaking spaces, and repeated whitespace.
 */
export function cleanText(input: string): string {
  return input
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
 * while keeping normal intra-line hyphenated compounds ("well-known", "10-20").
 */
export function repairHyphenation(text: string): string {
  return text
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
  const parts = cleaned.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g);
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

/**
 * Builds concise copy for the reader's "Key Points" mode.
 */
export function summarizeForKeyPoints(body: string, maxChars = 220): string {
  const sentences = splitIntoSentences(body);
  if (sentences.length === 0) {
    return '';
  }
  let out = sentences[0]!;
  if (out.length < maxChars * 0.55 && sentences[1]) {
    const candidate = `${out} ${sentences[1]}`;
    if (candidate.length <= maxChars) {
      out = candidate;
    }
  }
  return truncateAtWordBoundary(out, maxChars);
}

/**
 * Extracts the sharpest single declarative sentence for the KEY TAKEAWAY box.
 */
export function extractTakeaway(body: string, heading?: string): string {
  const sentences = splitIntoSentences(body);
  const ideal = sentences.find((s) => s.length >= 36 && s.length <= 160);
  if (ideal) {
    return ideal;
  }
  if (sentences[0]) {
    return truncateAtWordBoundary(sentences[0], 160);
  }
  return heading ? truncateAtWordBoundary(heading, 120) : '';
}
