import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { DocumentMeta, ReaderThemeMode, ReadingStats } from '@scroll/contracts';
import { buildSampleLibrary } from '../src/content/sampleDeck';
import { createEmptyStats, getGoalProgressRatio } from '../src/stats/statsLogic';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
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

  const [docs, setDocs] = useState<DocumentMeta[]>([]);
  const [stats, setStats] = useState<ReadingStats>(createEmptyStats());
  const [savedCount, setSavedCount] = useState(0);
  const [notesCount, setNotesCount] = useState(0);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const libraryRevision = useSelector(uiState$.libraryRevision);
  const savedRevision = useSelector(uiState$.savedRevision);
  const statsRevision = useSelector(uiState$.statsRevision);
  const dailyGoal = useSelector(uiState$.dailyGoal);
  const themeMode = useSelector(uiState$.themeMode);

  const loadLibrary = useCallback(async () => {
    try {
      const [rows, s, bms, notes] = await Promise.all([
        scrollRepository.listDocuments(),
        scrollRepository.getStats(),
        scrollRepository.listBookmarks(),
        scrollRepository.listNotes(),
      ]);
      setDocs(rows);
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

  const handleToggleTheme = useCallback(async () => {
    const next: ReaderThemeMode = themeMode === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, [themeMode]);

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

  const goalRatio = getGoalProgressRatio(stats.slidesReadToday, dailyGoal);
  const goalSegments = 6;
  const filledSegments = Math.round(goalRatio * goalSegments);

  const renderDoc = useCallback(
    ({ item }: { item: DocumentMeta }) => {
      const isConfirming = confirmDeleteId === item.id;
      const total = Math.max(1, item.slideCount);
      const pos = Math.min(total, item.lastSlideIndex + 1);
      const pct = Math.round((pos / total) * 100);
      const pageLabel =
        item.pageCount > 0
          ? `P. ${item.lastSourcePageIndex + 1} / ${item.pageCount}`
          : 'P. 1';

      return (
        <View style={styles.docCard}>
          <Pressable
            onPress={() => router.push(`/reader/${item.id}`)}
            style={styles.docMain}
          >
            <View style={styles.docTitleRow}>
              <Text style={styles.docTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.docPct}>{pct}%</Text>
            </View>

            <Text style={styles.docMeta} numberOfLines={1}>
              {pageLabel} · {pos}/{total} slides · {formatBytes(item.byteSize)}
            </Text>

            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          </Pressable>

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
            <Pressable
              onPress={() => setConfirmDeleteId(item.id)}
              style={styles.btnOutlineSm}
            >
              <Text style={styles.btnOutlineSmText}>Remove</Text>
            </Pressable>
          )}
        </View>
      );
    },
    [confirmDeleteId, handleDelete, router],
  );

  const listHeader = (
    <View style={styles.headerContent}>
      {/* Daily Goal + Stats Card */}
      <View style={styles.goalCard}>
        <View style={styles.goalTopRow}>
          <Text style={styles.goalLabel}>DAILY GOAL</Text>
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

      {/* Search Box */}
      <View style={styles.searchRow}>
        <Icon name="search" size={16} color={theme.colors.textSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search PDFs"
          placeholderTextColor={theme.colors.textSecondary}
          style={styles.searchInput}
        />
        {query.length > 0 ? (
          <Pressable onPress={() => setQuery('')} hitSlop={8}>
            <Icon name="close" size={14} color={theme.colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {/* Sort Chips */}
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
      </View>
    </View>
  );

  return (
    <ResponsiveShell maxWidth={420}>
      <View style={styles.topHeader}>
        <View>
          <Text style={styles.subLabel}>Offline Shelf</Text>
          <Text style={styles.pageTitle}>Library</Text>
        </View>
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
          <Link href="/settings" asChild>
            <Pressable style={styles.circleBtn} accessibilityLabel="Settings">
              <Icon name="settings" size={16} color={theme.colors.text} />
            </Pressable>
          </Link>
        </View>
      </View>

      <FlatList
        data={visibleDocs}
        keyExtractor={(item) => item.id}
        renderItem={renderDoc}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {query ? 'No matching PDFs.' : 'Your library is empty.'}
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
        contentContainerStyle={styles.listContent}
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
    paddingHorizontal: theme.spacing.page,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  pageTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '400',
  },
  headerBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerContent: {
    padding: theme.spacing.page,
    gap: 12,
  },
  goalCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 12,
  },
  goalTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    letterSpacing: 0.4,
    fontWeight: '500',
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
    height: 3,
    borderRadius: 2,
    backgroundColor: theme.colors.outlineVariant,
  },
  segmentActive: {
    backgroundColor: theme.colors.primary,
  },
  statsStrip: {
    flexDirection: 'row',
    paddingTop: 10,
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
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 11,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.full,
    paddingHorizontal: 14,
    paddingVertical: 9,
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
    gap: 6,
  },
  sortChip: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.full,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  sortChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  sortText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  sortTextActive: {
    color: theme.colors.onPrimary,
  },
  listContent: {
    paddingBottom: 24,
  },
  docCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: theme.spacing.page,
    marginBottom: 10,
    padding: 14,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    gap: 12,
  },
  docMain: {
    flex: 1,
    gap: 6,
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
    height: 2,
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
    gap: 6,
  },
  btnOutlineSm: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: theme.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  btnOutlineSmText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  btnPrimarySm: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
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
    paddingHorizontal: theme.spacing.page,
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
  emptyText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
  },
}));
