import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { DocumentMeta, ReadingStats } from '@scroll/contracts';
import { buildSampleLibrary } from '../src/content/sampleDeck';
import { retryDocumentImport } from '../src/import/retryImport';
import { searchSlides } from '../src/search/searchSlides';
import { createEmptyStats, getGoalProgressRatio } from '../src/stats/statsLogic';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import { clearCachedOriginalPdf } from '../src/storage/webControls';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { glassSurface } from '../src/ui/glass';
import { GlassHeader } from '../src/ui/GlassHeader';
import { Icon } from '../src/ui/Icon';
import { ToastBanner } from '../src/ui/ReaderSheets';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';

import { HighlightedText } from '../src/ui/SearchSheet';
import { resolveEffectiveDark } from '../src/ui/themeUtils';

type FilterChip = 'all' | 'in_progress' | 'completed' | 'cached';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function LibraryScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const isWide = width >= 960;
  const numCols = width >= 1120 ? 3 : width >= 640 ? 2 : 1;

  const [docs, setDocs] = useState<DocumentMeta[]>([]);
  const [allFeedSlides, setAllFeedSlides] = useState<FeedSlideItem[]>([]);
  const [notesTextMap, setNotesTextMap] = useState<Map<string, string>>(new Map());
  const [stats, setStats] = useState<ReadingStats>(createEmptyStats());
  const [savedCount, setSavedCount] = useState(0);
  const [notesCount, setNotesCount] = useState(0);
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterChip>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const retryingRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const libraryRevision = useSelector(uiState$.libraryRevision);
  const savedRevision = useSelector(uiState$.savedRevision);
  const statsRevision = useSelector(uiState$.statsRevision);
  const dailyGoal = useSelector(uiState$.dailyGoal);
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const loadLibrary = useCallback(async () => {
    try {
      const [rows, feedSlides, s, bms, notes] = await Promise.all([
        scrollRepository.listDocuments(),
        scrollRepository.listAllFeedSlides(),
        scrollRepository.getStats(),
        scrollRepository.listBookmarks(),
        scrollRepository.listNotes(),
      ]);
      setDocs(rows);
      setAllFeedSlides(feedSlides);
      setNotesTextMap(new Map(notes.map((n) => [n.slideId, n.body])));
      setStats(s);
      setSavedCount(bms.length);
      setNotesCount(notes.length);
    } catch {
      showToast('Could not read local library storage.');
    }
  }, [showToast]);

  useFocusEffect(
    useCallback(() => {
      void loadLibrary();
    }, [loadLibrary]),
  );

  useEffect(() => {
    void loadLibrary();
  }, [libraryRevision, savedRevision, statsRevision, loadLibrary]);

  const heroDoc = useMemo(
    () => docs.find((d) => d.status === 'ready' && d.slideCount > 0) ?? null,
    [docs],
  );

  const totalBytes = useMemo(
    () => docs.reduce((sum, d) => sum + (d.byteSize || 0), 0),
    [docs],
  );

  const filterCounts = useMemo(() => {
    let inProgress = 0;
    let completed = 0;
    let cached = 0;
    for (const d of docs) {
      const pos = d.lastSlideIndex + 1;
      if (d.status === 'ready' && d.slideCount > 0) {
        if (pos >= d.slideCount) completed += 1;
        else inProgress += 1;
      }
      if (d.originalPdfAvailable) cached += 1;
    }
    return { all: docs.length, inProgress, completed, cached };
  }, [docs]);

  const visibleDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = docs.filter((d) => {
      if (q) {
        const hit =
          d.title.toLowerCase().includes(q) ||
          d.fileName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (activeFilter === 'in_progress') {
        return d.status === 'ready' && d.slideCount > 0 && d.lastSlideIndex + 1 < d.slideCount;
      }
      if (activeFilter === 'completed') {
        return d.status === 'ready' && d.slideCount > 0 && d.lastSlideIndex + 1 >= d.slideCount;
      }
      if (activeFilter === 'cached') {
        return Boolean(d.originalPdfAvailable);
      }
      return true;
    });
    return [...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [activeFilter, docs, query]);

  const slideSearchHits = useMemo(() => {
    if (query.trim().length < 2) return [];
    return searchSlides(allFeedSlides, query, notesTextMap, { limit: 25 });
  }, [allFeedSlides, notesTextMap, query]);

  const handleLoadStarter = useCallback(async () => {
    try {
      const decks = buildSampleLibrary();
      for (const { doc, slides } of decks) {
        await scrollRepository.upsertDocument(doc);
        await scrollRepository.replaceSlides(doc.id, slides);
      }
      uiState$.libraryRevision.set((prev) => prev + 1);
      showToast('Loaded sample decks');
    } catch {
      showToast('Could not load starter decks');
    }
  }, [showToast]);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await scrollRepository.softDeleteDocument(id);
      setConfirmDeleteId(null);
      uiState$.libraryRevision.set((prev) => prev + 1);
      uiState$.savedRevision.set((prev) => prev + 1);
      showToast('Removed from library');
    } catch {
      showToast('Could not remove document');
    }
  }, [showToast]);

  const handleClearOriginalPdf = useCallback(async (id: string) => {
    try {
      const res = await clearCachedOriginalPdf(id);
      if (!res.ok && res.message) {
        showToast(res.message);
      } else {
        showToast('Cleared cached original PDF');
      }
      uiState$.libraryRevision.set((prev) => prev + 1);
    } catch {
      showToast('Could not clear original PDF');
    }
  }, [showToast]);

  const handleRetryDoc = useCallback(
    async (doc: DocumentMeta) => {
      if (retryingRef.current) return;
      retryingRef.current = true;
      setRetryingId(doc.id);
      try {
        const result = await retryDocumentImport(doc);
        if (result.status === 'missing_blob') {
          router.push('/convert');
          return;
        }
        if (result.status === 'error') {
          showToast(result.message);
        } else {
          showToast('Re-converted PDF');
        }
        uiState$.libraryRevision.set((prev) => prev + 1);
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : 'Retry failed.');
        uiState$.libraryRevision.set((prev) => prev + 1);
      } finally {
        retryingRef.current = false;
        setRetryingId(null);
      }
    },
    [router, showToast],
  );

  const failedDocsCount = useMemo(
    () => docs.filter((d) => d.status === 'error').length,
    [docs],
  );

  const handleClearFailed = useCallback(async () => {
    try {
      const failed = docs.filter((d) => d.status === 'error');
      for (const doc of failed) {
        await scrollRepository.softDeleteDocument(doc.id);
      }
      uiState$.libraryRevision.set((prev) => prev + 1);
      showToast(`Cleared ${failed.length} failed ${failed.length === 1 ? 'import' : 'imports'}`);
    } catch {
      showToast('Could not clear failed imports');
    }
  }, [docs, showToast]);

  const goalRatio = getGoalProgressRatio(stats.slidesReadToday, dailyGoal);
  const goalSegments = 6;
  const filledSegments = Math.round(goalRatio * goalSegments);

  const chipItems: readonly { id: FilterChip; label: string }[] = [
    { id: 'all', label: `All PDFs (${filterCounts.all})` },
    { id: 'in_progress', label: `In Progress (${filterCounts.inProgress})` },
    { id: 'completed', label: `Completed (${filterCounts.completed})` },
    ...(Platform.OS === 'web'
      ? [{ id: 'cached' as const, label: `Cached PDF (${filterCounts.cached})` }]
      : []),
  ];
  const renderDoc = useCallback(
    ({ item }: { item: DocumentMeta }) => {
      const isConfirming = confirmDeleteId === item.id;
      const isError = item.status === 'error';
      const isParsing = item.status === 'parsing' || retryingId === item.id;
      const total = Math.max(1, item.slideCount);
      const pos = Math.min(total, item.lastSlideIndex + 1);
      const pct = isError || isParsing ? 0 : Math.round((pos / total) * 100);
      const pageLabel =
        item.pageCount > 0
          ? `P. ${item.lastSourcePageIndex + 1}/${item.pageCount}`
          : 'P. 1';

      return (
        <View
          style={[
            styles.docCard,
            numCols > 1 && (numCols === 3 ? styles.docCardGrid3 : styles.docCardGrid2),
            glassSurface(isDark, 'subtle'),
          ]}
        >
          <Pressable
            onPress={() => {
              if (isError) {
                void handleRetryDoc(item);
                return;
              }
              if (!isParsing) {
                router.push(`/reader/${item.id}`);
              }
            }}
            style={styles.docMain}
          >
            <View style={styles.docTitleRow}>
              <Text style={styles.docTitle} numberOfLines={2}>
                {item.title.replace(/\.pdf$/i, '')}
              </Text>
              <Text style={isError ? styles.statusBadge : styles.docPct}>
                {isParsing ? 'Parsing' : isError ? 'Failed' : `${pct}%`}
              </Text>
            </View>

            <Text style={styles.docMeta} numberOfLines={isError ? 2 : 1}>
              {isError
                ? (item.errorMessage ?? 'Extraction failed. Select Retry to re-run.')
                : isParsing
                  ? `Converting · ${formatBytes(item.byteSize)}`
                  : `${pageLabel} · ${total} sections · ${formatBytes(item.byteSize)}${item.originalPdfAvailable ? ' · PDF cached' : ''}`}
            </Text>

            {!isError ? (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
            ) : null}
          </Pressable>

          <View style={styles.docFooter}>
            {isConfirming ? (
              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => void handleDelete(item.id)}
                  style={styles.btnPrimarySm}
                >
                  <Text style={styles.btnPrimarySmText}>Remove</Text>
                </Pressable>
                <Pressable
                  onPress={() => setConfirmDeleteId(null)}
                  style={styles.btnOutlineSm}
                >
                  <Text style={styles.btnOutlineSmText}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.actionRow}>
                {isError ? (
                  <Pressable
                    onPress={() => void handleRetryDoc(item)}
                    style={styles.btnPrimarySm}
                    disabled={isParsing}
                  >
                    <Text style={styles.btnPrimarySmText}>Retry</Text>
                  </Pressable>
                ) : null}
                {Platform.OS === 'web' && item.originalPdfAvailable && !isError && !isParsing ? (
                  <Pressable
                    onPress={() => void handleClearOriginalPdf(item.id)}
                    style={({ hovered }) => [
                      styles.btnOutlineSm,
                      hovered && styles.btnOutlineHover,
                    ]}
                  >
                    <Text style={styles.btnOutlineSmText}>Clear PDF</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => setConfirmDeleteId(item.id)}
                  style={({ hovered }) => [
                    styles.btnOutlineSm,
                    hovered && styles.btnOutlineHover,
                  ]}
                >
                  <Text style={styles.btnOutlineSmText}>Remove</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      );
    },
    [
      confirmDeleteId,
      handleClearOriginalPdf,
      handleDelete,
      handleRetryDoc,
      isDark,
      numCols,
      retryingId,
      router,
    ],
  );

  const heroTotal = heroDoc ? Math.max(1, heroDoc.slideCount) : 1;
  const heroPos = heroDoc ? Math.min(heroTotal, heroDoc.lastSlideIndex + 1) : 1;
  const heroPct = heroDoc ? Math.round((heroPos / heroTotal) * 100) : 0;

  const listHeader = (
    <View style={[styles.headerContent, isWide && styles.headerContentWide]}>
      <View style={styles.searchActionRow}>
        <View style={styles.searchBox}>
          <Icon name="search" size={16} color={theme.colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search PDFs or notes"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <Icon name="close" size={14} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          onPress={() => router.push('/convert')}
          style={({ hovered }) => [styles.uploadBtn, hovered && styles.uploadBtnHover]}
          accessibilityLabel="Upload PDF"
        >
          <Icon name="convert" size={16} color={theme.colors.onPrimary} />
          <Text style={styles.uploadBtnText}>Upload</Text>
        </Pressable>
      </View>

      {heroDoc && !query.trim() ? (
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionLabel}>CONTINUE READING</Text>
            <Text style={styles.monoMeta}>
              Section {heroPos} of {heroTotal}
            </Text>
          </View>

          <View style={[styles.heroCard, glassSurface(isDark, 'card')]}>
            <View style={styles.heroTopRow}>
              <View style={styles.heroInfo}>
                <Text style={styles.heroKicker}>
                  PDF · {formatBytes(heroDoc.byteSize)}
                  {heroDoc.pageCount > 0 ? ` · ${heroDoc.pageCount} pages` : ''}
                </Text>
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {heroDoc.title.replace(/\.pdf$/i, '')}
                </Text>
              </View>
              <View style={styles.heroIconWrap}>
                <Icon name="pdf" size={20} color={theme.colors.text} />
              </View>
            </View>

            <View style={styles.heroProgressBlock}>
              <View style={styles.heroProgressMeta}>
                <Text style={styles.docMeta}>
                  Page {heroDoc.lastSourcePageIndex + 1} · {heroTotal - heroPos} remaining
                </Text>
                <Text style={styles.monoStrong}>{heroPct}%</Text>
              </View>
              <View style={styles.progressTrackLg}>
                <View style={[styles.progressFill, { width: `${heroPct}%` }]} />
              </View>
            </View>

            <Pressable
              onPress={() => router.push(`/reader/${heroDoc.id}`)}
              style={({ hovered }) => [styles.resumeBtn, hovered && styles.uploadBtnHover]}
            >
              <Icon name="play" size={14} color={theme.colors.onPrimary} />
              <Text style={styles.resumeBtnText}>Resume Section {heroPos}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {!query.trim() ? (
        <View style={[styles.statsCard, glassSurface(isDark, 'subtle')]}>
          <View style={styles.goalTopRow}>
            <Text style={styles.statsTitle}>Daily reading goal</Text>
            <Text style={styles.monoStrong}>
              {stats.slidesReadToday} / {dailyGoal}
            </Text>
          </View>
          <View style={styles.segments}>
            {Array.from({ length: goalSegments }).map((_, idx) => (
              <View
                key={idx}
                style={[styles.segment, idx < filledSegments && styles.segmentActive]}
              />
            ))}
          </View>
          <View style={styles.statsStrip}>
            <StatCell label="Streak" value={`${stats.streakDays}d`} />
            <StatCell label="Read" value={String(stats.totalSlidesRead)} />
            <StatCell label="Saved" value={String(savedCount)} />
            <StatCell label="Notes" value={String(notesCount)} />
          </View>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {chipItems.map((chip) => {
          const active = activeFilter === chip.id;
          return (
            <Pressable
              key={chip.id}
              onPress={() => setActiveFilter(chip.id)}
              style={[styles.chip, active && styles.chipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {chip.label}
              </Text>
            </Pressable>
          );
        })}
        {failedDocsCount > 0 ? (
          <Pressable
            onPress={() => void handleClearFailed()}
            style={styles.clearFailedBtn}
          >
            <Text style={styles.clearFailedText}>
              Clear failed ({failedDocsCount})
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionLabel}>SAVED LOCALLY</Text>
        <Text style={styles.monoMeta}>{formatBytes(totalBytes)} indexed</Text>
      </View>
    </View>
  );

  return (
    <ResponsiveShell activeNav="library" variant="workspace">
      <GlassHeader title="Library" isWide={isWide} />

      <FlatList
        key={`library-cols-${numCols}`}
        numColumns={numCols}
        columnWrapperStyle={
          numCols > 1
            ? [styles.gridRow, isWide && styles.gridRowWide]
            : undefined
        }
        data={visibleDocs}
        keyExtractor={(item) => item.id}
        renderItem={renderDoc}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <View style={[styles.emptyCard, glassSurface(isDark, 'card')]}>
              <Text style={styles.emptyTitle}>
                {query
                  ? slideSearchHits.length > 0
                    ? 'No title match'
                    : 'Nothing found'
                  : docs.length > 0 && activeFilter !== 'all'
                    ? activeFilter === 'completed'
                      ? 'No completed PDFs yet'
                      : activeFilter === 'in_progress'
                        ? 'No PDFs in progress'
                        : 'No cached PDFs yet'
                    : 'Your shelf is empty'}
              </Text>
              <Text style={styles.emptyBody}>
                {query
                  ? slideSearchHits.length > 0
                    ? 'Matching passages inside slides and notes appear below.'
                    : 'Try another keyword or clear the active filter.'
                  : docs.length > 0 && activeFilter !== 'all'
                    ? activeFilter === 'cached'
                      ? 'Only newly imported PDFs under 25 MB keep their original bytes cached.'
                      : 'Switch back to All PDFs to browse your full shelf.'
                    : 'Upload a PDF to convert it locally or load the sample starter decks.'}
              </Text>
              {query ? (
                <View style={styles.emptyBtns}>
                  <Pressable onPress={() => setQuery('')} style={styles.btnOutlineSm}>
                    <Text style={styles.btnOutlineSmText}>Clear search</Text>
                  </Pressable>
                </View>
              ) : docs.length > 0 && activeFilter !== 'all' ? (
                <View style={styles.emptyBtns}>
                  <Pressable onPress={() => setActiveFilter('all')} style={styles.uploadBtn}>
                    <Text style={styles.uploadBtnText}>Show all PDFs</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.emptyBtns}>
                  <Pressable
                    onPress={() => router.push('/convert')}
                    style={styles.uploadBtn}
                  >
                    <Text style={styles.uploadBtnText}>Upload PDF</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleLoadStarter()}
                    style={styles.btnOutlineSm}
                  >
                    <Text style={styles.btnOutlineSmText}>Load starter decks</Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        }
        ListFooterComponent={
          slideSearchHits.length > 0 ? (
            <View style={[styles.searchResultsSection, isWide && styles.searchResultsWide]}>
              <Text style={styles.sectionLabel}>
                INSIDE SLIDES & NOTES ({slideSearchHits.length})
              </Text>
              <View style={numCols > 1 ? styles.hitsGrid : styles.hitsStack}>
                {slideSearchHits.map((hit) => (
                  <Pressable
                    key={hit.id}
                    onPress={() =>
                      router.push({
                        pathname: '/reader/[id]',
                        params: { id: hit.documentId, slide: String(hit.slideIndex) },
                      })
                    }
                    style={({ hovered }) => [
                      styles.hitCard,
                      numCols > 1 && (numCols === 3 ? styles.hitCardGrid3 : styles.hitCardGrid2),
                      glassSurface(isDark, 'subtle'),
                      hovered && styles.hitCardHover,
                    ]}
                  >
                    <View style={styles.hitMeta}>
                      <Text style={styles.hitDoc} numberOfLines={1}>
                        {hit.docTitle}
                      </Text>
                      <View style={styles.hitBadgeRow}>
                        {hit.matchedIn === 'note' ? (
                          <Text style={styles.hitNoteBadge}>Note</Text>
                        ) : null}
                        <Text style={styles.hitPage}>
                          P.{hit.sourcePageIndex + 1} · #{hit.slideIndex + 1}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.hitHeading} numberOfLines={1}>
                      <HighlightedText text={hit.heading} query={query} />
                    </Text>
                    {hit.snippet ? (
                      <Text style={styles.hitSnippet} numberOfLines={2}>
                        <HighlightedText text={hit.snippet} query={query} />
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
              </View>
            </View>
          ) : undefined
        }
        contentContainerStyle={styles.listContent}
      />

      <ToastBanner message={toastMsg} />
      <BottomNav active="library" />
    </ResponsiveShell>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}
const styles = StyleSheet.create((theme) => ({
  headerContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 12,
    gap: 18,
  },
  headerContentWide: {
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 14,
    gap: 20,
  },
  searchActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    color: theme.colors.text,
    padding: 0,
  },
  uploadBtn: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
  },
  uploadBtnHover: {
    opacity: 0.88,
  },
  uploadBtnText: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.onPrimary,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.8,
    color: theme.colors.textMuted,
  },
  monoMeta: {
    fontFamily: theme.fonts.mono,
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  monoStrong: {
    fontFamily: theme.fonts.mono,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text,
    fontVariant: ['tabular-nums'],
  },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 20,
    gap: 16,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroInfo: {
    flex: 1,
    gap: 4,
  },
  heroKicker: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    color: theme.colors.textMuted,
  },
  heroTitle: {
    fontFamily: theme.fonts.display,
    fontSize: 26,
    lineHeight: 30,
    color: theme.colors.text,
  },
  heroIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroProgressBlock: {
    gap: 6,
  },
  heroProgressMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressTrackLg: {
    width: '100%',
    height: 6,
    borderRadius: 9999,
    backgroundColor: theme.colors.surfaceContainerHigh,
    overflow: 'hidden',
  },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 9999,
    backgroundColor: theme.colors.surfaceContainerHigh,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 9999,
    backgroundColor: theme.colors.primary,
  },
  resumeBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
  },
  resumeBtnText: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.onPrimary,
  },
  statsCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 16,
    gap: 10,
  },
  goalTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statsTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text,
  },
  segments: {
    flexDirection: 'row',
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.surfaceContainerHigh,
  },
  segmentActive: {
    backgroundColor: theme.colors.primary,
  },
  statsStrip: {
    flexDirection: 'row',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statValue: {
    fontFamily: theme.fonts.mono,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '500',
    color: theme.colors.text,
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    color: theme.colors.textMuted,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
  },
  chipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  chipText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  chipTextActive: {
    color: theme.colors.onPrimary,
    fontWeight: '600',
  },
  clearFailedBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
  },
  clearFailedText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text,
  },
  listContent: {
    paddingBottom: 32,
  },
  gridRow: {
    paddingHorizontal: 20,
    gap: 12,
    marginBottom: 12,
  },
  gridRowWide: {
    paddingHorizontal: 32,
    gap: 16,
    marginBottom: 16,
  },
  docCard: {
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    gap: 12,
  },
  docCardGrid2: {
    flex: 1,
    maxWidth: '49%',
    marginHorizontal: 0,
    marginBottom: 0,
    justifyContent: 'space-between',
    minHeight: 156,
  },
  docCardGrid3: {
    flex: 1,
    maxWidth: '32%',
    marginHorizontal: 0,
    marginBottom: 0,
    justifyContent: 'space-between',
    minHeight: 156,
  },
  docMain: {
    gap: 8,
  },
  docTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  docTitle: {
    flex: 1,
    fontFamily: theme.fonts.body,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: theme.colors.text,
  },
  docPct: {
    fontFamily: theme.fonts.mono,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  statusBadge: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  docMeta: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.textSecondary,
  },
  docFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  btnPrimarySm: {
    backgroundColor: theme.colors.primary,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  btnPrimarySmText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  btnOutlineSm: {
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  btnOutlineHover: {
    backgroundColor: theme.colors.glassCardStrong,
    borderColor: theme.colors.glassBorderStrong,
  },
  btnOutlineSmText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  emptyWrap: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: {
    fontFamily: theme.fonts.display,
    fontSize: 24,
    color: theme.colors.text,
    textAlign: 'center',
  },
  emptyBody: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    lineHeight: 20,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    maxWidth: 360,
  },
  emptyBtns: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
    alignItems: 'center',
  },
  searchResultsSection: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 10,
  },
  searchResultsWide: {
    paddingHorizontal: 32,
  },
  hitsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  hitsStack: {
    gap: 10,
  },
  hitCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 14,
    gap: 4,
  },
  hitCardGrid2: {
    flexBasis: '48%',
    flexGrow: 0,
    maxWidth: '49%',
  },
  hitCardGrid3: {
    flexBasis: '31%',
    flexGrow: 0,
    maxWidth: '32%',
  },
  hitCardHover: {
    backgroundColor: theme.colors.glassCardStrong,
    borderColor: theme.colors.glassBorderStrong,
  },
  hitMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    alignItems: 'center',
  },
  hitDoc: {
    flex: 1,
    fontFamily: theme.fonts.body,
    fontSize: 11,
    fontWeight: '500',
    color: theme.colors.textMuted,
  },
  hitBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hitNoteBadge: {
    fontFamily: theme.fonts.mono,
    fontSize: 9,
    fontWeight: '600',
    color: theme.colors.onPrimary,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  hitPage: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  hitHeading: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text,
  },
  hitSnippet: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.textSecondary,
  },
}));