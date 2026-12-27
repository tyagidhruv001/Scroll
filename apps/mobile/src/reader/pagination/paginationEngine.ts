import type { CardDensity } from '@scroll/contracts';
import { repaginateSlidesForViewport } from '@scroll/reel-core';
import type { FeedSlideItem } from '../../storage/types';
import {
  PaginationCache,
  buildPaginationCacheKey,
} from './paginationCache';
import {
  computeReaderCardMetrics,
  quantizeViewportBucket,
  type ViewportFit,
} from './viewportMetrics';

export interface DisplaySlideItem {
  item: FeedSlideItem;
  primarySourceIndex: number;
  sourceSlideIndices: number[];
  sourceSlideIds: string[];
}

export interface ReadingPositionAnchor {
  documentId: string;
  sourcePageIndex: number;
  blockOffset: number;
  sourceSlideIds: readonly string[];
}

export interface PaginateRequest {
  items: readonly FeedSlideItem[];
  windowWidth: number;
  viewportWidth: number;
  viewportHeight: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
  cache?: PaginationCache<DisplaySlideItem[]>;
}

const defaultCache = new PaginationCache<DisplaySlideItem[]>();

export function clearPaginationCache(): void {
  defaultCache.clear();
}

/**
 * Computes a lightweight fingerprint for a slide list so cache keys invalidate
 * whenever slides are added, removed, reordered, or edited.
 */
export function computeDocumentVersion(items: readonly FeedSlideItem[]): string {
  if (items.length === 0) {
    return '0:empty';
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  let charChecksum = 0;
  for (let i = 0; i < items.length; i += 1) {
    const s = items[i]!.slide;
    charChecksum =
      (charChecksum +
        (s.body?.length ?? 0) +
        (s.heading?.length ?? 0) +
        s.anchor.sourcePageIndex * 31 +
        s.anchor.blockOffset * 7) |
      0;
  }
  return `${items.length}:${first.slide.id}:${last.slide.id}:${charChecksum}`;
}

export function buildAnchorFromDisplayItem(
  display: DisplaySlideItem | null | undefined,
): ReadingPositionAnchor | null {
  if (!display) {
    return null;
  }
  return {
    documentId: display.item.slide.anchor.documentId,
    sourcePageIndex: display.item.slide.anchor.sourcePageIndex,
    blockOffset: display.item.slide.anchor.blockOffset,
    sourceSlideIds: display.sourceSlideIds,
  };
}

/**
 * Resolves the best display slide index for a saved source anchor across
 * repaginations (resize, font-scale change, density change).
 * Preference order:
 * 1. Exact overlap on `sourceSlideIds`
 * 2. Matching `(documentId, sourcePageIndex)` with nearest `blockOffset`
 * 3. Clamped `fallbackSourceIndex`
 */
export function resolveDisplayIndexByAnchor(
  displayItems: readonly DisplaySlideItem[],
  anchor: ReadingPositionAnchor | null,
  fallbackSourceIndex = 0,
): number {
  if (displayItems.length === 0) {
    return 0;
  }

  if (anchor) {
    if (anchor.sourceSlideIds.length > 0) {
      const targetIds = new Set(anchor.sourceSlideIds);
      const idHit = displayItems.findIndex((entry) =>
        entry.sourceSlideIds.some((id) => targetIds.has(id)),
      );
      if (idHit >= 0) {
        return idHit;
      }
    }

    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < displayItems.length; i += 1) {
      const a = displayItems[i]!.item.slide.anchor;
      if (
        a.documentId === anchor.documentId &&
        a.sourcePageIndex === anchor.sourcePageIndex
      ) {
        const dist = Math.abs(a.blockOffset - anchor.blockOffset);
        if (dist < bestDistance) {
          bestDistance = dist;
          bestIndex = i;
        }
      }
    }
    if (bestIndex >= 0) {
      return bestIndex;
    }
  }

  if (fallbackSourceIndex > 0) {
    const sourceHit = displayItems.findIndex((d) =>
      d.sourceSlideIndices.includes(fallbackSourceIndex),
    );
    if (sourceHit >= 0) {
      return sourceHit;
    }
    return Math.max(0, Math.min(displayItems.length - 1, fallbackSourceIndex));
  }

  return 0;
}

export function getPaginatedDisplayItems(req: PaginateRequest): {
  displayItems: DisplaySlideItem[];
  viewportFit: ViewportFit | null;
  cacheKey: string | null;
  cacheHit: boolean;
} {
  const {
    items,
    windowWidth,
    viewportWidth,
    viewportHeight,
    fontScale,
    density,
    showRightRail,
    cache = defaultCache,
  } = req;

  if (items.length === 0) {
    return {
      displayItems: [],
      viewportFit: null,
      cacheKey: null,
      cacheHit: false,
    };
  }

  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return {
      displayItems: items.map((entry, idx) => ({
        item: entry,
        primarySourceIndex: idx,
        sourceSlideIndices: [idx],
        sourceSlideIds: [entry.slide.id],
      })),
      viewportFit: null,
      cacheKey: null,
      cacheHit: false,
    };
  }

  const docId =
    items.length > 0
      ? items[0]!.slide.anchor.documentId +
        (items.some((e) => e.slide.anchor.documentId !== items[0]!.slide.anchor.documentId)
          ? ':multi'
          : '')
      : 'empty';
  const docVersion = computeDocumentVersion(items);
  const viewportBucket = quantizeViewportBucket(
    windowWidth,
    viewportWidth,
    viewportHeight,
  );
  const cacheKey = buildPaginationCacheKey({
    docId,
    docVersion,
    viewportBucket,
    fontScale,
    density,
    showRightRail,
  });

  const metrics = computeReaderCardMetrics({
    windowWidth,
    viewportWidth,
    viewportHeight,
    fontScale,
    density,
    showRightRail,
  });
  const viewportFit: ViewportFit = {
    charsPerLine: metrics.charsPerLine,
    maxLines: metrics.maxLines,
  };

  const cached = cache.get(cacheKey);
  if (cached) {
    return { displayItems: cached, viewportFit, cacheKey, cacheHit: true };
  }

  const packed = repaginateSlidesForViewport(
    items.map((entry) => entry.slide),
    viewportFit,
  );
  const displayItems: DisplaySlideItem[] = packed.map((entry) => {
    const base = items[entry.primarySourceIndex] ?? items[0]!;
    return {
      item: {
        ...base,
        slide: entry.slide,
      },
      primarySourceIndex: entry.primarySourceIndex,
      sourceSlideIndices: entry.sourceSlideIndices,
      sourceSlideIds: entry.sourceSlideIds,
    };
  });

  cache.set(cacheKey, displayItems);
  return { displayItems, viewportFit, cacheKey, cacheHit: false };
}
