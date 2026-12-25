import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ReaderThemeMode, SlideNote } from '@scroll/contracts';
import { uiState$ } from '../state/uiState';
import { scrollRepository } from '../storage/repository';
import type { FeedSlideItem } from '../storage/types';
import { applyReaderThemeMode } from '../unistyles';
import { shareQuoteText } from '../utils/shareQuote';
import { Icon } from './Icon';
import { JumpSheet, NoteSheet, ToastBanner } from './ReaderSheets';
import { ReelCard } from './ReelCard';

interface ReelFeedProps {
  items: readonly FeedSlideItem[];
  initialIndex?: number;
  activeTitle: string;
  activeSubtitle?: string;
  onBack?: () => void;
  onAddPdf?: () => void;
  onSlideSettled?: (item: FeedSlideItem, flatIndex: number) => void;
}

const PROGRESS_SEGMENTS = 6;

/**
 * ScrollLeaf-faithful vertical Reel viewport:
 * Flex-column layout (zero overlapping headers/footers):
 * 1) Top Header (Active PDF + Add PDF + Theme toggle + Key Points/Full Text + 04 / 18)
 * 2) 6-Segment Progress Track
 * 3) Flex-1 Vertical FlatList viewport (measured via onLayout for exact snapping!)
 * 4) Next Reel Swipe Peek bar (↑  Next: Slide 05 · ...  ↓)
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
  const { theme } = useUnistyles();

  const [viewportHeight, setViewportHeight] = useState(0);
  const [activeIndex, setActiveIndex] = useState(
    Math.max(0, Math.min(Math.max(0, items.length - 1), initialIndex)),
  );
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [notesBySlideId, setNotesBySlideId] = useState<Map<string, SlideNote>>(
    new Map(),
  );
  const [noteOpen, setNoteOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);

  const contentMode = useSelector(uiState$.contentMode);
  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const themeMode = useSelector(uiState$.themeMode);
  const toastMessage = useSelector(uiState$.toastMessage);
  const savedRevision = useSelector(uiState$.savedRevision);

  const listRef = useRef<FlatList<FeedSlideItem>>(null);
  const activeIndexRef = useRef(activeIndex);
  const seenSlideIdsRef = useRef<Set<string>>(new Set());
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const clamped = Math.max(0, Math.min(Math.max(0, items.length - 1), activeIndexRef.current));
    if (clamped !== activeIndexRef.current) {
      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
    }
  }, [items.length]);

  const commitIndex = useCallback(
    (nextIndex: number) => {
      if (items.length === 0) return;
      const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
      if (clamped !== activeIndexRef.current) {
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
      }
      const current = items[clamped];
      if (!current) return;

      if (!seenSlideIdsRef.current.has(current.slide.id)) {
        seenSlideIdsRef.current.add(current.slide.id);
        void scrollRepository.recordSlideRead().then(() => {
          uiState$.statsRevision.set((prev) => prev + 1);
        });
      }
      onSlideSettled?.(current, clamped);
    },
    [items, onSlideSettled],
  );

  useEffect(() => {
    const current = items[activeIndex];
    if (current && !seenSlideIdsRef.current.has(current.slide.id)) {
      seenSlideIdsRef.current.add(current.slide.id);
      void scrollRepository.recordSlideRead().then(() => {
        uiState$.statsRevision.set((prev) => prev + 1);
      });
    }
  }, [activeIndex, items]);

  const currentItem = items[activeIndex] ?? null;
  const nextItem =
    items.length > 1
      ? items[(activeIndex + 1) % items.length] ?? null
      : null;

  const handleStep = useCallback(
    (delta: number) => {
      if (items.length === 0) return;
      const target = Math.max(0, Math.min(items.length - 1, activeIndexRef.current + delta));
      listRef.current?.scrollToIndex({ index: target, animated: true });
      commitIndex(target);
    },
    [commitIndex, items.length],
  );

  const handleJump = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(items.length - 1, index));
      listRef.current?.scrollToIndex({ index: clamped, animated: false });
      commitIndex(clamped);
    },
    [commitIndex, items.length],
  );

  const handleToggleLike = useCallback(
    async (item: FeedSlideItem) => {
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
    [showToast],
  );

  const handleToggleBookmark = useCallback(
    async (item: FeedSlideItem, forceSave = false) => {
      if (forceSave && bookmarkedIds.has(item.slide.id)) {
        showToast('Already saved');
        return;
      }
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
    [bookmarkedIds, showToast],
  );

  const handleShare = useCallback(
    async (item: FeedSlideItem) => {
      const body =
        contentMode === 'summary'
          ? (item.slide.summary ?? item.slide.body)
          : (item.slide.body ?? item.slide.summary);
      const quote = [item.slide.heading, body]
        .filter(Boolean)
        .join('\n\n')
        .concat(`\n— ${item.docTitle}, p.${item.slide.anchor.sourcePageIndex + 1}`);
      const status = await shareQuoteText(quote, item.docTitle);
      showToast(status);
    },
    [contentMode, showToast],
  );

  const handleToggleTheme = useCallback(async () => {
    const next: ReaderThemeMode = themeMode === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, [themeMode]);

  // Web keyboard shortcuts
  useEffect(() => {
    if (Platform.OS !== 'web' || items.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (event.key === 'Escape') setNoteOpen(false);
        return;
      }
      if (event.key === 'Escape') {
        setNoteOpen(false);
        setJumpOpen(false);
        return;
      }
      if (noteOpen || jumpOpen) return;
      const key = event.key.toLowerCase();
      if (event.key === 'ArrowDown' || key === 'j' || event.key === ' ') {
        event.preventDefault();
        handleStep(1);
      } else if (event.key === 'ArrowUp' || key === 'k') {
        event.preventDefault();
        handleStep(-1);
      } else if (key === 'l' && currentItem) {
        void handleToggleLike(currentItem);
      } else if (key === 'b' && currentItem) {
        void handleToggleBookmark(currentItem);
      } else if (key === 'n' && currentItem) {
        event.preventDefault();
        setNoteOpen(true);
      } else if (key === 'p') {
        setJumpOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentItem,
    handleStep,
    handleToggleBookmark,
    handleToggleLike,
    items.length,
    jumpOpen,
    noteOpen,
  ]);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextH = Math.round(event.nativeEvent.layout.height);
    if (nextH > 0) {
      setViewportHeight(nextH);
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
      const y = event.nativeEvent.contentOffset.y;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        commitIndex(Math.round(y / viewportHeight));
      }, 140);
    },
    [commitIndex, viewportHeight],
  );

  const slidesOnly = useMemo(() => items.map((i) => i.slide), [items]);
  const filledSegments =
    items.length > 0
      ? Math.max(1, Math.round(((activeIndex + 1) / items.length) * PROGRESS_SEGMENTS))
      : 0;

  const counterText = `${String(items.length > 0 ? activeIndex + 1 : 0).padStart(2, '0')} / ${String(items.length).padStart(2, '0')}`;
  const isDarkActive = themeMode === 'dark';

  const renderItem = useCallback(
    ({ item }: { item: FeedSlideItem }) => (
      <ReelCard
        slide={item.slide}
        docPageCount={item.docPageCount}
        contentMode={contentMode}
        height={viewportHeight}
        fontScale={fontScale}
        density={density}
        showRightRail={showRightRail}
        doubleTapEnabled={doubleTapBookmark}
        isLiked={likedIds.has(item.slide.id)}
        isBookmarked={bookmarkedIds.has(item.slide.id)}
        hasNote={notesBySlideId.has(item.slide.id)}
        onDoubleTapBookmark={() => void handleToggleBookmark(item, true)}
        onToggleLike={() => void handleToggleLike(item)}
        onToggleBookmark={() => void handleToggleBookmark(item)}
        onOpenNote={() => setNoteOpen(true)}
        onOpenJump={() => setJumpOpen(true)}
        onShare={() => void handleShare(item)}
      />
    ),
    [
      bookmarkedIds,
      contentMode,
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
    initialIndex > 0 && initialIndex < items.length ? initialIndex : undefined;

  return (
    <View style={styles.container}>
      {/* Top App Header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.titleCluster}>
            {onBack ? (
              <Pressable onPress={onBack} style={styles.circleIconBtn} hitSlop={6}>
                <Icon name="back" size={16} color={theme.colors.text} />
              </Pressable>
            ) : (
              <View style={styles.brandBadge}>
                <Icon name="book" size={16} color={theme.colors.onPrimary} />
              </View>
            )}
            <View style={styles.titleTextWrap}>
              <Text style={styles.subLabel}>{activeSubtitle}</Text>
              <Text style={styles.activeTitle} numberOfLines={1}>
                {currentItem?.docTitle ?? activeTitle}
              </Text>
            </View>
          </View>

          <View style={styles.headerRightBtns}>
            <Pressable
              onPress={() => void handleToggleTheme()}
              style={styles.circleIconBtn}
              accessibilityLabel="Toggle light or dark theme"
            >
              <Icon
                name={isDarkActive ? 'sun' : 'moon'}
                size={16}
                color={theme.colors.text}
              />
            </Pressable>
            {onAddPdf ? (
              <Pressable
                onPress={onAddPdf}
                style={styles.circleIconBtn}
                accessibilityLabel="Upload new PDF"
              >
                <Icon name="plus" size={18} color={theme.colors.text} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Key Points / Full Text filter chips + Slide Counter */}
        <View style={styles.headerBottom}>
          <View style={styles.chipRow}>
            <Pressable
              onPress={() => uiState$.contentMode.set('summary')}
              style={[
                styles.chip,
                contentMode === 'summary' && styles.chipSelected,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  contentMode === 'summary' && styles.chipTextSelected,
                ]}
              >
                Key Points
              </Text>
            </Pressable>
            <Pressable
              onPress={() => uiState$.contentMode.set('full')}
              style={[
                styles.chip,
                contentMode === 'full' && styles.chipSelected,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  contentMode === 'full' && styles.chipTextSelected,
                ]}
              >
                Full Text
              </Text>
            </Pressable>
          </View>

          <Pressable onPress={() => setJumpOpen(true)} hitSlop={6}>
            <Text style={styles.counter}>{counterText}</Text>
          </Pressable>
        </View>
      </View>

      {/* 6-Segment Progress Track */}
      <View style={styles.progressWrap}>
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
        {viewportHeight > 0 && items.length > 0 ? (
          <FlatList
            ref={listRef}
            data={items as FeedSlideItem[]}
            keyExtractor={(item) => item.slide.id}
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
            initialScrollIndex={safeInitial}
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={3}
            removeClippedSubviews={Platform.OS === 'android'}
            onMomentumScrollEnd={handleScrollEnd}
            onScroll={handleScroll}
            scrollEventThrottle={32}
          />
        ) : null}
      </View>

      {/* Next Reel Swipe Peek Bar */}
      {items.length > 1 ? (
        <View style={styles.peekOuter}>
          <View style={styles.peekBar}>
            <Pressable
              onPress={() => handleStep(-1)}
              style={[
                styles.peekBtn,
                activeIndex === 0 && styles.peekBtnDisabled,
              ]}
              disabled={activeIndex === 0}
              accessibilityLabel="Previous slide"
            >
              <Icon name="up" size={14} color={theme.colors.text} />
            </Pressable>

            <Text style={styles.peekText} numberOfLines={1}>
              {nextItem && activeIndex < items.length - 1
                ? `Next: Slide ${String(activeIndex + 2).padStart(2, '0')} · ${nextItem.slide.heading ?? nextItem.docTitle}`
                : 'End of deck · tap ↑ to review'}
            </Text>

            <Pressable
              onPress={() => handleStep(1)}
              style={[
                styles.peekBtnPrimary,
                activeIndex >= items.length - 1 && styles.peekBtnDisabled,
              ]}
              disabled={activeIndex >= items.length - 1}
              accessibilityLabel="Next slide"
            >
              <Icon name="down" size={14} color={theme.colors.onPrimary} />
            </Pressable>
          </View>
        </View>
      ) : null}

      <ToastBanner message={toastMessage} />

      <NoteSheet
        visible={noteOpen}
        slideHeading={currentItem?.slide.heading ?? activeTitle}
        initialBody={
          currentItem ? (notesBySlideId.get(currentItem.slide.id)?.body ?? '') : ''
        }
        onSave={async (body) => {
          if (!currentItem) return;
          const saved = await scrollRepository.upsertNote(
            currentItem.slide.anchor.documentId,
            currentItem.slide,
            currentItem.slideIndexInDoc,
            body,
          );
          setNotesBySlideId((prev) => {
            const next = new Map(prev);
            next.set(currentItem.slide.id, saved);
            return next;
          });
          uiState$.savedRevision.set((prev) => prev + 1);
          showToast('Note saved');
        }}
        onDelete={async () => {
          if (!currentItem) return;
          await scrollRepository.deleteNote(
            currentItem.slide.anchor.documentId,
            currentItem.slide.id,
          );
          setNotesBySlideId((prev) => {
            const next = new Map(prev);
            next.delete(currentItem.slide.id);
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
        activeIndex={activeIndex}
        onJump={handleJump}
        onClose={() => setJumpOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  header: {
    paddingHorizontal: theme.spacing.page,
    paddingTop: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
    gap: 10,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  brandBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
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
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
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
    gap: 8,
  },
  circleIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
  },
  chipSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  chipText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: theme.colors.text,
  },
  chipTextSelected: {
    color: theme.colors.onPrimary,
  },
  counter: {
    fontFamily: theme.fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.3,
    fontWeight: '500',
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  progressWrap: {
    flexDirection: 'row',
    paddingHorizontal: theme.spacing.page,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 4,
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
    minHeight: 280,
  },
  peekOuter: {
    paddingHorizontal: theme.spacing.page,
    paddingTop: 4,
    paddingBottom: 10,
    backgroundColor: theme.colors.canvas,
  },
  peekBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radius.DEFAULT,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
  },
  peekBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peekBtnPrimary: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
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
