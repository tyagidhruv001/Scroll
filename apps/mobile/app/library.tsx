import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { DocumentMeta, ReaderThemeMode, ReadingStats } from '@scroll/contracts';
import { buildSampleLibrary } from '../src/content/sampleDeck';
import { extractPdfToSlides } from '../src/pdf/extractPdf';
import { getPdfBlob } from '../src/pdf/pdfBlobStore';
import { searchSlides } from '../src/search/searchSlides';
import { createEmptyStats, getGoalProgressRatio } from '../src/stats/statsLogic';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { HighlightedText } from '../src/ui/SearchSheet';
import { syncWebThemeSurface } from '../src/ui/webTheme';
import { applyReaderThemeMode } from '../src/unistyles';

type SortMode = 'recent' | 'progress' | 'title';

const SORTS: readonly { id: SortMode; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'progress', label: 'Progress' },
  { id: 'title', label: 'Title' },
];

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
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const libraryRevision = useSelector(uiState$.libraryRevision);
  const savedRevision = useSelector(uiState$.savedRevision);
  const statsRevision = useSelector(uiState$.statsRevision);
  const dailyGoal = useSelector(uiState$.dailyGoal);
  const themeMode = useSelector(uiState$.themeMode);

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
      uiState$.importError.set('Could not read local library storage.');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadLibrary();
    }, [loadLibrary]),
  );

  useEffect(() => {
    void loadLibrary();
  }, [libraryRevision, savedRevision, statsRevision, loadLibrary]);

  const visibleDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? docs.filter(
          (d) =>
            d.title.toLowerCase().includes(q) ||
            d.fileName.toLowerCase().includes(q),
        )
      : docs;
    const copy = [...filtered];
    if (sortMode === 'title') {
      copy.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortMode === 'progress') {
      copy.sort((a, b) => {
        const pa = a.slideCount > 0 ? a.lastSlideIndex / a.slideCount : 0;
        const pb = b.slideCount > 0 ? b.lastSlideIndex / b.slideCount : 0;
        return pb - pa;
      });
    } else {
      copy.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    return copy;
  }, [docs, query, sortMode]);

  const slideSearchHits = useMemo(() => {
    if (query.trim().length < 2) return [];
    return searchSlides(allFeedSlides, query, notesTextMap, { limit: 25 });
  }, [allFeedSlides, notesTextMap, query]);

  const handleToggleTheme = useCallback(async () => {
    const current = uiState$.themeMode.peek();
    const next: ReaderThemeMode = current === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, []);

  const handleLoadStarter = useCallback(async () => {
    const decks = buildSampleLibrary();
    for (const { doc, slides } of decks) {
      await scrollRepository.upsertDocument(doc);
      await scrollRepository.replaceSlides(doc.id, slides);
    }
    uiState$.libraryRevision.set((prev) => prev + 1);
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    await scrollRepository.softDeleteDocument(id);
    setConfirmDeleteId(null);
    uiState$.libraryRevision.set((prev) => prev + 1);
  }, []);

  const handleRetryDoc = useCallback(
    async (doc: DocumentMeta) => {
      setRetryingId(doc.id);
      try {
        const blob = await getPdfBlob(doc.id);
        if (!blob) {
          router.push('/convert');
          return;
        }
        const parsingDoc: DocumentMeta = {
          ...doc,
          status: 'parsing',
          errorMessage: undefined,
          updatedAt: new Date().toISOString(),
        };
        await scrollRepository.upsertDocument(parsingDoc);
        uiState$.libraryRevision.set((prev) => prev + 1);

        const extracted = await extractPdfToSlides({
          documentId: doc.id,
          file: blob,
        });
        if (!extracted.ok) {
          await scrollRepository.upsertDocument({
            ...parsingDoc,
            status: 'error',
            errorMessage: extracted.reason.slice(0, 500),
            updatedAt: new Date().toISOString(),
          });
        } else {
          await scrollRepository.replaceSlides(doc.id, extracted.slides);
          await scrollRepository.upsertDocument({
            ...parsingDoc,
            status: 'ready',
            pageCount: extracted.pageCount,
            slideCount: extracted.slides.length,
            errorMessage: undefined,
            updatedAt: new Date().toISOString(),
          });
        }
        uiState$.libraryRevision.set((prev) => prev + 1);
      } catch (err: unknown) {
        const reason = err instanceof Error ? err.message : 'Retry failed.';
        await scrollRepository
          .upsertDocument({
            ...doc,
            status: 'error',
            errorMessage: reason.slice(0, 500),
            updatedAt: new Date().toISOString(),
          })
          .catch(() => undefined);
        uiState$.libraryRevision.set((prev) => prev + 1);
      } finally {
        setRetryingId(null);
      }
    },
    [router],
  );

  const failedDocsCount = useMemo(
    () => docs.filter((d) => d.status === 'error').length,
    [docs],
  );

  const handleClearFailed = useCallback(async () => {
    const failed = docs.filter((d) => d.status === 'error');
    for (const doc of failed) {
      await scrollRepository.softDeleteDocument(doc.id);
    }
    uiState$.libraryRevision.set((prev) => prev + 1);
  }, [docs]);

  const goalRatio = getGoalProgressRatio(stats.slidesReadToday, dailyGoal);
  const goalSegments = 6;
  const filledSegments = Math.round(goalRatio * goalSegments);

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
          ? `P. ${item.lastSourcePageIndex + 1} / ${item.pageCount}`
          : 'P. 1';

      return (
        <View style={[styles.docCard, numCols > 1 && styles.docCardGrid]}>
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
              <Text style={styles.docTitle} numberOfLines={1}>
                {item.title}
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
                  : `${pageLabel} · ${pos}/${total} slides · ${formatBytes(item.byteSize)}`}
            </Text>

            {!isError ? (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
            ) : null}
          </Pressable>

          <View style={styles.docFooter}>
            {isConfirming ? (
              <View style={styles.confirmRow}>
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
              <View style={styles.actionCol}>
                {isError ? (
                  <Pressable
                    onPress={() => void handleRetryDoc(item)}
                    style={styles.btnPrimarySm}
                    disabled={isParsing}
                  >
                    <Text style={styles.btnPrimarySmText}>Retry</Text>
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
    [confirmDeleteId, handleDelete, handleRetryDoc, numCols, retryingId, router],
  );

  const listHeader = (
    <View style={[styles.headerContent, isWide && styles.headerContentWide]}>
      {/* Daily Goal + Stats Card */}
      <View style={styles.goalCard}>
        <View style={styles.goalTopRow}>
          <Text style={styles.goalLabel}>Daily goal</Text>
          <Text style={styles.goalValue}>
            {stats.slidesReadToday} / {dailyGoal}
          </Text>
        </View>
        <View style={styles.segments}>
          {Array.from({ length: goalSegments }).map((_, idx) => (
            <View
              key={idx}
              style={[
                styles.segment,
                idx < filledSegments && styles.segmentActive,
              ]}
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

      {/* Search + Sort Toolbar */}
      <View style={[styles.toolbar, numCols > 1 && styles.toolbarWide]}>
        <View style={[styles.searchRow, numCols > 1 && styles.searchRowWide]}>
          <Icon name="search" size={16} color={theme.colors.textSecondary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search PDFs, slides, or notes"
            placeholderTextColor={theme.colors.textSecondary}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
              <Icon name="close" size={14} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.sortRow}>
          {SORTS.map((s) => {
            const active = sortMode === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => setSortMode(s.id)}
                style={[styles.sortChip, active && styles.sortChipActive]}
              >
                <Text style={[styles.sortText, active && styles.sortTextActive]}>
                  {s.label}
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
        </View>
      </View>
    </View>
  );

  return (
    <ResponsiveShell activeNav="library" variant="workspace">
      <View style={[styles.topHeader, isWide && styles.topHeaderWide]}>
        <View>
          <Text style={styles.subLabel}>Offline shelf</Text>
          <Text style={styles.pageTitle}>Library</Text>
        </View>
        {!isWide ? (
          <View style={styles.headerBtns}>
            <Pressable
              onPress={() => void handleToggleTheme()}
              style={styles.circleBtn}
              accessibilityLabel="Toggle theme"
            >
              <Icon
                name={themeMode === 'dark' ? 'sun' : 'moon'}
                size={16}
                color={theme.colors.text}
              />
            </Pressable>
            <Pressable
              onPress={() => router.push('/settings')}
              style={styles.circleBtn}
              accessibilityLabel="Settings"
            >
              <Icon name="settings" size={16} color={theme.colors.text} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => router.push('/convert')}
            style={({ hovered }) => [
              styles.addPdfBtn,
              hovered && styles.addPdfBtnHover,
            ]}
          >
            <Icon name="plus" size={14} color={theme.colors.onPrimary} />
            <Text style={styles.addPdfText}>Convert PDF</Text>
          </Pressable>
        )}
      </View>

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
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {query
                ? slideSearchHits.length > 0
                  ? 'No PDF title match — see slide hits below'
                  : 'No matching PDFs, slides, or notes'
                : 'Your library is empty'}
            </Text>
            {!query ? (
              <Pressable
                onPress={() => void handleLoadStarter()}
                style={styles.btnOutlineSm}
              >
                <Text style={styles.btnOutlineSmText}>Load starter decks</Text>
              </Pressable>
            ) : null}
          </View>
        }
        ListFooterComponent={
          slideSearchHits.length > 0 ? (
            <View style={[styles.searchResultsSection, isWide && styles.searchResultsWide]}>
              <Text style={styles.searchResultsLabel}>
                Inside slides and notes ({slideSearchHits.length})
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
                      numCols > 1 && styles.hitCardGrid,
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
        contentContainerStyle={[
          styles.listContent,
          numCols === 1 && styles.listSingleCol,
        ]}
      />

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
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  topHeaderWide: {
    paddingHorizontal: 32,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.textSecondary,
    fontWeight: '400',
  },
  pageTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
  },
  headerBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPdfBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    borderRadius: 8,
    paddingHorizontal: 16,
    height: 36,
  },
  addPdfBtnHover: {
    opacity: 0.88,
  },
  addPdfText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  headerContent: {
    padding: 16,
    gap: 16,
  },
  headerContentWide: {
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 16,
    gap: 20,
  },
  goalCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  goalTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  goalValue: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  segments: {
    flexDirection: 'row',
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.outlineVariant,
  },
  segmentActive: {
    backgroundColor: theme.colors.primary,
  },
  statsStrip: {
    flexDirection: 'row',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statValue: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
  },
  toolbar: {
    gap: 12,
  },
  toolbarWide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 40,
  },
  searchRowWide: {
    flex: 1,
    maxWidth: 460,
  },
  searchInput: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    padding: 0,
  },
  sortRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  clearFailedBtn: {
    borderWidth: 1,
    borderColor: theme.colors.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  clearFailedText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  statusBadge: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 11,
    fontWeight: '600',
    borderWidth: 1,
    borderColor: theme.colors.primary,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  actionCol: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  sortChip: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  sortChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  sortText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  sortTextActive: {
    color: theme.colors.onPrimary,
  },
  listContent: {
    paddingBottom: 32,
  },
  listSingleCol: {
    paddingHorizontal: 0,
  },
  gridRow: {
    paddingHorizontal: 16,
    gap: 12,
    marginBottom: 12,
  },
  gridRowWide: {
    paddingHorizontal: 32,
    gap: 16,
    marginBottom: 16,
  },
  docCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    gap: 12,
  },
  docCardGrid: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    marginHorizontal: 0,
    marginBottom: 0,
    minHeight: 148,
  },
  docMain: {
    flex: 1,
    gap: 8,
  },
  docFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  docTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  docTitle: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  docPct: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  docMeta: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: theme.colors.surfaceContainer,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.colors.primary,
  },
  confirmRow: {
    flexDirection: 'row',
    gap: 8,
  },
  btnOutlineSm: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  btnOutlineHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  btnOutlineSmText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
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
  empty: {
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
  emptyText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
  },
  searchResultsSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 12,
  },
  searchResultsWide: {
    paddingHorizontal: 32,
  },
  searchResultsLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  hitsStack: {
    gap: 8,
  },
  hitsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  hitCard: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    gap: 4,
  },
  hitCardGrid: {
    width: '48%',
    flexGrow: 1,
  },
  hitCardHover: {
    borderColor: theme.colors.outline,
  },
  hitMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  hitDoc: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontWeight: '500',
  },
  hitBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hitNoteBadge: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.onPrimary,
    backgroundColor: theme.colors.primary,
    fontSize: 9,
    fontWeight: '600',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  hitPage: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  hitHeading: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  hitSnippet: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
}));
