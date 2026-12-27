import { useCallback, useMemo, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import type { CardDensity } from '@scroll/contracts';
import type { FeedSlideItem } from '../../storage/types';
import {
  getPaginatedDisplayItems,
  resolveDisplayIndexByAnchor,
  type DisplaySlideItem,
  type DocumentRevision,
} from '../pagination/paginationEngine';

export interface UseReaderPaginationParams {
  items: readonly FeedSlideItem[];
  documentRevision?: DocumentRevision;
  initialIndex: number;
  windowWidth: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
}

export interface UseReaderPaginationResult {
  viewportWidth: number;
  viewportHeight: number;
  displayItems: DisplaySlideItem[];
  mappedInitialIndex: number;
  cacheKey: string | null;
  handleViewportLayout: (event: LayoutChangeEvent) => void;
}

/**
 * Measures the live reader viewport and serves LRU-cached repaginated slides
 * keyed by `(docId, docVersion, viewportBucket, fontScale, density, showRightRail)`.
 */
export function useReaderPagination({
  items,
  documentRevision,
  initialIndex,
  windowWidth,
  fontScale,
  density,
  showRightRail,
}: UseReaderPaginationParams): UseReaderPaginationResult {
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    const nextH = Math.round(event.nativeEvent.layout.height);
    if (nextW > 0) {
      setViewportWidth((prev) => (Math.abs(prev - nextW) >= 2 ? nextW : prev));
    }
    if (nextH > 0) {
      setViewportHeight((prev) => (Math.abs(prev - nextH) >= 2 ? nextH : prev));
    }
  }, []);

  const { displayItems, cacheKey } = useMemo(
    () =>
      getPaginatedDisplayItems({
        items,
        documentRevision,
        windowWidth,
        viewportWidth,
        viewportHeight,
        fontScale,
        density,
        showRightRail,
      }),
    [density, documentRevision, fontScale, items, showRightRail, viewportHeight, viewportWidth, windowWidth],
  );

  const mappedInitialIndex = useMemo(() => {
    if (displayItems.length === 0 || initialIndex <= 0) {
      return 0;
    }
    const sourceEntry = items[initialIndex];
    return resolveDisplayIndexByAnchor(
      displayItems,
      sourceEntry
        ? {
            documentId: sourceEntry.slide.anchor.documentId,
            sourcePageIndex: sourceEntry.slide.anchor.sourcePageIndex,
            blockOffset: sourceEntry.slide.anchor.blockOffset,
            sourceSlideIds: [sourceEntry.slide.id],
          }
        : null,
      initialIndex,
    );
  }, [displayItems, initialIndex, items]);

  return {
    viewportWidth,
    viewportHeight,
    displayItems,
    mappedInitialIndex,
    cacheKey,
    handleViewportLayout,
  };
}
