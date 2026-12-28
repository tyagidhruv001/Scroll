import { describe, expect, it } from 'vitest';
import { splitOversizedBlock } from '../blocks';
import { reflowPagesToSlides } from '../chunker';
import { analyzePageRegions, scoreRepeatedHeadersFooters, sortBlocksByReadingOrder } from '../layout';
import { repaginateSlidesForViewport } from '../paginate';
import type { RawPageInput, TableBlock } from '../types';

describe('Stage 3 Phase 6: source traceability & layout quality', () => {
  it('preserves source metadata, bounds, tableRows, and confidence in splitOversizedBlock', () => {
    const table: TableBlock = {
      type: 'table',
      id: 'doc_t:e1:p3:b2',
      sourcePage: 3,
      sourceBlockIndex: 2,
      bounds: { x: 40, y: 120, width: 500, height: 200 },
      rows: [
        'Metric Alpha | Value 12345',
        'Metric Beta | Value 67890',
        'Metric Gamma | Value 11111',
      ],
      tableRows: [
        { cells: ['Metric Alpha', 'Value 12345'] },
        { cells: ['Metric Beta', 'Value 67890'] },
        { cells: ['Metric Gamma', 'Value 11111'] },
      ],
      tableConfidence: 'low',
      uncertain: true,
      blockIndex: 2,
    };

    const parts = splitOversizedBlock(table, 35);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const part of parts) {
      expect(part.type).toBe('table');
      if (part.type === 'table') {
        expect(part.id).toBe('doc_t:e1:p3:b2');
        expect(part.sourcePage).toBe(3);
        expect(part.sourceBlockIndex).toBe(2);
        expect(part.bounds).toEqual({ x: 40, y: 120, width: 500, height: 200 });
        expect(part.tableConfidence).toBe('low');
        expect(part.uncertain).toBe(true);
        expect(part.tableRows?.length).toBe(part.rows.length);
      }
    }
  });

  it('scopes block IDs by documentId, emits image blocks, and preserves per-block sourcePage across merged repagination', () => {
    const pages: RawPageInput[] = [
      {
        pageIndex: 0,
        width: 600,
        height: 800,
        blocks: [
          { text: 'First page paragraph.', x: 40, y: 100, width: 500, height: 20, fontSize: 12 },
        ],
      },
      {
        pageIndex: 1,
        width: 600,
        height: 800,
        blocks: [
          { text: 'Second page paragraph.', x: 40, y: 100, width: 500, height: 20, fontSize: 12 },
        ],
        imageUris: ['file:///cache/fig-p2.png'],
      },
    ];

    const slides = reflowPagesToSlides(pages, { documentId: 'doc_trace' });
    const firstBlock = slides[0]?.blocks?.[0];
    expect(firstBlock?.id).toMatch(/^doc_trace:e1:p0:b/);
    expect(firstBlock?.bounds).toEqual({ x: 40, y: 100, width: 500, height: 20 });

    const imgSlide = slides.find((s) => s.imageUri === 'file:///cache/fig-p2.png');
    expect(imgSlide?.blocks?.find((b) => b.type === 'image')).toMatchObject({
      type: 'image',
      uri: 'file:///cache/fig-p2.png',
      sourcePage: 1,
    });

    // Repaginate two separate non-image slides together and verify second block keeps sourcePage=4.
    const merged = repaginateSlidesForViewport(
      [
        {
          id: 'doc_m:0',
          kind: 'text',
          body: 'Page one note.',
          blocks: [{ id: 'doc_m:e1:p1:b0', type: 'paragraph', text: 'Page one note.', sourcePage: 1, sourceBlockIndex: 0, blockIndex: 0 }],
          anchor: { documentId: 'doc_m', sourcePageIndex: 1, blockOffset: 0 },
        },
        {
          id: 'doc_m:1',
          kind: 'text',
          body: 'Page four note.',
          blocks: [{ id: 'doc_m:e1:p4:b3', type: 'paragraph', text: 'Page four note.', sourcePage: 4, sourceBlockIndex: 3, blockIndex: 0 }],
          anchor: { documentId: 'doc_m', sourcePageIndex: 4, blockOffset: 3 },
        },
      ],
      { charsPerLine: 45, maxLines: 20 },
    );

    expect(merged).toHaveLength(1);
    const outBlocks = merged[0]?.slide.blocks ?? [];
    expect(outBlocks[0]?.sourcePage).toBe(1);
    expect(outBlocks[0]?.id).toBe('doc_m:e1:p1:b0');
    expect(outBlocks[1]?.sourcePage).toBe(4);
    expect(outBlocks[1]?.id).toBe('doc_m:e1:p4:b3');
  });

  it('assigns semantic region metadata, keeps text-only 3-row tables row-ordered, and scores footer bottom edge', () => {
    const regions = analyzePageRegions(
      [
        { text: 'Main col', x: 40, y: 100, width: 320, height: 100, fontSize: 12 },
        { text: 'Note', x: 420, y: 100, width: 120, height: 100, fontSize: 11 },
      ],
      600,
    );
    expect(regions[0]?.readingOrder).toBe(0);
    expect(regions[1]?.readingOrder).toBe(1);
    expect(regions[1]?.type).toBe('sidebar');
    expect(regions[0]?.confidence).toBeGreaterThan(0);

    const textTableBlocks = [
      { text: 'Term', x: 40, y: 100, width: 90, height: 14, fontSize: 11 },
      { text: 'Meaning', x: 240, y: 100, width: 120, height: 14, fontSize: 11 },
      { text: 'Node', x: 40, y: 124, width: 90, height: 14, fontSize: 11 },
      { text: 'Vertex', x: 240, y: 124, width: 120, height: 14, fontSize: 11 },
      { text: 'Edge', x: 40, y: 148, width: 90, height: 14, fontSize: 11 },
      { text: 'Link', x: 240, y: 148, width: 120, height: 14, fontSize: 11 },
    ];
    const sorted = sortBlocksByReadingOrder(textTableBlocks, 600);
    expect(sorted.map((b) => b.text)).toEqual(['Term', 'Meaning', 'Node', 'Vertex', 'Edge', 'Link']);

    // Tall footer whose top starts at 0.88 (88%) but bottom hits 0.97 (97%).
    const bp = scoreRepeatedHeadersFooters(
      [0, 1, 2].map((pageIndex) => ({
        pageIndex,
        width: 600,
        height: 800,
        blocks: [{ text: 'Quarterly Technical Report', x: 40, y: 704, width: 200, height: 72, fontSize: 9 }],
      })),
    );
    expect(bp.size).toBe(1);
  });
});
