import type { CardDensity } from '@scroll/contracts';
import { repaginateSlidesForViewport } from '@scroll/reel-core';
import type { FeedSlideItem } from '../../storage/types';
import {
  DEFAULT_PAGINATION_CACHE_MAX_BYTES,
  DEFAULT_PAGINATION_CACHE_SIZE,
  PaginationCache,
  buildPaginationCacheKey,
  type PaginationCacheStats,
} from './paginationCache';
import {
  computeReaderCardMetrics,
  quantizeViewportBucket,
  type ViewportFit,
} from './viewportMetrics';

export interface DocumentRevision {
  contentRevision?: number;
  extractionVersion?: number;
  layoutVersion?: number;
}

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
  documentRevision?: DocumentRevision;
  windowWidth: number;
  viewportWidth: number;
  viewportHeight: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
  cache?: PaginationCache<DisplaySlideItem[]>;
}

function estimateDisplayItemsBytes(entries: readonly DisplaySlideItem[]): number {
  let bytes = 64;
  for (let i = 0; i < entries.length; i += 1) {
    const s = entries[i]!.item.slide;
    bytes +=
      160 +
      ((s.body?.length ?? 0) + (s.heading?.length ?? 0) + (s.chapterLabel?.length ?? 0)) * 2 +
      (s.blocks?.length ?? 0) * 96 +
      entries[i]!.sourceSlideIds.length * 40;
  }
  return bytes;
}

const defaultCache = new PaginationCache<DisplaySlideItem[]>(DEFAULT_PAGINATION_CACHE_SIZE, {
  maxTotalBytes: DEFAULT_PAGINATION_CACHE_MAX_BYTES,
  weightFn: estimateDisplayItemsBytes,
});

export function clearPaginationCache(): void {
  defaultCache.clear();
}

export function getPaginationCacheStats(): PaginationCacheStats {
  return defaultCache.getStats();
}

function fnv1aUpdate(hash: number, str: string): number {
  let h = hash >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Computes a collision-resistant revision + content fingerprint (FNV-1a across every slide's
 * ID, text, block count, anchors, and schema versions, plus explicit DocumentRevision metadata).
 */
export function computeDocumentVersion(
  items: readonly FeedSlideItem[],
  revision?: DocumentRevision,
): string {
  const revTag = `r${revision?.contentRevision ?? 0}_e${revision?.extractionVersion ?? 0}_l${revision?.layoutVersion ?? 0}`;
  if (items.length === 0) {
    return `0:${revTag}:empty`;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < items.length; i += 1) {
    const s = items[i]!.slide;
    hash = fnv1aUpdate(hash, s.id);
    hash = fnv1aUpdate(hash, '|');
    hash = fnv1aUpdate(hash, s.heading ?? '');
    hash = fnv1aUpdate(hash, '|');
    hash = fnv1aUpdate(hash, s.body ?? s.summary ?? '');
    hash = fnv1aUpdate(hash, '|');
    hash = fnv1aUpdate(
      hash,
      `${s.anchor.sourcePageIndex}:${s.anchor.blockOffset}:${s.blocks?.length ?? 0}:${s.extractionVersion ?? 0}:${s.layoutVersion ?? 0}`,
    );
    hash = fnv1aUpdate(hash, ';');
  }
  return `${items.length}:${revTag}:${(hash >>> 0).toString(16)}`;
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
    documentRevision,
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
    items[0]!.slide.anchor.documentId +
    (items.some((e) => e.slide.anchor.documentId !== items[0]!.slide.anchor.documentId)
      ? ':multi'
      : '');
  const docVersion = computeDocumentVersion(items, documentRevision);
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
