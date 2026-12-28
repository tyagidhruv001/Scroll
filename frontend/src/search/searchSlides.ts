import type { FeedSlideItem } from '../storage/types';

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export interface SearchResultItem {
  id: string;
  documentId: string;
  docTitle: string;
  slideId: string;
  slideIndex: number;
  sourcePageIndex: number;
  heading: string;
  snippet: string;
  matchedIn: 'heading' | 'note' | 'takeaway' | 'body';
  score: number;
}

export interface SearchSlidesOptions {
  documentId?: string;
  limit?: number;
}

function foldForSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenizeQuery(query: string): string[] {
  const folded = foldForSearch(query).trim();
  if (!folded) {
    return [];
  }
  const seen = new Set<string>();
  for (const part of folded.split(/\s+/)) {
    if (part.length > 0) {
      seen.add(part);
    }
  }
  return Array.from(seen);
}

function extractSnippet(source: string, firstTerm: string, radius = 56): string {
  const clean = source.replace(/^(?:#{2,3}|>)\s+/gm, '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }
  if (clean.length <= radius * 2 + 12) {
    return clean;
  }
  const folded = foldForSearch(clean);
  const idx = folded.indexOf(firstTerm);
  if (idx < 0) {
    return `${clean.slice(0, radius * 2).trimEnd()}…`;
  }

  let start = Math.max(0, idx - radius);
  let end = Math.min(clean.length, idx + firstTerm.length + radius);
  if (start > 0) {
    const space = clean.indexOf(' ', start);
    if (space >= 0 && space < idx) {
      start = space + 1;
    }
  }
  if (end < clean.length) {
    const space = clean.lastIndexOf(' ', end);
    if (space > idx + firstTerm.length) {
      end = space;
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

/**
 * Splits display text into highlighted/plain spans matching any query term.
 */
export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = tokenizeQuery(query).sort((a, b) => b.length - a.length);
  if (!text || terms.length === 0) {
    return [{ text, highlighted: false }];
  }

  // Build index map back from folded string to original chars (safe for standard BMP/Latin accents).
  const chars = Array.from(text);
  let folded = '';
  const origIndices: number[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const piece = foldForSearch(chars[i]!);
    for (let j = 0; j < piece.length; j += 1) {
      folded += piece[j];
      origIndices.push(i);
    }
  }

  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    let from = 0;
    while (from < folded.length) {
      const hit = folded.indexOf(term, from);
      if (hit < 0) break;
      const startOrig = origIndices[hit] ?? 0;
      const endOrig = (origIndices[hit + term.length - 1] ?? chars.length - 1) + 1;
      ranges.push([startOrig, endOrig]);
      from = hit + term.length;
    }
  }

  if (ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], r[1]);
    } else {
      merged.push([r[0], r[1]]);
    }
  }

  const out: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      out.push({ text: chars.slice(cursor, start).join(''), highlighted: false });
    }
    out.push({ text: chars.slice(start, end).join(''), highlighted: true });
    cursor = end;
  }
  if (cursor < chars.length) {
    out.push({ text: chars.slice(cursor).join(''), highlighted: false });
  }
  return out;
}

/**
 * Ranks slides and attached notes using multi-term AND matching with diacritic folding.
 */
export function searchSlides(
  items: readonly FeedSlideItem[],
  query: string,
  notesBySlideId?: ReadonlyMap<string, string>,
  options?: SearchSlidesOptions,
): SearchResultItem[] {
  const terms = tokenizeQuery(query);
  if (terms.length === 0) {
    return [];
  }
  const fullPhrase = foldForSearch(query).trim();
  const limit = Math.max(1, options?.limit ?? 40);
  const scopeDoc = options?.documentId;

  const hits: SearchResultItem[] = [];

  for (const item of items) {
    if (scopeDoc && item.slide.anchor.documentId !== scopeDoc) {
      continue;
    }

    const heading = item.slide.heading ?? '';
    const takeaway = item.slide.takeaway ?? '';
    const body = item.slide.body ?? item.slide.summary ?? '';
    const summary = item.slide.summary ?? '';
    const chapter = item.slide.chapterLabel ?? '';
    const note = notesBySlideId?.get(item.slide.id) ?? '';

    const fHeading = foldForSearch(heading);
    const fTakeaway = foldForSearch(takeaway);
    const fBody = foldForSearch(`${body} ${summary}`);
    const fChapter = foldForSearch(chapter);
    const fNote = foldForSearch(note);
    const fTitle = foldForSearch(item.docTitle);
    const fAll = `${fHeading} ${fTakeaway} ${fBody} ${fChapter} ${fNote} ${fTitle}`;

    if (!terms.every((t) => fAll.includes(t))) {
      continue;
    }

    let score = 0;
    let headingHits = 0;
    let noteHits = 0;
    let takeawayHits = 0;

    if (fHeading === fullPhrase) score += 20;
    if (fAll.includes(fullPhrase)) score += 10;

    for (const term of terms) {
      if (fHeading.includes(term)) {
        score += 8;
        headingHits += 1;
      }
      if (fNote.includes(term)) {
        score += 6;
        noteHits += 1;
      }
      if (fTakeaway.includes(term) || fChapter.includes(term)) {
        score += 4;
        takeawayHits += 1;
      }
      if (fBody.includes(term) || fTitle.includes(term)) {
        score += 2;
      }
    }

    const firstTerm = terms[0]!;
    let matchedIn: SearchResultItem['matchedIn'] = 'body';
    let snippetSource = body || takeaway || heading;

    if (headingHits > 0 && noteHits === 0) {
      matchedIn = 'heading';
      snippetSource = body || takeaway || summary;
    } else if (noteHits > 0) {
      matchedIn = 'note';
      snippetSource = note;
    } else if (takeawayHits > 0 && !fBody.includes(firstTerm)) {
      matchedIn = 'takeaway';
      snippetSource = takeaway || chapter || body;
    }

    hits.push({
      id: `${item.slide.anchor.documentId}:${item.slide.id}`,
      documentId: item.slide.anchor.documentId,
      docTitle: item.docTitle,
      slideId: item.slide.id,
      slideIndex: item.slideIndexInDoc,
      sourcePageIndex: item.slide.anchor.sourcePageIndex,
      heading: heading || item.docTitle,
      snippet: extractSnippet(snippetSource, firstTerm),
      matchedIn,
      score,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.slideIndex - b.slideIndex);
  return hits.slice(0, limit);
}
