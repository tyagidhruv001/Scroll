import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ReaderThemeMode, SlideNote } from '@scroll/contracts';
import { repaginateSlidesForViewport } from '@scroll/reel-core';
import type { SearchResultItem } from '../search/searchSlides';
import { uiState$, type ActiveReaderChapter } from '../state/uiState';
import { scrollRepository } from '../storage/repository';
import type { FeedSlideItem } from '../storage/types';
import { applyReaderThemeMode } from '../unistyles';
import { shareQuoteText } from '../utils/shareQuote';
import { Icon } from './Icon';
import { OriginalPdfPageModal } from './OriginalPdfPageModal';
import { JumpSheet, NoteSheet, ToastBanner } from './ReaderSheets';
import { ReelCard, computeReaderCardMetrics } from './ReelCard';
import { SearchSheet } from './SearchSheet';
import { syncWebThemeSurface } from './webTheme';

interface ReelFeedProps {
  items: readonly FeedSlideItem[];
  initialIndex?: number;
  activeTitle: string;
  activeSubtitle?: string;
  onBack?: () => void;
  onAddPdf?: () => void;
  onSlideSettled?: (item: FeedSlideItem, flatIndex: number) => void;
}

interface DisplaySlideItem {
  item: FeedSlideItem;
  primarySourceIndex: number;
  sourceSlideIndices: number[];
  sourceSlideIds: string[];
}

const PROGRESS_SEGMENTS = 6;

/**
 * Vertical Scroll viewport — flex-column layout with zero overlapping chrome:
 * 1) Compact single-row Header (Title + 04 / 18 + Search + Theme + Add PDF)
 * 2) 6-Segment Progress Track
 * 3) Flex-1 Vertical FlatList viewport (measured via onLayout for exact snapping)
 * 4) Next-slide bar on tablet/desktop only
 */
export function ReelFeed({
  items,
  initialIndex = 0,
  activeTitle,
  activeSubtitle = 'Active PDF',
  onBack,
  onAddPdf,
  onSlideSettled,
}: ReelFeedProps) {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const isWideHeader = width >= 720;
  const isDesktop = width >= 960;

  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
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
  const [allLibraryItems, setAllLibraryItems] = useState<FeedSlideItem[] | null>(null);

  const pendingReaderAction = useSelector(uiState$.pendingReaderAction);

  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const themeMode = useSelector(uiState$.themeMode);
  const toastMessage = useSelector(uiState$.toastMessage);
  const savedRevision = useSelector(uiState$.savedRevision);

  const listRef = useRef<FlatList<DisplaySlideItem>>(null);
  const activeIndexRef = useRef(activeIndex);
  const didInitialWebScrollRef = useRef(false);
  const seenSlideIdsRef = useRef<Set<string>>(new Set());
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticUntilRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    uiState$.toastMessage.set(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      uiState$.toastMessage.set(null);
    }, 1400);
  }, []);

  const refreshAnnotations = useCallback(async () => {
    const [bms, hls, notes] = await Promise.all([
      scrollRepository.listBookmarks(),
      scrollRepository.listHighlights(),
      scrollRepository.listNotes(),
    ]);
    setBookmarkedIds(new Set(bms.map((b) => b.slideId)));
    setLikedIds(new Set(hls.map((h) => h.slideId)));
    setNotesBySlideId(new Map(notes.map((n) => [n.slideId, n])));
  }, []);

  useEffect(() => {
    void refreshAnnotations();
  }, [refreshAnnotations, savedRevision]);

  useEffect(() => {
    if (!searchOpen) return;
    let cancelled = false;
    void scrollRepository.listAllFeedSlides().then((all) => {
      if (!cancelled) setAllLibraryItems(all);
    });
    return () => {
      cancelled = true;
    };
  }, [searchOpen]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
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

  const viewportFit = useMemo(() => {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return null;
    }
    const metrics = computeReaderCardMetrics({
      windowWidth: width,
      viewportWidth,
      viewportHeight,
      fontScale,
      density,
      showRightRail,
    });
    return {
      charsPerLine: metrics.charsPerLine,
      maxLines: metrics.maxLines,
    };
  }, [density, fontScale, showRightRail, viewportHeight, viewportWidth, width]);

  const displayItems = useMemo<DisplaySlideItem[]>(() => {
    if (items.length === 0) {
      return [];
    }
    if (!viewportFit) {
      return items.map((entry, idx) => ({
        item: entry,
        primarySourceIndex: idx,
        sourceSlideIndices: [idx],
        sourceSlideIds: [entry.slide.id],
      }));
    }
    const packed = repaginateSlidesForViewport(
      items.map((entry) => entry.slide),
      viewportFit,
    );
    return packed.map((entry) => {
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
  }, [items, viewportFit]);

  const mappedInitialIndex = useMemo(() => {
    if (displayItems.length === 0 || initialIndex <= 0) {
      return 0;
    }
    const hit = displayItems.findIndex((d) => d.sourceSlideIndices.includes(initialIndex));
    if (hit >= 0) {
      return hit;
    }
    return Math.max(0, Math.min(displayItems.length - 1, initialIndex));
  }, [displayItems, initialIndex]);

  useEffect(() => {
    const clamped = Math.max(
      0,
      Math.min(Math.max(0, displayItems.length - 1), activeIndexRef.current),
    );
    if (clamped !== activeIndexRef.current) {
      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
    }
  }, [displayItems.length]);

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
      const primarySource = items[display.primarySourceIndex] ?? display.item;

      if (!seenSlideIdsRef.current.has(primarySource.slide.id)) {
        seenSlideIdsRef.current.add(primarySource.slide.id);
        void scrollRepository.recordSlideRead().then(() => {
          uiState$.statsRevision.set((prev) => prev + 1);
        });
      }
      onSlideSettled?.(primarySource, display.primarySourceIndex);
    },
    [displayItems, items, onSlideSettled],
  );

  useEffect(() => {
    const display = displayItems[activeIndex];
    if (!display) return;
    const primarySource = items[display.primarySourceIndex] ?? display.item;
    if (!seenSlideIdsRef.current.has(primarySource.slide.id)) {
      seenSlideIdsRef.current.add(primarySource.slide.id);
      void scrollRepository.recordSlideRead().then(() => {
        uiState$.statsRevision.set((prev) => prev + 1);
      });
    }
  }, [activeIndex, displayItems, items]);

  const currentDisplay = displayItems[activeIndex] ?? null;
  const currentItem = currentDisplay?.item ?? null;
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

  const handleStep = useCallback(
    (delta: number) => {
      if (displayItems.length === 0) return;
      const target = Math.max(0, Math.min(displayItems.length - 1, activeIndexRef.current + delta));
      programmaticUntilRef.current = Date.now() + 450;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (Platform.OS === 'web' && viewportHeight > 0) {
        listRef.current?.scrollToOffset({ offset: target * viewportHeight, animated: true });
      } else {
        listRef.current?.scrollToIndex({ index: target, animated: true });
      }
      commitIndex(target);
    },
    [commitIndex, displayItems.length, viewportHeight],
  );

  const handleJump = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(displayItems.length - 1, index));
      programmaticUntilRef.current = Date.now() + 300;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (Platform.OS === 'web' && viewportHeight > 0) {
        listRef.current?.scrollToOffset({ offset: clamped * viewportHeight, animated: false });
      } else {
        listRef.current?.scrollToIndex({ index: clamped, animated: false });
      }
      commitIndex(clamped);
    },
    [commitIndex, displayItems.length, viewportHeight],
  );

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
      showToast(active ? 'Marked insightful' : 'Removed like');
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
      showToast(active ? 'Saved slide' : 'Removed bookmark');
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
    const next: ReaderThemeMode = current === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, []);

  // Web keyboard shortcuts
  useEffect(() => {
    if (Platform.OS !== 'web' || items.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (event.key === 'Escape') {
          setNoteOpen(false);
          setSearchOpen(false);
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.key === 'Escape') {
        setNoteOpen(false);
        setJumpOpen(false);
        setPdfOpen(false);
        setSearchOpen(false);
        return;
      }
      if (noteOpen || jumpOpen || pdfOpen || searchOpen) return;
      const key = event.key.toLowerCase();
      if (event.key === '/') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === 'ArrowDown' || key === 'j' || event.key === ' ') {
        event.preventDefault();
        handleStep(1);
      } else if (event.key === 'ArrowUp' || key === 'k') {
        event.preventDefault();
        handleStep(-1);
      } else if (key === 'l' && currentDisplay) {
        void handleToggleLike(currentDisplay);
      } else if (key === 'b' && currentDisplay) {
        void handleToggleBookmark(currentDisplay);
      } else if (key === 'n' && currentDisplay) {
        event.preventDefault();
        setNoteOpen(true);
      } else if (key === 'o' && currentDisplay) {
        event.preventDefault();
        setPdfOpen(true);
      } else if (key === 'c') {
        setJumpInitialTab('chapters');
        setJumpOpen(true);
      } else if (key === 'p') {
        setJumpInitialTab('grid');
        setJumpOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentDisplay,
    handleStep,
    handleToggleBookmark,
    handleToggleLike,
    items.length,
    jumpOpen,
    noteOpen,
    pdfOpen,
    searchOpen,
  ]);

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

  const handleScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (viewportHeight <= 0) return;
      commitIndex(Math.round(event.nativeEvent.contentOffset.y / viewportHeight));
    },
    [commitIndex, viewportHeight],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (Platform.OS !== 'web' || viewportHeight <= 0) return;
      if (Date.now() < programmaticUntilRef.current) return;
      const y = event.nativeEvent.contentOffset.y;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        if (Date.now() < programmaticUntilRef.current) return;
        commitIndex(Math.round(y / viewportHeight));
      }, 140);
    },
    [commitIndex, viewportHeight],
  );

  const lastActionSeqRef = useRef(pendingReaderAction?.seq ?? 0);

  const slidesOnly = useMemo(() => displayItems.map((i) => i.item.slide), [displayItems]);

  const chapters = useMemo<ActiveReaderChapter[]>(() => {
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
        const displayLabel = slide.heading && isChapter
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
  }, [displayItems]);

  const currentNotePreview = useMemo(() => {
    if (!currentDisplay) return null;
    const notedId = currentDisplay.sourceSlideIds.find((id) => notesBySlideId.has(id));
    return notedId ? (notesBySlideId.get(notedId)?.body ?? null) : null;
  }, [currentDisplay, notesBySlideId]);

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
      pageCount: Math.max(currentItem.docPageCount, currentItem.slide.anchor.sourcePageIndex + 1),
      currentNote: currentNotePreview,
      currentLiked: Boolean(currentDisplay?.sourceSlideIds.some((id) => likedIds.has(id))),
      currentSaved: Boolean(currentDisplay?.sourceSlideIds.some((id) => bookmarkedIds.has(id))),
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

  // Execute sidebar jump / note / grid commands without storing callbacks in observables.
  useEffect(() => {
    if (!pendingReaderAction || pendingReaderAction.seq === lastActionSeqRef.current) {
      return;
    }
    lastActionSeqRef.current = pendingReaderAction.seq;
    if (pendingReaderAction.kind === 'jump' && typeof pendingReaderAction.index === 'number') {
      handleJump(pendingReaderAction.index);
    } else if (pendingReaderAction.kind === 'note') {
      setNoteOpen(true);
    } else if (pendingReaderAction.kind === 'chapters') {
      setJumpInitialTab('chapters');
      setJumpOpen(true);
    } else if (pendingReaderAction.kind === 'grid') {
      setJumpInitialTab('grid');
      setJumpOpen(true);
    }
  }, [handleJump, pendingReaderAction]);
  const filledSegments =
    displayItems.length > 0
      ? Math.max(1, Math.round(((activeIndex + 1) / displayItems.length) * PROGRESS_SEGMENTS))
      : 0;

  const counterText =
    width >= 480
      ? `Slide ${displayItems.length > 0 ? activeIndex + 1 : 0} / ${displayItems.length}`
      : `S. ${String(displayItems.length > 0 ? activeIndex + 1 : 0).padStart(2, '0')} / ${String(displayItems.length).padStart(2, '0')}`;
  const isDarkActive = themeMode === 'dark';

  const renderItem = useCallback(
    ({ item: display }: { item: DisplaySlideItem }) => {
      const notedId = display.sourceSlideIds.find((id) => notesBySlideId.has(id));
      const notePreview = notedId ? notesBySlideId.get(notedId)?.body : undefined;
      return (
        <ReelCard
          slide={display.item.slide}
          docPageCount={display.item.docPageCount}
          height={viewportHeight}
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
    ],
  );

  const safeInitial =
    mappedInitialIndex > 0 && mappedInitialIndex < displayItems.length
      ? mappedInitialIndex
      : undefined;

  // On Web, react-native-web's VirtualizedList can leave blank black frames when
  // combining `initialScrollIndex > 0` with small `windowSize`. Scroll deterministically
  // once `viewportHeight` and `displayItems` are ready instead.
  useEffect(() => {
    if (Platform.OS !== 'web' || didInitialWebScrollRef.current) return;
    if (viewportHeight <= 0 || viewportWidth <= 0 || displayItems.length === 0) return;
    didInitialWebScrollRef.current = true;
    if (safeInitial === undefined) return;
    setActiveIndex(safeInitial);
    activeIndexRef.current = safeInitial;
    requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: safeInitial * viewportHeight,
        animated: false,
      });
    });
  }, [displayItems.length, safeInitial, viewportHeight, viewportWidth]);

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

  const webInitialNum = Math.min(displayItems.length, Math.max(20, (safeInitial ?? 0) + 6));

  return (
    <View style={styles.container}>
      {/* Single-row header: maximizes vertical reading space across phone, tablet, and desktop. */}
      <View style={[styles.header, isWideHeader && { paddingHorizontal: 24 }]}>
        <View style={styles.headerTop}>
          <View style={styles.titleCluster}>
            {onBack ? (
              <Pressable
                onPress={onBack}
                style={({ hovered }) => [
                  styles.circleIconBtn,
                  hovered && styles.circleIconBtnHover,
                ]}
                hitSlop={6}
              >
                <Icon name="back" size={16} color={theme.colors.text} />
              </Pressable>
            ) : (
              <View style={styles.brandBadge}>
                <Icon name="book" size={15} color={theme.colors.onPrimary} />
              </View>
            )}
            <View style={styles.titleTextWrap}>
              {isWideHeader ? (
                <Text style={styles.subLabel} numberOfLines={1}>
                  {activeSubtitle}
                </Text>
              ) : null}
              <Text style={styles.activeTitle} numberOfLines={1}>
                {currentItem?.docTitle ?? activeTitle}
              </Text>
            </View>
          </View>

          <View style={styles.headerRightBtns}>
            <Pressable
              onPress={() => {
                setJumpInitialTab(chapters.length > 0 ? 'chapters' : 'grid');
                setJumpOpen(true);
              }}
              hitSlop={6}
              accessibilityLabel={`Slide ${activeIndex + 1} of ${displayItems.length}. Open chapters and slide jump`}
            >
              <Text style={styles.counter}>{counterText}</Text>
            </Pressable>
            <Pressable
              onPress={() => setSearchOpen(true)}
              style={({ hovered }) => [
                styles.circleIconBtn,
                hovered && styles.circleIconBtnHover,
              ]}
              accessibilityLabel="Search slides and notes"
            >
              <Icon name="search" size={15} color={theme.colors.text} />
            </Pressable>
            {!isDesktop ? (
              <Pressable
                onPress={() => void handleToggleTheme()}
                style={({ hovered }) => [
                  styles.circleIconBtn,
                  hovered && styles.circleIconBtnHover,
                ]}
                accessibilityLabel={`Current theme: ${isDarkActive ? 'Dark' : 'Light'}. Switch to ${isDarkActive ? 'Light' : 'Dark'}`}
              >
                <Icon
                  name={isDarkActive ? 'moon' : 'sun'}
                  size={15}
                  color={theme.colors.text}
                />
              </Pressable>
            ) : null}
            {onAddPdf ? (
              <Pressable
                onPress={onAddPdf}
                style={({ hovered }) => [
                  styles.circleIconBtn,
                  hovered && styles.circleIconBtnHover,
                ]}
                accessibilityLabel="Upload new PDF"
              >
                <Icon name="plus" size={15} color={theme.colors.text} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {/* 6-Segment Progress Track */}
      <View style={[styles.progressWrap, isWideHeader && { paddingHorizontal: 24 }]}>
        {Array.from({ length: PROGRESS_SEGMENTS }).map((_, idx) => (
          <View
            key={idx}
            style={[
              styles.progressSeg,
              idx < filledSegments && styles.progressSegActive,
            ]}
          />
        ))}
      </View>

      {/* Main Vertical Reel Viewport (flex-1, exact measured snap height) */}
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

      {/* Next Slide Bar (desktop/tablet only — single clear movement bar, no duplicate keycaps) */}
      {displayItems.length > 1 && isWideHeader ? (
        <View style={[styles.peekOuter, isWideHeader && { paddingHorizontal: 24 }]}>
          <View style={styles.peekBar}>
            <Pressable
              onPress={() => handleStep(-1)}
              style={({ hovered }) => [
                styles.peekTextBtn,
                hovered && activeIndex > 0 && styles.circleIconBtnHover,
                activeIndex === 0 && styles.peekBtnDisabled,
              ]}
              disabled={activeIndex === 0}
              accessibilityLabel="Previous slide"
            >
              <Icon name="up" size={13} color={theme.colors.text} />
              <Text style={styles.peekBtnLabel}>Prev</Text>
            </Pressable>

            <Text style={styles.peekText} numberOfLines={1}>
              {nextItem && activeIndex < displayItems.length - 1
                ? `Next: Slide ${activeIndex + 2} · Book p.${nextItem.slide.anchor.sourcePageIndex + 1}`
                : 'End of document'}
            </Text>

            <Pressable
              onPress={() => handleStep(1)}
              style={[
                styles.peekTextBtnPrimary,
                activeIndex >= displayItems.length - 1 && styles.peekBtnDisabled,
              ]}
              disabled={activeIndex >= displayItems.length - 1}
              accessibilityLabel="Next slide"
            >
              <Text style={styles.peekBtnLabelPrimary}>Next</Text>
              <Icon name="down" size={13} color={theme.colors.onPrimary} />
            </Pressable>
          </View>
        </View>
      ) : null}

      <ToastBanner message={toastMessage} />

      <NoteSheet
        visible={noteOpen}
        slideHeading={currentNoteTarget?.slide.heading ?? currentItem?.slide.heading ?? activeTitle}
        initialBody={
          currentNoteTarget ? (notesBySlideId.get(currentNoteTarget.slide.id)?.body ?? '') : ''
        }
        onSave={async (body) => {
          if (!currentNoteTarget) return;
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
        }}
        onDelete={async () => {
          if (!currentNoteTarget) return;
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
  container: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: theme.colors.canvas,
  },
  header: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
  },
  headerWide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 10,
    gap: 16,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerTopWide: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerControlsWide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  brandBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400',
    color: theme.colors.textSecondary,
  },
  activeTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: theme.colors.text,
  },
  headerRightBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  circleIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleIconBtnHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  counter: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
    paddingRight: 2,
  },
  progressWrap: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 0,
    gap: 3,
    backgroundColor: theme.colors.canvas,
  },
  progressSeg: {
    flex: 1,
    height: 2,
    borderRadius: 2,
    backgroundColor: theme.colors.surfaceContainer,
  },
  progressSegActive: {
    backgroundColor: theme.colors.primary,
  },
  viewport: {
    flex: 1,
    minWidth: 0,
    minHeight: 280,
    overflow: 'hidden',
  },
  peekOuter: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 12,
    backgroundColor: theme.colors.canvas,
  },
  peekBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
  },
  peekTextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
  },
  peekTextBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: theme.colors.primary,
  },
  peekBtnLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text,
  },
  peekBtnLabelPrimary: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.onPrimary,
  },
  peekBtnDisabled: {
    opacity: 0.35,
  },
  peekText: {
    flex: 1,
    textAlign: 'center',
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
}));
