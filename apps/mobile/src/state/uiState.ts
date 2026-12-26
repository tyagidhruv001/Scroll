import { observable } from '@legendapp/state';
import {
  DEFAULT_READER_PREFS,
  type CardDensity,
  type ReaderThemeMode,
} from '@scroll/contracts';

export interface ActiveReaderChapter {
  label: string;
  slideIndex: number;
  pageNumber: number;
}

export interface ActiveReaderContext {
  docTitle: string;
  slideIndex: number;
  slideCount: number;
  pageNumber: number;
  pageCount: number;
  currentNote: string | null;
  currentLiked: boolean;
  currentSaved: boolean;
  chapters: readonly ActiveReaderChapter[];
}

export interface PendingReaderAction {
  kind: 'jump' | 'note' | 'chapters' | 'grid';
  index?: number;
  seq: number;
}

/**
 * Legend-State is locked to ephemeral UI state ONLY.
 * Domain persistence lives exclusively in SQLite (native) / IndexedDB (web).
 */
export const uiState$ = observable({
  themeMode: 'light' as ReaderThemeMode,
  fontScale: DEFAULT_READER_PREFS.fontScale as number,
  density: DEFAULT_READER_PREFS.density as CardDensity,
  showRightRail: DEFAULT_READER_PREFS.showRightRail,
  doubleTapBookmark: DEFAULT_READER_PREFS.doubleTapBookmark,
  autoAdvanceSeconds: DEFAULT_READER_PREFS.autoAdvanceSeconds,
  dailyGoal: DEFAULT_READER_PREFS.dailyGoal,
  readerHudVisible: false,
  isImporting: false,
  importProgress: null as {
    currentPage: number;
    totalPages: number;
    phase?: 'hashing' | 'converting';
  } | null,
  importError: null as string | null,
  toastMessage: null as string | null,
  libraryRevision: 0,
  savedRevision: 0,
  statsRevision: 0,
  activeReader: null as ActiveReaderContext | null,
  pendingReaderAction: null as PendingReaderAction | null,
});
