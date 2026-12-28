import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { SlideNote } from '@scroll/contracts';
import { uiState$, type ActiveReaderChapter } from '../../state/uiState';
import { scrollRepository } from '../../storage/repository';
import type { FeedSlideItem } from '../../storage/types';
import {
  buildAnchorFromDisplayItem,
  type DisplaySlideItem,
  type ReadingPositionAnchor,
} from '../pagination/paginationEngine';

export interface UseReaderProgressParams {
  items: readonly FeedSlideItem[];
  displayItems: readonly DisplaySlideItem[];
  activeIndex: number;
  activeIndexRef: MutableRefObject<number>;
  anchorRef: MutableRefObject<ReadingPositionAnchor | null>;
  setActiveIndex: (index: number) => void;
  activeTitle: string;
  likedIds: ReadonlySet<string>;
  bookmarkedIds: ReadonlySet<string>;
  notesBySlideId: ReadonlyMap<string, SlideNote>;
  onSlideSettled?: (item: FeedSlideItem, flatIndex: number) => void;
}

export function extractReaderChapters(
  displayItems: readonly DisplaySlideItem[],
): ActiveReaderChapter[] {
  const out: ActiveReaderChapter[] = [];
  const seen = new Set<string>();
  let prevLabel: string | undefined;

  for (let idx = 0; idx < displayItems.length; idx += 1) {
    const slide = displayItems[idx]!.item.slide;
    const isChapter = slide.variant === 'chapter';
    const label = slide.chapterLabel?.trim();
    const labelChanged = Boolean(label && label !== prevLabel && !/^Page \d+$/i.test(label));
    prevLabel = label;

    if (isChapter || labelChanged) {
      const displayLabel =
        slide.heading && isChapter
          ? slide.heading
          : (label ?? slide.heading ?? `Section ${out.length + 1}`);
      const key = `${displayLabel}:${slide.anchor.sourcePageIndex}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          label: displayLabel,
          slideIndex: idx,
          pageNumber: slide.anchor.sourcePageIndex + 1,
        });
      }
    }
  }

  if (out.length === 0) {
    for (let idx = 0; idx < displayItems.length; idx += 1) {
      const slide = displayItems[idx]!.item.slide;
      if (slide.heading) {
        out.push({
          label: slide.heading,
          slideIndex: idx,
          pageNumber: slide.anchor.sourcePageIndex + 1,
        });
      }
      if (out.length >= 60) break;
    }
  }

  return out;
}

/**
 * Tracks active slide position, source anchor, seen-slide stats, extracted chapters,
 * and publishes ephemeral active-reader context to Legend-State for the desktop sidebar.
 */
export function useReaderProgress({
  items,
  displayItems,
  activeIndex,
  activeIndexRef,
  anchorRef,
  setActiveIndex,
  activeTitle,
  likedIds,
  bookmarkedIds,
  notesBySlideId,
  onSlideSettled,
}: UseReaderProgressParams) {
  const seenSlideIdsRef = useRef<Set<string>>(new Set());

  const currentDisplay = displayItems[activeIndex] ?? null;
  const currentItem = currentDisplay?.item ?? null;

  const currentNotePreview = useMemo(() => {
    if (!currentDisplay) return null;
    const notedId = currentDisplay.sourceSlideIds.find((id) => notesBySlideId.has(id));
    return notedId ? (notesBySlideId.get(notedId)?.body ?? null) : null;
  }, [currentDisplay, notesBySlideId]);

  const chapters = useMemo(
    () => extractReaderChapters(displayItems),
    [displayItems],
  );

  const commitIndex = useCallback(
    (nextIndex: number) => {
      if (displayItems.length === 0) return;
      const clamped = Math.max(0, Math.min(displayItems.length - 1, nextIndex));
      if (clamped !== activeIndexRef.current) {
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
      }
      const display = displayItems[clamped];
      if (!display) return;
      anchorRef.current = buildAnchorFromDisplayItem(display);
      const primarySource = items[display.primarySourceIndex] ?? display.item;

      if (!seenSlideIdsRef.current.has(primarySource.slide.id)) {
        seenSlideIdsRef.current.add(primarySource.slide.id);
        void scrollRepository
          .recordSlideRead()
          .then(() => {
            uiState$.statsRevision.set((prev) => prev + 1);
          })
          .catch(() => undefined);
      }
      onSlideSettled?.(primarySource, display.primarySourceIndex);
    },
    [activeIndexRef, anchorRef, displayItems, items, onSlideSettled, setActiveIndex],
  );

  // Keep source anchor synchronized when active display item initializes or updates.
  useEffect(() => {
    if (!currentDisplay) return;
    anchorRef.current = buildAnchorFromDisplayItem(currentDisplay);
    const primarySource = items[currentDisplay.primarySourceIndex] ?? currentDisplay.item;
    if (!seenSlideIdsRef.current.has(primarySource.slide.id)) {
      seenSlideIdsRef.current.add(primarySource.slide.id);
      void scrollRepository
        .recordSlideRead()
        .then(() => {
          uiState$.statsRevision.set((prev) => prev + 1);
        })
        .catch(() => undefined);
    }
  }, [anchorRef, currentDisplay, items]);

  // Publish ephemeral active-reader context for DesktopSidebar (zero persistence).
  useEffect(() => {
    if (!currentItem || displayItems.length === 0) {
      uiState$.activeReader.set(null);
      return;
    }
    uiState$.activeReader.set({
      docTitle: currentItem.docTitle || activeTitle,
      slideIndex: activeIndex,
      slideCount: displayItems.length,
      pageNumber: currentItem.slide.anchor.sourcePageIndex + 1,
      pageCount: Math.max(
        currentItem.docPageCount,
        currentItem.slide.anchor.sourcePageIndex + 1,
      ),
      currentNote: currentNotePreview,
      currentLiked: Boolean(currentDisplay?.sourceSlideIds.some((id) => likedIds.has(id))),
      currentSaved: Boolean(
        currentDisplay?.sourceSlideIds.some((id) => bookmarkedIds.has(id)),
      ),
      chapters,
    });
  }, [
    activeIndex,
    activeTitle,
    bookmarkedIds,
    chapters,
    currentDisplay,
    currentItem,
    currentNotePreview,
    displayItems.length,
    likedIds,
  ]);

  useEffect(() => {
    return () => {
      uiState$.activeReader.set(null);
    };
  }, []);

  return {
    currentDisplay,
    currentItem,
    currentNotePreview,
    chapters,
    commitIndex,
  };
}
