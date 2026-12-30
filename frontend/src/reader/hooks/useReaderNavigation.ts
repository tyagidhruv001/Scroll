import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import {
  Platform,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { uiState$ } from '../../state/uiState';
import type { DisplaySlideItem } from '../pagination/paginationEngine';

export interface UseReaderNavigationParams {
  listRef: RefObject<FlatList<DisplaySlideItem> | null>;
  displayItemsLength: number;
  sourceItemsLength: number;
  viewportHeight: number;
  activeIndexRef: MutableRefObject<number>;
  currentDisplay: DisplaySlideItem | null;
  commitIndex: (nextIndex: number) => void;
  noteOpen: boolean;
  jumpOpen: boolean;
  pdfOpen: boolean;
  searchOpen: boolean;
  typeOpen?: boolean;
  setNoteOpen: (open: boolean) => void;
  setJumpOpen: (open: boolean) => void;
  setJumpInitialTab: (tab: 'chapters' | 'grid') => void;
  setPdfOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  setTypeOpen?: (open: boolean) => void;
  onToggleLike: (display: DisplaySlideItem) => void;
  onToggleBookmark: (display: DisplaySlideItem) => void;
}

/**
 * Coordinates programmatic step/jump scrolling, web scroll settlement debouncing,
 * keyboard shortcuts, and desktop sidebar command actions.
 */
export function useReaderNavigation({
  listRef,
  displayItemsLength,
  sourceItemsLength,
  viewportHeight,
  activeIndexRef,
  currentDisplay,
  commitIndex,
  noteOpen,
  jumpOpen,
  pdfOpen,
  searchOpen,
  typeOpen = false,
  setNoteOpen,
  setJumpOpen,
  setJumpInitialTab,
  setPdfOpen,
  setSearchOpen,
  setTypeOpen,
  onToggleLike,
  onToggleBookmark,
}: UseReaderNavigationParams) {
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticUntilRef = useRef(0);
  const pendingReaderAction = useSelector(uiState$.pendingReaderAction);
  const lastActionSeqRef = useRef(pendingReaderAction?.seq ?? 0);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const handleStep = useCallback(
    (delta: number) => {
      if (displayItemsLength === 0) return;
      const target = Math.max(
        0,
        Math.min(displayItemsLength - 1, activeIndexRef.current + delta),
      );
      programmaticUntilRef.current = Date.now() + 450;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (Platform.OS === 'web' && viewportHeight > 0) {
        listRef.current?.scrollToOffset({
          offset: target * viewportHeight,
          animated: true,
        });
      } else {
        listRef.current?.scrollToIndex({ index: target, animated: true });
      }
      commitIndex(target);
    },
    [activeIndexRef, commitIndex, displayItemsLength, listRef, viewportHeight],
  );

  const handleJump = useCallback(
    (index: number) => {
      if (displayItemsLength === 0) return;
      const clamped = Math.max(0, Math.min(displayItemsLength - 1, index));
      programmaticUntilRef.current = Date.now() + 300;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (Platform.OS === 'web' && viewportHeight > 0) {
        listRef.current?.scrollToOffset({
          offset: clamped * viewportHeight,
          animated: false,
        });
      } else {
        listRef.current?.scrollToIndex({ index: clamped, animated: false });
      }
      commitIndex(clamped);
    },
    [commitIndex, displayItemsLength, listRef, viewportHeight],
  );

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

  // Web keyboard shortcuts
  useEffect(() => {
    if (Platform.OS !== 'web' || sourceItemsLength === 0) return;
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
        setTypeOpen?.(false);
        return;
      }
      if (noteOpen || jumpOpen || pdfOpen || searchOpen || typeOpen) return;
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
        onToggleLike(currentDisplay);
      } else if (key === 'b' && currentDisplay) {
        onToggleBookmark(currentDisplay);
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
    jumpOpen,
    noteOpen,
    onToggleBookmark,
    onToggleLike,
    pdfOpen,
    searchOpen,
    setJumpInitialTab,
    setJumpOpen,
    setNoteOpen,
    setPdfOpen,
    setSearchOpen,
    setTypeOpen,
    sourceItemsLength,
    typeOpen,
  ]);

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
  }, [handleJump, pendingReaderAction, setJumpInitialTab, setJumpOpen, setNoteOpen]);

  return {
    handleStep,
    handleJump,
    handleScrollEnd,
    handleScroll,
    programmaticUntilRef,
  };
}
