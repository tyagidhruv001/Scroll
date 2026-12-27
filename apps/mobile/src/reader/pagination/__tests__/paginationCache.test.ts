import { describe, expect, it } from 'vitest';
import type { FeedSlideItem } from '../../../storage/types';
import {
  PaginationCache,
  buildPaginationCacheKey,
} from '../paginationCache';
import {
  clearPaginationCache,
  computeDocumentVersion,
  getPaginatedDisplayItems,
  resolveDisplayIndexByAnchor,
} from '../paginationEngine';
import { quantizeViewportBucket } from '../viewportMetrics';

function makeFeedItem(
  docId: string,
  index: number,
  pageIndex: number,
  blockOffset: number,
  body: string,
): FeedSlideItem {
  return {
    slide: {
      id: `${docId}_s_${index}`,
      kind: 'text',
      heading: index === 0 ? 'Opening Chapter' : undefined,
      body,
      anchor: {
        documentId: docId,
        sourcePageIndex: pageIndex,
        blockOffset,
      },
    },
    docTitle: 'Sample Book',
    docPageCount: 10,
    slideIndexInDoc: index,
    docSlideCount: 4,
  };
}

describe('paginationCache & viewportMetrics', () => {
  it('quantizes viewport buckets stably within rounding step and flips on breakpoints', () => {
    expect(quantizeViewportBucket(1200, 800, 700)).toBe(
      quantizeViewportBucket(1200, 804, 705),
    );
    expect(quantizeViewportBucket(1200, 800, 700)).not.toBe(
      quantizeViewportBucket(390, 390, 700),
    );
    expect(quantizeViewportBucket(1200, 800, 420)).toContain('wc:');
  });

  it('builds distinct cache keys for every pagination input axis', () => {
    const base = {
      docId: 'doc_1',
      docVersion: 'v1',
      viewportBucket: 'wr:800x696',
      fontScale: 1,
      density: 'balanced' as const,
      showRightRail: true,
    };
    const keyBase = buildPaginationCacheKey(base);
    expect(buildPaginationCacheKey({ ...base, docId: 'doc_2' })).not.toBe(keyBase);
    expect(buildPaginationCacheKey({ ...base, docVersion: 'v2' })).not.toBe(keyBase);
    expect(buildPaginationCacheKey({ ...base, viewportBucket: 'mr:384x696' })).not.toBe(keyBase);
    expect(buildPaginationCacheKey({ ...base, fontScale: 1.2 })).not.toBe(keyBase);
    expect(buildPaginationCacheKey({ ...base, density: 'compact' })).not.toBe(keyBase);
    expect(buildPaginationCacheKey({ ...base, showRightRail: false })).not.toBe(keyBase);
  });

  it('evicts least-recently-used entries and promotes on get()', () => {
    const cache = new PaginationCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // 'a' becomes MRU; 'b' becomes LRU
    cache.set('c', 3); // evicts 'b'
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.size).toBe(2);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('paginationEngine caching & anchor preservation', () => {
  it('returns cached displayItems reference on repeat calls and invalidates on version/scale change', () => {
    clearPaginationCache();
    const items = [
      makeFeedItem('doc_a', 0, 0, 0, 'First paragraph of text for testing viewport pagination.'),
      makeFeedItem('doc_a', 1, 0, 1, 'Second paragraph of text that stays with the first or splits.'),
    ];

    const first = getPaginatedDisplayItems({
      items,
      windowWidth: 1024,
      viewportWidth: 720,
      viewportHeight: 680,
      fontScale: 1,
      density: 'balanced',
      showRightRail: true,
    });
    expect(first.cacheHit).toBe(false);

    const second = getPaginatedDisplayItems({
      items,
      windowWidth: 1024,
      viewportWidth: 724,
      viewportHeight: 680,
      fontScale: 1,
      density: 'balanced',
      showRightRail: true,
    });
    expect(second.cacheHit).toBe(true);
    expect(second.displayItems).toBe(first.displayItems);

    const scaled = getPaginatedDisplayItems({
      items,
      windowWidth: 1024,
      viewportWidth: 720,
      viewportHeight: 680,
      fontScale: 1.25,
      density: 'balanced',
      showRightRail: true,
    });
    expect(scaled.cacheHit).toBe(false);
    expect(scaled.cacheKey).not.toBe(first.cacheKey);

    const edited = [
      items[0]!,
      makeFeedItem('doc_a', 1, 0, 1, 'Completely rewritten paragraph with different length.'),
    ];
    expect(computeDocumentVersion(edited)).not.toBe(computeDocumentVersion(items));
    const invalidated = getPaginatedDisplayItems({
      items: edited,
      windowWidth: 1024,
      viewportWidth: 720,
      viewportHeight: 680,
      fontScale: 1,
      density: 'balanced',
      showRightRail: true,
    });
    expect(invalidated.cacheHit).toBe(false);
  });

  it('resolves reading position via slide IDs first, then nearest (documentId, sourcePageIndex, blockOffset)', () => {
    const displayItems = [
      {
        item: makeFeedItem('doc_a', 0, 0, 0, 'A'),
        primarySourceIndex: 0,
        sourceSlideIndices: [0],
        sourceSlideIds: ['doc_a_s_0'],
      },
      {
        item: makeFeedItem('doc_a', 1, 2, 0, 'B'),
        primarySourceIndex: 1,
        sourceSlideIndices: [1, 2],
        sourceSlideIds: ['doc_a_s_1', 'doc_a_s_2'],
      },
      {
        item: makeFeedItem('doc_a', 3, 2, 5, 'C'),
        primarySourceIndex: 3,
        sourceSlideIndices: [3],
        sourceSlideIds: ['doc_a_s_3'],
      },
    ];

    expect(
      resolveDisplayIndexByAnchor(displayItems, {
        documentId: 'doc_a',
        sourcePageIndex: 9,
        blockOffset: 0,
        sourceSlideIds: ['doc_a_s_2'],
      }),
    ).toBe(1);

    expect(
      resolveDisplayIndexByAnchor(displayItems, {
        documentId: 'doc_a',
        sourcePageIndex: 2,
        blockOffset: 4,
        sourceSlideIds: ['nonexistent_split_id'],
      }),
    ).toBe(2);

    expect(resolveDisplayIndexByAnchor(displayItems, null, 99)).toBe(2);
  });

  it('evicts by memory weight budget, tracks hit/miss/eviction stats, and rejects single oversized entry', () => {
    const cache = new PaginationCache<string>(10, {
      maxTotalBytes: 100,
      weightFn: (v) => v.length,
    });
    cache.set('a', 'x'.repeat(60));
    cache.set('b', 'y'.repeat(60)); // evicts 'a' due to byte budget even though maxEntries=10
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('y'.repeat(60));

    cache.set('too-big', 'z'.repeat(150));
    expect(cache.get('too-big')).toBeUndefined();

    const stats = cache.getStats();
    expect(stats.entries).toBe(1);
    expect(stats.totalBytes).toBe(60);
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(2);
    expect(stats.evictions).toBe(2);
  });

  it('invalidates computeDocumentVersion on equal-length text edits and DocumentRevision bumps', () => {
    const a = [makeFeedItem('doc_eq', 0, 0, 0, 'abcdef')];
    const b = [makeFeedItem('doc_eq', 0, 0, 0, 'abcdeg')]; // exact same length!
    expect(computeDocumentVersion(a)).not.toBe(computeDocumentVersion(b));
    expect(computeDocumentVersion(a, { contentRevision: 1 })).not.toBe(
      computeDocumentVersion(a, { contentRevision: 2 }),
    );
    expect(computeDocumentVersion(a, { extractionVersion: 1 })).not.toBe(
      computeDocumentVersion(a, { extractionVersion: 2 }),
    );
  });

  it('invalidates computeDocumentVersion when structured block contents change with identical slide text and block count', () => {
    const base = [
      {
        ...makeFeedItem('doc_tbl', 0, 0, 0, 'Summary'),
        slide: {
          ...makeFeedItem('doc_tbl', 0, 0, 0, 'Summary').slide,
          blocks: [
            {
              type: 'table' as const,
              id: 'b1',
              sourcePage: 0,
              blockIndex: 0,
              sourceBlockIndex: 0,
              rows: ['Latency | 42 ms'],
              tableRows: [{ cells: ['Latency', '42 ms'] }],
            },
          ],
        },
      },
    ];
    const changed = [
      {
        ...base[0]!,
        slide: {
          ...base[0]!.slide,
          blocks: [
            {
              type: 'table' as const,
              id: 'b1',
              sourcePage: 0,
              blockIndex: 0,
              sourceBlockIndex: 0,
              rows: ['Latency | 18 ms'],
              tableRows: [{ cells: ['Latency', '18 ms'] }],
            },
          ],
        },
      },
    ];
    expect(computeDocumentVersion(base)).not.toBe(computeDocumentVersion(changed));
  });
});
