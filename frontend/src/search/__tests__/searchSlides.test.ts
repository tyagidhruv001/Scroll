import { describe, expect, it } from 'vitest';
import type { FeedSlideItem } from '../../storage/types';
import { searchSlides, splitHighlightSegments } from '../searchSlides';

function feedItem(
  docId: string,
  docTitle: string,
  slideIdx: number,
  pageIdx: number,
  heading: string,
  body: string,
  takeaway = '',
): FeedSlideItem {
  return {
    docTitle,
    docPageCount: 20,
    slideIndexInDoc: slideIdx,
    docSlideCount: 10,
    slide: {
      id: `${docId}:${slideIdx}`,
      kind: 'text',
      heading,
      body,
      summary: body,
      takeaway,
      anchor: {
        documentId: docId,
        sourcePageIndex: pageIdx,
        blockOffset: slideIdx,
      },
    },
  };
}

describe('searchSlides', () => {
  const items: FeedSlideItem[] = [
    feedItem(
      'doc_a',
      'Attention Paper',
      0,
      0,
      'Introduction',
      'Reading café essays on a phone stays effortless when chunked vertically.',
    ),
    feedItem(
      'doc_a',
      'Attention Paper',
      1,
      2,
      'Vertical Chunking',
      'Long passages split into crisp single-idea cards.',
      'Vertical chunking reduces fatigue.',
    ),
    feedItem(
      'doc_b',
      'Poems',
      3,
      5,
      'Autumn Light',
      `${'Soft wind moves quietly across the valley. '.repeat(4)}Vertical stillness settles over the quiet room.`,
    ),
  ];

  const notes = new Map<string, string>([
    ['doc_a:0', 'Compare vertical flow against paged reading.'],
  ]);

  it('ranks heading matches above body matches and enforces multi-term AND', () => {
    const results = searchSlides(items, 'vertical chunking', notes);
    expect(results).toHaveLength(1);
    expect(results[0]?.slideId).toBe('doc_a:1');
    expect(results[0]?.matchedIn).toBe('heading');
  });

  it('folds diacritics, matches attached notes, and scopes by documentId', () => {
    expect(searchSlides(items, 'cafe', notes)[0]?.slideId).toBe('doc_a:0');

    const noteHit = searchSlides(items, 'paged reading', notes);
    expect(noteHit).toHaveLength(1);
    expect(noteHit[0]?.matchedIn).toBe('note');

    const scoped = searchSlides(items, 'vertical', notes, { documentId: 'doc_b' });
    expect(scoped).toHaveLength(1);
    expect(scoped[0]?.docTitle).toBe('Poems');
    expect(scoped[0]?.snippet).toContain('Vertical stillness');
  });

  it('returns empty array on blank query and highlights matching segments cleanly', () => {
    expect(searchSlides(items, '   ')).toEqual([]);
    const segs = splitHighlightSegments('Café vertical reading', 'cafe reading');
    expect(segs.filter((s) => s.highlighted).map((s) => s.text)).toEqual([
      'Café',
      'reading',
    ]);
  });
});
