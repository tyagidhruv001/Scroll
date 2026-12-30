import { describe, expect, it } from 'vitest';
import {
  countWrappedLines,
  repaginateSlidesForViewport,
  type PaginatableSlide,
} from '../index';

function makeSlide(
  docId: string,
  index: number,
  pageIndex: number,
  body: string,
  opts?: Partial<PaginatableSlide>,
): PaginatableSlide {
  return {
    id: `${docId}:${index}`,
    kind: 'text',
    variant: 'standard',
    chapterLabel: `Page ${pageIndex + 1}`,
    body,
    anchor: {
      documentId: docId,
      sourcePageIndex: pageIndex,
      blockOffset: index,
    },
    ...opts,
  };
}

describe('repaginateSlidesForViewport', () => {
  it('stitches mid-sentence breaks and eliminates tiny trailing orphan slides without losing words', () => {
    const first =
      'The corridor opened onto a wide sunlit courtyard bordered by stone arches and old cedar trees where readers gathered each morning to exchange notes and compare sketches of the old city map that sat beside the doorway as the light moved across the';
    const orphan = 'far wall of the courtyard.';
    const nextPara =
      'Over several decades the library expanded into three adjoining wings, each designed with calm daylight and simple wooden tables suited for long stretches of uninterrupted study.';

    const slides = [
      makeSlide('doc_1', 0, 2, first),
      makeSlide('doc_1', 1, 2, orphan),
      makeSlide('doc_1', 2, 3, nextPara),
    ];

    const repacked = repaginateSlidesForViewport(slides, {
      charsPerLine: 64,
      maxLines: 18,
    });

    // All three sparse/split source slides fit cleanly onto ONE desktop card.
    expect(repacked).toHaveLength(1);
    expect(repacked[0]?.slide.body).toContain(
      'as the light moved across the far wall of the courtyard.',
    );
    expect(repacked[0]?.slide.body).toContain(nextPara);
    expect(repacked[0]?.primarySourceIndex).toBe(0);
    expect(repacked[0]?.sourceSlideIndices).toEqual([0, 1, 2]);
    expect(repacked[0]?.sourceSlideIds).toEqual(['doc_1:0', 'doc_1:1', 'doc_1:2']);
    expect(repacked[0]?.slide.anchor.sourcePageIndex).toBe(2);
  });

  it('fills smaller viewports tightly without losing text and packs sparse front matter', () => {
    const front = [
      makeSlide('doc_b', 0, 0, '', { heading: 'Book Title', variant: 'chapter', label: '01' }),
      makeSlide('doc_b', 1, 1, 'For family and friends.'),
      makeSlide('doc_b', 2, 2, 'Chapter 1 · 1\nChapter 2 · 18\nChapter 3 · 34', {
        heading: 'Contents',
      }),
    ];

    const packedFront = repaginateSlidesForViewport(front, {
      charsPerLine: 44,
      maxLines: 16,
    });
    expect(packedFront).toHaveLength(1);
    expect(packedFront[0]?.slide.heading).toBe('Book Title');
    expect(packedFront[0]?.slide.body).toContain('For family and friends.');
    expect(packedFront[0]?.slide.body).toContain('## Contents');
    expect(packedFront[0]?.slide.body).toContain('Chapter 1 · 1\nChapter 2 · 18\nChapter 3 · 34');

    const longBody = Array.from(
      { length: 10 },
      (_, idx) => `Sentence number ${idx + 1} explains how vertical pagination adapts dynamically to screen geometry.`,
    ).join(' ');
    const split = repaginateSlidesForViewport([makeSlide('doc_long', 0, 0, longBody)], {
      charsPerLine: 36,
      maxLines: 10,
    });
    expect(split.length).toBeGreaterThanOrEqual(2);
    const joined = split.map((s) => s.slide.body).join(' ');
    for (let idx = 1; idx <= 10; idx += 1) {
      expect(joined).toContain(`Sentence number ${idx} explains`);
    }
    expect(split[0]?.sourceSlideIndices).toEqual([0]);
    expect(split[1]?.sourceSlideIndices).toEqual([0]);
  });

  it('keeps image slides intact and never merges across documents', () => {
    const items = [
      makeSlide('doc_x', 0, 0, 'Short opening paragraph.'),
      makeSlide('doc_x', 1, 1, 'Diagram caption.', { imageUri: 'file:///cache/fig1.jpg', kind: 'mixed' }),
      makeSlide('doc_y', 0, 0, 'Second document opener.'),
    ];

    const repacked = repaginateSlidesForViewport(items, {
      charsPerLine: 60,
      maxLines: 20,
    });
    expect(repacked).toHaveLength(3);
    expect(repacked[1]?.slide.imageUri).toBe('file:///cache/fig1.jpg');
    expect(repacked[2]?.slide.anchor.documentId).toBe('doc_y');
  });

  it('counts wrapped lines accurately including long words', () => {
    expect(countWrappedLines('short words fit on one line', 40)).toBe(1);
    expect(countWrappedLines('one two three four five six', 10)).toBe(3);
    expect(countWrappedLines('a'.repeat(25), 10)).toBe(3);
  });

  it('re-emits exact fresh blocks[] per repaginated slide and preserves list/table metadata across splits', () => {
    const slideWithBlocks: PaginatableSlide = {
      id: 'doc_blk:0',
      kind: 'text',
      variant: 'standard',
      chapterLabel: 'Page 1',
      body: 'fallback string should not override blocks',
      blocks: [
        { type: 'list', ordered: true, items: ['Alpha item', 'Beta item'], blockIndex: 0 },
        {
          type: 'table',
          rows: ['R1 | 10', 'R2 | 20', 'R3 | 30', 'R4 | 40', 'R5 | 50', 'R6 | 60'],
          tableRows: [
            { cells: ['R1', '10'] },
            { cells: ['R2', '20'] },
            { cells: ['R3', '30'] },
            { cells: ['R4', '40'] },
            { cells: ['R5', '50'] },
            { cells: ['R6', '60'] },
          ],
          tableConfidence: 'low',
          uncertain: true,
          blockIndex: 1,
        },
      ],
      anchor: { documentId: 'doc_blk', sourcePageIndex: 0, blockOffset: 0 },
    };

    const split = repaginateSlidesForViewport([slideWithBlocks], {
      charsPerLine: 26,
      maxLines: 6,
    });
    expect(split.length).toBeGreaterThanOrEqual(2);

    const allEmittedBlocks = split.flatMap((s) => s.slide.blocks ?? []);
    const listBlock = allEmittedBlocks.find((b) => b.type === 'list');
    expect(listBlock).toMatchObject({
      type: 'list',
      ordered: true,
      items: ['Alpha item', 'Beta item'],
    });

    const tableBlocks = allEmittedBlocks.filter((b) => b.type === 'table');
    expect(tableBlocks.length).toBeGreaterThanOrEqual(1);
    const totalRows = tableBlocks.reduce((acc, b) => acc + b.rows.length, 0);
    const totalStructuredRows = tableBlocks.reduce(
      (acc, b) => acc + (b.tableRows?.length ?? 0),
      0,
    );
    expect(totalRows).toBe(6);
    expect(totalStructuredRows).toBe(6);
    for (const tb of tableBlocks) {
      expect(tb.tableConfidence).toBe('low');
      expect(tb.uncertain).toBe(true);
    }
    // No stale blocks duplicated onto second slide.
    expect(split[1]?.slide.blocks?.some((b) => b.type === 'list')).toBe(false);
  });
});
