import type { RawTextBlock } from './types';

const CHAPTER_PATTERN = /^(chapter|part|section)\s+(\d+|[ivxlcdm]+)\b/i;
const NUMBERED_SECTION_PATTERN = /^\d+(?:\.\d+){0,2}\s+\p{Lu}[^\n]{2,80}$/u;
const TOC_LEADER_LINE_PATTERN = /(?:\.\s*){3,}(?:\d{1,5}|[ivxlcdm]{1,6})\s*$/i;

const SHORT_ACRONYMS = new Set([
  'AI', 'API', 'CPU', 'GPU', 'HTML', 'ID', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX',
  'PDF', 'RAM', 'SQL', 'TOC', 'UI', 'URL', 'UX', 'XML',
]);
const SMALL_TITLE_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'via', 'with',
]);
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'al', 'ed', 'eds',
  'fig', 'figs', 'eq', 'eqs', 'ref', 'refs', 'sec', 'ch', 'vol', 'no', 'nos', 'p', 'pp',
  'cf', 'approx', 'est', 'inc', 'ltd', 'co', 'dept', 'univ', 'jan', 'feb', 'mar', 'apr',
  'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
]);

const LIGATURE_MAP: Record<string, string> = {
  '\ufb00': 'ff',
  '\ufb01': 'fi',
  '\ufb02': 'fl',
  '\ufb03': 'ffi',
  '\ufb04': 'ffl',
  '\ufb05': 'ft',
  '\ufb06': 'st',
};

const LIGATURE_PATTERN = /[\ufb00-\ufb06]/g;
const INVISIBLE_ARTIFACT_PATTERN = /[\u200b\u2060\ufeff]/g;

/**
 * Expands PDF presentation-form ligatures (fi, fl, ff, ffi, ffl, ft, st) and
 * strips invisible zero-width space / BOM / word-joiner artifacts while keeping
 * ZWNJ/ZWJ (\u200c/\u200d) intact for Indic, Persian, and Arabic shaping.
 */
export function normalizePdfTextArtifacts(input: string): string {
  return input
    .replace(LIGATURE_PATTERN, (ch) => LIGATURE_MAP[ch] ?? ch)
    .replace(INVISIBLE_ARTIFACT_PATTERN, '');
}

/**
 * Slices a string to at most `maxLen` UTF-16 code units without splitting a
 * surrogate pair (emoji, mathematical alphanumeric symbols, CJK Extension B).
 */
export function sliceUtf16Safe(input: string, maxLen: number): string {
  if (maxLen <= 0) {
    return '';
  }
  if (input.length <= maxLen) {
    return input;
  }
  const lastCode = input.charCodeAt(maxLen - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    return input.slice(0, maxLen - 1);
  }
  return input.slice(0, maxLen);
}

/**
 * Normalizes repeated/mixed PDF hyphen artifacts ("twenty-‐six", "wrought-\u00adiron")
 * while keeping normal compound hyphens ("well-known", "flat-nosed") intact.
 */
export function normalizeUnicodeHyphens(input: string): string {
  return normalizePdfTextArtifacts(input)
    .replace(/\u00ad/g, '')
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/(\p{L})-{2,}(\p{L})/gu, '$1-$2');
}

/**
 * Converts ALL-CAPS PDF header labels (e.g. "THE KITE RUNNER", "RÉSUMÉ ÉTÉ") into
 * readable title case while preserving mixed-case strings and common acronyms.
 */
export function toDisplayTitleCase(input: string): string {
  const cleaned = cleanText(input);
  const letters = cleaned.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) {
    return cleaned;
  }
  const words = cleaned.split(/\s+/);
  return words
    .map((word, idx) => {
      const bare = word.replace(/[^\p{L}]/gu, '');
      if (SHORT_ACRONYMS.has(bare)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (idx > 0 && idx < words.length - 1 && SMALL_TITLE_WORDS.has(lower)) {
        return lower;
      }
      return lower.replace(/\p{L}/u, (ch) => ch.toUpperCase());
    })
    .join(' ');
}

/**
 * Collapses control characters, ligatures, soft/duplicate hyphens, non-breaking
 * spaces, and repeated horizontal whitespace.
 */
export function cleanText(input: string): string {
  return normalizeUnicodeHyphens(input)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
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
 * Repairs PDF line-break hyphenations (e.g. "archi-\ntecture" -> "architecture",
 * "na-\nïve" -> "naïve") and duplicate Unicode hyphens while keeping normal
 * compounds ("well-known") and suspended hyphens ("first- and second-order").
 */
export function repairHyphenation(text: string): string {
  return normalizeUnicodeHyphens(text)
    .replace(/(\p{Ll})-\s*\n\s*(\p{Ll})/gu, '$1$2')
    .replace(/\n+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Normalizes ligatures, invisible chars, and Unicode hyphens while strictly
 * preserving every single line break (for poetry, verse, lyrics, addresses, code).
 */
export function repairHyphenationPreservingLines(text: string): string {
  return normalizeUnicodeHyphens(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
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

/**
 * True only when the heading explicitly begins with "Chapter N", "Part II", or
 * "Section 3" (and is short enough to be a structural title rather than a sentence).
 */
export function isExplicitChapterHeading(text: string): boolean {
  const cleaned = cleanText(text);
  if (cleaned.length === 0 || cleaned.length > 120 || TOC_LEADER_LINE_PATTERN.test(cleaned)) {
    return false;
  }
  if (!CHAPTER_PATTERN.test(cleaned)) {
    return false;
  }
  const words = cleaned.split(/\s+/).length;
  if (words > 14 && /[.!?]$/.test(cleaned)) {
    return false;
  }
  return true;
}

export function isChapterHeading(text: string, fontSize: number, medianFontSize: number): boolean {
  const cleaned = cleanText(text);
  if (TOC_LEADER_LINE_PATTERN.test(cleaned)) {
    return false;
  }
  if (isExplicitChapterHeading(cleaned)) {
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
  if (isExplicitChapterHeading(text) || NUMBERED_SECTION_PATTERN.test(text)) {
    return true;
  }
  const words = text.split(/\s+/).length;
  if (words > 14) {
    return false;
  }
  if (block.fontSize >= medianFontSize * 1.18) {
    return true;
  }
  if (block.isBold && words <= 10 && !/[.!?।。！？؟]$/.test(text)) {
    return true;
  }
  return false;
}

function isSentenceTerminator(ch: string): boolean {
  return (
    ch === '.' ||
    ch === '!' ||
    ch === '?' ||
    ch === '।' ||
    ch === '॥' ||
    ch === '。' ||
    ch === '！' ||
    ch === '？' ||
    ch === '؟'
  );
}

function isClosingQuoteOrBracket(ch: string): boolean {
  return (
    ch === '"' ||
    ch === '”' ||
    ch === '’' ||
    ch === "'" ||
    ch === ')' ||
    ch === ']' ||
    ch === '}'
  );
}

function isAbbreviationDot(text: string, dotIndex: number): boolean {
  const next = text[dotIndex + 1] ?? '';
  const prev = text[dotIndex - 1] ?? '';

  // Decimal numbers ("3.14") or ellipses ("...")
  if (/\d/.test(prev) && /\d/.test(next)) {
    return true;
  }
  if (next === '.' || prev === '.') {
    return true;
  }

  // Extract the token immediately preceding the dot.
  let start = dotIndex - 1;
  while (start >= 0 && /[\p{L}.]/u.test(text[start]!)) {
    start -= 1;
  }
  const token = text.slice(start + 1, dotIndex + 1);
  const lower = token.toLowerCase();

  // Common multi-dot Latin abbreviations ("e.g.", "i.e.", "a.m.", "p.m.", "u.s.")
  if (/^(?:e\.g|i\.e|a\.m|p\.m|u\.s|u\.k|u\.n|vs|cf)\.$/.test(lower)) {
    // Allow sentence break after a.m./p.m. if followed by whitespace + uppercase start
    if ((lower === 'a.m.' || lower === 'p.m.') && /^\s+\p{Lu}/u.test(text.slice(dotIndex + 1))) {
      return false;
    }
    return true;
  }

  const bare = token.replace(/\.$/g, '').toLowerCase();
  if (ABBREVIATIONS.has(bare)) {
    return true;
  }

  // Single uppercase initial ("J. K. Rowling") followed by whitespace and uppercase letter
  if (bare.length === 1 && /\p{Lu}/u.test(token[0] ?? '') && /^\s+\p{Lu}/u.test(text.slice(dotIndex + 1))) {
    return true;
  }

  return false;
}

/**
 * Splits text into sentences while respecting closing quotes, common abbreviations
 * (Dr., Fig., e.g., i.e., p., vs.), decimals (3.14), initials (J. K. Rowling), and
 * multilingual terminators (Devanagari danda, CJK punctuation, Arabic question mark).
 */
export function splitIntoSentences(text: string): string[] {
  const cleaned = cleanText(text);
  if (!cleaned) {
    return [];
  }
  const out: string[] = [];
  let start = 0;
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i]!;
    if (isSentenceTerminator(ch)) {
      if (ch === '.' && isAbbreviationDot(cleaned, i)) {
        i += 1;
        continue;
      }
      // Consume repeated terminators ("?!", "...") and trailing closing quotes/brackets.
      let end = i + 1;
      while (end < cleaned.length && isSentenceTerminator(cleaned[end]!)) {
        end += 1;
      }
      while (end < cleaned.length && isClosingQuoteOrBracket(cleaned[end]!)) {
        end += 1;
      }
      const isCjkOrIndic = /[।॥。！？؟]/.test(ch);
      if (end >= cleaned.length || /\s/.test(cleaned[end]!) || isCjkOrIndic) {
        const piece = cleaned.slice(start, end).trim();
        if (piece) {
          out.push(piece);
        }
        while (end < cleaned.length && /\s/.test(cleaned[end]!)) {
          end += 1;
        }
        start = end;
        i = end;
        continue;
      }
    }
    i += 1;
  }

  const tail = cleaned.slice(start).trim();
  if (tail) {
    out.push(tail);
  }
  return out;
}

/**
 * Truncates text cleanly on a word boundary without breaking mid-word or splitting
 * UTF-16 surrogate pairs.
 */
export function truncateAtWordBoundary(text: string, maxChars: number): string {
  const cleaned = cleanText(text);
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  const slice = sliceUtf16Safe(cleaned, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd().replace(/[,;:\-]+$/, '')}…`;
}

const TERMINAL_PUNCTUATION = /[.!?…।॥。！？؟"”'’)\]]$/;
const CONTINUATION_START = /^[\p{Ll}0-9,;:—–\-(]/u;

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
