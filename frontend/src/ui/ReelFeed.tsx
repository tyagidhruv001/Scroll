import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet } from 'react-native-unistyles';
import type { ReaderThemeMode, SlideNote } from '@scroll/contracts';
import { ReaderAppearancePopover } from '../reader/components/ReaderAppearancePopover';
import { ReaderHeader } from '../reader/components/ReaderHeader';
import { ReaderNavigation } from '../reader/components/ReaderNavigation';
import { ReaderProgress } from '../reader/components/ReaderProgress';
import { useReaderNavigation } from '../reader/hooks/useReaderNavigation';
import { useReaderPagination } from '../reader/hooks/useReaderPagination';
import { useReaderProgress } from '../reader/hooks/useReaderProgress';
import {
  buildAnchorFromDisplayItem,
  resolveDisplayIndexByAnchor,
  type DisplaySlideItem,
  type DocumentRevision,
  type ReadingPositionAnchor,
} from '../reader/pagination/paginationEngine';
import type { SearchResultItem } from '../search/searchSlides';
import { uiState$ } from '../state/uiState';
import { patchReaderPrefs } from '../storage/prefsHelper';
import { scrollRepository } from '../storage/repository';
import type { FeedSlideItem } from '../storage/types';
import { applyReaderThemeMode } from '../unistyles';
import { shareQuoteText } from '../utils/shareQuote';
import { OriginalPdfPageModal } from './OriginalPdfPageModal';
import { JumpSheet, NoteSheet, ToastBanner } from './ReaderSheets';
import { ReelCard } from './ReelCard';
import { SearchSheet } from './SearchSheet';
import { resolveEffectiveDark } from './themeUtils';
import { syncWebThemeSurface } from './webTheme';

interface ReelFeedProps {
  items: readonly FeedSlideItem[];
  documentRevision?: DocumentRevision;
  initialIndex?: number;
  activeTitle: string;
  activeSubtitle?: string;
  onBack?: () => void;
  onAddPdf?: () => void;
  onSlideSettled?: (item: FeedSlideItem, flatIndex: number) => void;
}

/**
 * Vertical Scroll viewport orchestrating modular reader components & hooks:
 * - `useReaderPagination`: viewport-measured LRU-cached repagination
 * - `useReaderProgress`: anchor tracking, stats, chapters, sidebar sync
 * - `useReaderNavigation`: smooth step/jump, keyboard shortcuts, sidebar actions
 * - `ReaderAppearancePopover`: monochrome glass typography & surface controls
 */
export function ReelFeed({
  items,
  documentRevision,
  initialIndex = 0,
  activeTitle,
  activeSubtitle = 'Active PDF',
  onBack,
  onAddPdf,
  onSlideSettled,
}: ReelFeedProps) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWideHeader = width >= 720;
  const isDesktop = width >= 960;

  const [activeIndex, setActiveIndex] = useState(0);
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [notesBySlideId, setNotesBySlideId] = useState<Map<string, SlideNote>>(
    new Map(),
  );
  const [noteOpen, setNoteOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpInitialTab, setJumpInitialTab] = useState<'chapters' | 'grid'>('chapters');
  const [pdfOpen, setPdfOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [allLibraryItems, setAllLibraryItems] = useState<FeedSlideItem[] | null>(null);

  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const themeMode = useSelector(uiState$.themeMode);
  const toastMessage = useSelector(uiState$.toastMessage);
  const savedRevision = useSelector(uiState$.savedRevision);
  const isDarkActive = resolveEffectiveDark(themeMode);

  const listRef = useRef<FlatList<DisplaySlideItem>>(null);
  const activeIndexRef = useRef(activeIndex);
  const anchorRef = useRef<ReadingPositionAnchor | null>(null);
  const didInitialWebScrollRef = useRef(false);
  const lastCacheKeyRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    uiState$.toastMessage.set(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      uiState$.toastMessage.set(null);
    }, 1400);
  }, []);

  const refreshAnnotations = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const [bms, hls, notes] = await Promise.all([
        scrollRepository.listBookmarks(),
        scrollRepository.listHighlights(),
        scrollRepository.listNotes(),
      ]);
      if (isCancelled?.()) return;
      setBookmarkedIds(new Set(bms.map((b) => b.slideId)));
      setLikedIds(new Set(hls.map((h) => h.slideId)));
      setNotesBySlideId(new Map(notes.map((n) => [n.slideId, n])));
    } catch {
      if (!isCancelled?.()) {
        showToast('Could not load saved marks');
      }
    }
  }, [showToast]);

  useEffect(() => {
    let cancelled = false;
    void refreshAnnotations(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [refreshAnnotations, savedRevision]);

  useEffect(() => {
    if (!searchOpen) return;
    let cancelled = false;
    void scrollRepository
      .listAllFeedSlides()
      .then((all) => {
        if (!cancelled) setAllLibraryItems(all);
      })
      .catch(() => {
        if (!cancelled) showToast('Search index unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [searchOpen, showToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const sourceById = useMemo(() => {
    const map = new Map<string, FeedSlideItem>();
    for (const entry of items) {
      map.set(entry.slide.id, entry);
    }
    return map;
  }, [items]);

  const {
    viewportWidth,
    viewportHeight,
    displayItems,
    mappedInitialIndex,
    cacheKey,
    handleViewportLayout,
  } = useReaderPagination({
    items,
    documentRevision,
    initialIndex,
    windowWidth: width,
    fontScale,
    density,
    showRightRail,
  });

  const { currentDisplay, currentItem, chapters, commitIndex } = useReaderProgress({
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
  });

  const resolveToggleTarget = useCallback(
    (display: DisplaySlideItem, activeSet: ReadonlySet<string>): FeedSlideItem => {
      const activeId = display.sourceSlideIds.find((id) => activeSet.has(id));
      if (activeId) {
        return sourceById.get(activeId) ?? items[display.primarySourceIndex] ?? display.item;
      }
      return items[display.primarySourceIndex] ?? display.item;
    },
    [items, sourceById],
  );

  const handleToggleLike = useCallback(
    async (display: DisplaySlideItem) => {
      const item = resolveToggleTarget(display, likedIds);
      try {
        const active = await scrollRepository.toggleHighlight(
          item.slide.anchor.documentId,
          item.slide,
          item.slideIndexInDoc,
        );
        setLikedIds((prev) => {
          const next = new Set(prev);
          if (active) next.add(item.slide.id);
          else next.delete(item.slide.id);
          return next;
        });
        uiState$.savedRevision.set((prev) => prev + 1);
        showToast(active ? 'Highlighted passage' : 'Removed highlight');
      } catch {
        showToast('Could not update highlight');
      }
    },
    [likedIds, resolveToggleTarget, showToast],
  );

  const handleToggleBookmark = useCallback(
    async (display: DisplaySlideItem, forceSave = false) => {
      const alreadySaved = display.sourceSlideIds.some((id) => bookmarkedIds.has(id));
      if (forceSave && alreadySaved) {
        showToast('Already saved');
        return;
      }
      const item = resolveToggleTarget(display, bookmarkedIds);
      try {
        const active = await scrollRepository.toggleBookmark(
          item.slide.anchor.documentId,
          item.slide,
          item.slideIndexInDoc,
        );
        setBookmarkedIds((prev) => {
          const next = new Set(prev);
          if (active) next.add(item.slide.id);
          else next.delete(item.slide.id);
          return next;
        });
        uiState$.savedRevision.set((prev) => prev + 1);
        showToast(active ? 'Saved bookmark' : 'Removed bookmark');
      } catch {
        showToast('Could not save bookmark');
      }
    },
    [bookmarkedIds, resolveToggleTarget, showToast],
  );

  const handleShare = useCallback(
    async (item: FeedSlideItem) => {
      const body = item.slide.body ?? item.slide.summary;
      const quote = [item.slide.heading, body]
        .filter(Boolean)
        .join('\n\n')
        .concat(`\n— ${item.docTitle}, p.${item.slide.anchor.sourcePageIndex + 1}`);
      const status = await shareQuoteText(quote, item.docTitle);
      showToast(status);
    },
    [showToast],
  );

  const handleToggleTheme = useCallback(async () => {
    const current = uiState$.themeMode.peek();
    const next: ReaderThemeMode = resolveEffectiveDark(current) ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    try {
      await patchReaderPrefs({ themeMode: next });
    } catch {
      showToast('Could not persist theme');
    }
  }, [showToast]);

  const {
    handleStep,
    handleJump,
    handleScrollEnd,
    handleScroll,
    programmaticUntilRef,
  } = useReaderNavigation({
    listRef,
    displayItemsLength: displayItems.length,
    sourceItemsLength: items.length,
    viewportHeight,
    activeIndexRef,
    currentDisplay,
    commitIndex,
    noteOpen,
    jumpOpen,
    pdfOpen,
    searchOpen,
    typeOpen,
    setNoteOpen,
    setJumpOpen,
    setJumpInitialTab,
    setPdfOpen,
    setSearchOpen,
    setTypeOpen,
    onToggleLike: (d) => void handleToggleLike(d),
    onToggleBookmark: (d) => void handleToggleBookmark(d),
  });

  const safeInitial =
    mappedInitialIndex > 0 && mappedInitialIndex < displayItems.length
      ? mappedInitialIndex
      : undefined;

  useEffect(() => {
    if (Platform.OS !== 'web' || didInitialWebScrollRef.current) return;
    if (viewportHeight <= 0 || viewportWidth <= 0 || displayItems.length === 0) return;
    didInitialWebScrollRef.current = true;
    lastCacheKeyRef.current = cacheKey;
    const startIdx = safeInitial ?? 0;
    anchorRef.current = buildAnchorFromDisplayItem(displayItems[startIdx]);
    if (safeInitial === undefined) return;
    setActiveIndex(safeInitial);
    activeIndexRef.current = safeInitial;
    requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: safeInitial * viewportHeight,
        animated: false,
      });
    });
  }, [cacheKey, displayItems, safeInitial, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (!cacheKey || displayItems.length === 0 || viewportHeight <= 0) return;
    if (lastCacheKeyRef.current === null) {
      lastCacheKeyRef.current = cacheKey;
      return;
    }
    if (lastCacheKeyRef.current === cacheKey) return;
    lastCacheKeyRef.current = cacheKey;

    const nextIdx = resolveDisplayIndexByAnchor(
      displayItems,
      anchorRef.current,
      activeIndexRef.current,
    );
    activeIndexRef.current = nextIdx;
    setActiveIndex(nextIdx);
    anchorRef.current = buildAnchorFromDisplayItem(displayItems[nextIdx]);
    programmaticUntilRef.current = Date.now() + 250;
    requestAnimationFrame(() => {
      if (Platform.OS === 'web') {
        listRef.current?.scrollToOffset({
          offset: nextIdx * viewportHeight,
          animated: false,
        });
      } else {
        listRef.current?.scrollToIndex({ index: nextIdx, animated: false });
      }
    });
  }, [cacheKey, displayItems, programmaticUntilRef, viewportHeight]);

  const currentNoteTarget = useMemo(() => {
    if (!currentDisplay) return null;
    const notedId = currentDisplay.sourceSlideIds.find((id) => notesBySlideId.has(id));
    if (notedId) {
      return sourceById.get(notedId) ?? items[currentDisplay.primarySourceIndex] ?? null;
    }
    return items[currentDisplay.primarySourceIndex] ?? currentDisplay.item;
  }, [currentDisplay, items, notesBySlideId, sourceById]);

  const nextDisplay =
    displayItems.length > 1
      ? displayItems[(activeIndex + 1) % displayItems.length] ?? null
      : null;
  const nextItem = nextDisplay?.item ?? null;

  const slidesOnly = useMemo(() => displayItems.map((i) => i.item.slide), [displayItems]);

  const counterText =
    width >= 480
      ? `Section ${displayItems.length > 0 ? activeIndex + 1 : 0} / ${displayItems.length}`
      : `${String(displayItems.length > 0 ? activeIndex + 1 : 0).padStart(2, '0')} / ${String(displayItems.length).padStart(2, '0')}`;

  const renderItem = useCallback(
    ({ item: display }: { item: DisplaySlideItem }) => {
      const notedId = display.sourceSlideIds.find((id) => notesBySlideId.has(id));
      const notePreview = notedId ? notesBySlideId.get(notedId)?.body : undefined;
      return (
        <ReelCard
          slide={display.item.slide}
          docPageCount={display.item.docPageCount}
          height={viewportHeight}
          viewportWidth={viewportWidth}
          fontScale={fontScale}
          density={density}
          showRightRail={showRightRail}
          doubleTapEnabled={doubleTapBookmark}
          isLiked={display.sourceSlideIds.some((id) => likedIds.has(id))}
          isBookmarked={display.sourceSlideIds.some((id) => bookmarkedIds.has(id))}
          hasNote={Boolean(notedId)}
          notePreview={notePreview}
          onDoubleTapBookmark={() => void handleToggleBookmark(display, true)}
          onToggleLike={() => void handleToggleLike(display)}
          onToggleBookmark={() => void handleToggleBookmark(display)}
          onOpenNote={() => setNoteOpen(true)}
          onOpenPdf={() => setPdfOpen(true)}
          onOpenType={() => setTypeOpen(true)}
          onOpenJump={() => {
            setJumpInitialTab('chapters');
            setJumpOpen(true);
          }}
          onShare={() => void handleShare(display.item)}
        />
      );
    },
    [
      bookmarkedIds,
      density,
      doubleTapBookmark,
      fontScale,
      handleShare,
      handleToggleBookmark,
      handleToggleLike,
      likedIds,
      notesBySlideId,
      showRightRail,
      viewportHeight,
      viewportWidth,
    ],
  );

  const listExtraData = useMemo(
    () => ({
      viewportHeight,
      viewportWidth,
      fontScale,
      density,
      showRightRail,
      themeMode,
      likedIds,
      bookmarkedIds,
      notesBySlideId,
    }),
    [
      bookmarkedIds,
      density,
      fontScale,
      likedIds,
      notesBySlideId,
      showRightRail,
      themeMode,
      viewportHeight,
      viewportWidth,
    ],
  );

  const notesTextBySlideId = useMemo(() => {
    const out = new Map<string, string>();
    notesBySlideId.forEach((note, slideId) => {
      out.set(slideId, note.body);
    });
    return out;
  }, [notesBySlideId]);

  const handleSelectSearchResult = useCallback(
    (result: SearchResultItem) => {
      const localIdx = displayItems.findIndex((i) => i.sourceSlideIds.includes(result.slideId));
      if (localIdx >= 0) {
        handleJump(localIdx);
        return;
      }
      router.push({
        pathname: '/reader/[id]',
        params: { id: result.documentId, slide: String(result.slideIndex) },
      });
    },
    [displayItems, handleJump, router],
  );

  const webInitialNum = Math.min(displayItems.length, 6);

  return (
    <View style={[styles.container, Platform.OS === 'web' && styles.webTransparent]}>
      <ReaderHeader
        isWideHeader={isWideHeader}
        isDesktop={isDesktop}
        activeSubtitle={activeSubtitle}
        activeTitle={currentItem?.docTitle ?? activeTitle}
        counterText={counterText}
        activeIndex={activeIndex}
        slideCount={displayItems.length}
        isDarkActive={isDarkActive}
        onBack={onBack}
        onOpenJump={() => {
          setJumpInitialTab(chapters.length > 0 ? 'chapters' : 'grid');
          setJumpOpen(true);
        }}
        onOpenSearch={() => setSearchOpen(true)}
        onToggleTheme={() => void handleToggleTheme()}
        onAddPdf={onAddPdf}
      />

      <ReaderProgress
        activeIndex={activeIndex}
        totalCount={displayItems.length}
        isWideHeader={isWideHeader}
      />

      <View style={styles.viewport} onLayout={handleViewportLayout}>
        {viewportHeight > 0 && viewportWidth > 0 && displayItems.length > 0 ? (
          <FlatList
            ref={listRef}
            style={{ height: viewportHeight }}
            data={displayItems}
            extraData={listExtraData}
            keyExtractor={(entry) => entry.item.slide.id}
            renderItem={renderItem}
            pagingEnabled
            snapToInterval={viewportHeight}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            showsVerticalScrollIndicator={false}
            getItemLayout={(_data, index) => ({
              length: viewportHeight,
              offset: viewportHeight * index,
              index,
            })}
            initialScrollIndex={Platform.OS === 'web' ? undefined : safeInitial}
            initialNumToRender={Platform.OS === 'web' ? webInitialNum : 2}
            maxToRenderPerBatch={Platform.OS === 'web' ? 12 : 2}
            windowSize={Platform.OS === 'web' ? 11 : 3}
            removeClippedSubviews={Platform.OS === 'android'}
            onScrollToIndexFailed={({ index }) => {
              requestAnimationFrame(() => {
                listRef.current?.scrollToOffset({
                  offset: index * viewportHeight,
                  animated: false,
                });
              });
            }}
            onMomentumScrollEnd={handleScrollEnd}
            onScroll={handleScroll}
            scrollEventThrottle={32}
          />
        ) : null}
      </View>

      {displayItems.length > 1 && isWideHeader ? (
        <ReaderNavigation
          activeIndex={activeIndex}
          totalCount={displayItems.length}
          nextPageNumber={nextItem ? nextItem.slide.anchor.sourcePageIndex + 1 : null}
          onStep={handleStep}
        />
      ) : null}

      <ToastBanner message={toastMessage} />

      <ReaderAppearancePopover
        visible={typeOpen}
        onClose={() => setTypeOpen(false)}
      />

      <NoteSheet
        visible={noteOpen}
        slideHeading={currentNoteTarget?.slide.heading ?? currentItem?.slide.heading ?? activeTitle}
        initialBody={
          currentNoteTarget ? (notesBySlideId.get(currentNoteTarget.slide.id)?.body ?? '') : ''
        }
        onSave={async (body) => {
          if (!currentNoteTarget) return;
          try {
            const saved = await scrollRepository.upsertNote(
              currentNoteTarget.slide.anchor.documentId,
              currentNoteTarget.slide,
              currentNoteTarget.slideIndexInDoc,
              body,
            );
            setNotesBySlideId((prev) => {
              const next = new Map(prev);
              next.set(currentNoteTarget.slide.id, saved);
              return next;
            });
            uiState$.savedRevision.set((prev) => prev + 1);
            showToast('Note saved');
          } catch {
            showToast('Could not save note');
          }
        }}
        onDelete={async () => {
          if (!currentNoteTarget) return;
          try {
            await scrollRepository.deleteNote(
              currentNoteTarget.slide.anchor.documentId,
              currentNoteTarget.slide.id,
            );
            setNotesBySlideId((prev) => {
              const next = new Map(prev);
              next.delete(currentNoteTarget.slide.id);
              return next;
            });
            uiState$.savedRevision.set((prev) => prev + 1);
            showToast('Note deleted');
          } catch {
            showToast('Could not delete note');
          }
        }}
        onClose={() => setNoteOpen(false)}
      />

      <JumpSheet
        visible={jumpOpen}
        slides={slidesOnly}
        chapters={chapters}
        activeIndex={activeIndex}
        initialTab={jumpInitialTab}
        onJump={handleJump}
        onClose={() => setJumpOpen(false)}
      />

      {currentItem ? (
        <OriginalPdfPageModal
          visible={pdfOpen}
          documentId={currentItem.slide.anchor.documentId}
          docTitle={currentItem.docTitle}
          initialPageIndex={currentItem.slide.anchor.sourcePageIndex}
          pageCount={currentItem.docPageCount}
          onOpenJump={() => setJumpOpen(true)}
          onClose={() => setPdfOpen(false)}
        />
      ) : null}

      <SearchSheet
        visible={searchOpen}
        items={allLibraryItems ?? items}
        notesBySlideId={notesTextBySlideId}
        scopeDocumentId={currentItem?.slide.anchor.documentId}
        scopeDocTitle={currentItem?.docTitle}
        onSelectResult={handleSelectSearchResult}
        onClose={() => setSearchOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  webTransparent: {
    backgroundColor: 'transparent',
  },
  container: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: theme.colors.canvas,
  },
  viewport: {
    flex: 1,
    minWidth: 0,
    minHeight: 280,
    overflow: 'hidden',
  },
}));