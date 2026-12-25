import { observable } from '@legendapp/state';
import {
  DEFAULT_READER_PREFS,
  type CardDensity,
  type ReaderThemeMode,
} from '@scroll/contracts';

export type ReelContentMode = 'summary' | 'full';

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
  contentMode: 'summary' as ReelContentMode,
  readerHudVisible: false,
  isImporting: false,
  importProgress: null as { currentPage: number; totalPages: number } | null,
  importError: null as string | null,
  toastMessage: null as string | null,
  libraryRevision: 0,
  savedRevision: 0,
  statsRevision: 0,
});
