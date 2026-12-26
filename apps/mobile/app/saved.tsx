import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { ToastBanner } from '../src/ui/ReaderSheets';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { exportMarkdownFile } from '../src/utils/exportMarkdown';
import { formatSavedMarkdown, type MarkdownExportEntry } from '../src/utils/formatMarkdown';

type SavedTab = 'bookmarks' | 'liked' | 'notes';

interface SavedRow {
  id: string;
  documentId: string;
  slideIndex: number;
  sourcePageIndex: number;
  docTitle: string;
  heading: string;
  snippet: string;
}

const TABS: readonly { id: SavedTab; label: string }[] = [
  { id: 'bookmarks', label: 'Saved' },
  { id: 'liked', label: 'Liked' },
  { id: 'notes', label: 'Notes' },
];

export default function SavedScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const isWide = width >= 960;
  const numCols = width >= 720 ? 2 : 1;

  const [tab, setTab] = useState<SavedTab>('bookmarks');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<SavedRow[]>([]);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedRevision = useSelector(uiState$.savedRevision);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
    };
  }, []);

  const handleExportMarkdown = useCallback(async () => {
    setIsExporting(true);
    try {
      const [feedItems, bms, hls, notes] = await Promise.all([
        scrollRepository.listAllFeedSlides(),
        scrollRepository.listBookmarks(),
        scrollRepository.listHighlights(),
        scrollRepository.listNotes(),
      ]);
      const slideMap = new Map<string, FeedSlideItem>(
        feedItems.map((i) => [i.slide.id, i]),
      );
      const merged = new Map<
        string,
        {
          docTitle: string;
          sourcePageIndex: number;
          slideIndex: number;
          heading: string;
          quote?: string;
          note?: string;
          tags: ('Saved' | 'Liked' | 'Note')[];
        }
      >();
      const ensure = (
        slideId: string,
        slideIndex: number,
        sourcePageIndex: number,
      ) => {
        let entry = merged.get(slideId);
        if (!entry) {
          const item = slideMap.get(slideId);
          entry = {
            docTitle: item?.docTitle ?? 'Document',
            sourcePageIndex,
            slideIndex,
            heading: item?.slide.heading ?? `Slide ${slideIndex + 1}`,
            quote: item?.slide.body ?? item?.slide.summary ?? item?.slide.takeaway,
            tags: [],
          };
          merged.set(slideId, entry);
        }
        return entry;
      };
      for (const bm of bms) {
        ensure(bm.slideId, bm.slideIndex, bm.sourcePageIndex).tags.push('Saved');
      }
      for (const hl of hls) {
        ensure(hl.slideId, hl.slideIndex, hl.sourcePageIndex).tags.push('Liked');
      }
      for (const n of notes) {
        const entry = ensure(n.slideId, n.slideIndex, n.sourcePageIndex);
        entry.note = n.body;
        entry.tags.push('Note');
      }

      const entries: MarkdownExportEntry[] = Array.from(merged.values());
      const today = new Date().toISOString().slice(0, 10);
      const md = formatSavedMarkdown(entries, today);
      const status = await exportMarkdownFile(md, `scroll-notes-${today}.md`);
      setExportMsg(status);
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
      exportTimerRef.current = setTimeout(() => setExportMsg(null), 2000);
    } finally {
      setIsExporting(false);
    }
  }, []);

  const loadSaved = useCallback(async () => {
    const [feedItems, bms, hls, notes] = await Promise.all([
      scrollRepository.listAllFeedSlides(),
      scrollRepository.listBookmarks(),
      scrollRepository.listHighlights(),
      scrollRepository.listNotes(),
    ]);
    const slideMap = new Map<string, FeedSlideItem>(
      feedItems.map((i) => [i.slide.id, i]),
    );

    if (tab === 'bookmarks') {
      setRows(
        bms.map((bm) => {
          const item = slideMap.get(bm.slideId);
          return {
            id: bm.id,
            documentId: bm.documentId,
            slideIndex: bm.slideIndex,
            sourcePageIndex: bm.sourcePageIndex,
            docTitle: item?.docTitle ?? 'Document',
            heading: item?.slide.heading ?? `Slide ${bm.slideIndex + 1}`,
            snippet: item?.slide.body ?? item?.slide.summary ?? item?.slide.takeaway ?? '',
          };
        }),
      );
      return;
    }

    if (tab === 'liked') {
      setRows(
        hls.map((hl) => {
          const item = slideMap.get(hl.slideId);
          return {
            id: hl.id,
            documentId: hl.documentId,
            slideIndex: hl.slideIndex,
            sourcePageIndex: hl.sourcePageIndex,
            docTitle: item?.docTitle ?? 'Document',
            heading: item?.slide.heading ?? `Slide ${hl.slideIndex + 1}`,
            snippet: item?.slide.body ?? item?.slide.summary ?? item?.slide.takeaway ?? '',
          };
        }),
      );
      return;
    }

    setRows(
      notes.map((n) => {
        const item = slideMap.get(n.slideId);
        return {
          id: n.id,
          documentId: n.documentId,
          slideIndex: n.slideIndex,
          sourcePageIndex: n.sourcePageIndex,
          docTitle: item?.docTitle ?? 'Document',
          heading: item?.slide.heading ?? `Slide ${n.slideIndex + 1}`,
          snippet: n.body,
        };
      }),
    );
  }, [tab]);

  useFocusEffect(
    useCallback(() => {
      void loadSaved();
    }, [loadSaved]),
  );

  useEffect(() => {
    void loadSaved();
  }, [savedRevision, loadSaved]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.heading.toLowerCase().includes(q) ||
        r.snippet.toLowerCase().includes(q) ||
        r.docTitle.toLowerCase().includes(q),
    );
  }, [query, rows]);

  const renderRow = useCallback(
    ({ item }: { item: SavedRow }) => (
      <Pressable
        onPress={() =>
          router.push({
            pathname: '/reader/[id]',
            params: { id: item.documentId, slide: String(item.slideIndex) },
          })
        }
        style={({ hovered }) => [
          styles.card,
          numCols > 1 && styles.cardGrid,
          hovered && styles.cardHover,
        ]}
      >
        <View style={styles.cardMetaRow}>
          <Text style={styles.cardDoc} numberOfLines={1}>
            {item.docTitle}
          </Text>
          <Text style={styles.cardPage}>
            P. {item.sourcePageIndex + 1} · #{item.slideIndex + 1}
          </Text>
        </View>
        <Text style={styles.cardHeading} numberOfLines={2}>
          {item.heading}
        </Text>
        {item.snippet ? (
          <Text style={styles.cardSnippet} numberOfLines={3}>
            {item.snippet}
          </Text>
        ) : null}
      </Pressable>
    ),
    [numCols, router],
  );

  return (
    <ResponsiveShell activeNav="saved" variant="workspace">
      <View style={[styles.header, isWide && styles.headerWide]}>
        <View>
          <Text style={styles.subLabel}>Distilled deck</Text>
          <Text style={styles.title}>Saved</Text>
        </View>
        <Pressable
          onPress={() => void handleExportMarkdown()}
          disabled={isExporting}
          style={({ hovered }) => [
            styles.exportBtn,
            hovered && styles.exportBtnHover,
          ]}
          accessibilityLabel="Export saved highlights and notes as Markdown"
        >
          <Text style={styles.exportBtnText}>
            {isExporting ? 'Exporting' : 'Export .md'}
          </Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.controls,
          isWide && styles.controlsWide,
          numCols > 1 && styles.controlsRow,
        ]}
      >
        <View style={[styles.tabRow, numCols > 1 && styles.tabRowWide]}>
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => setTab(t.id)}
                style={[styles.tabChip, active && styles.tabChipActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.searchRow, numCols > 1 && styles.searchRowWide]}>
          <Icon name="search" size={16} color={theme.colors.textSecondary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={`Search ${tab}`}
            placeholderTextColor={theme.colors.textSecondary}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
              <Icon name="close" size={14} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        key={`saved-cols-${numCols}`}
        numColumns={numCols}
        columnWrapperStyle={
          numCols > 1
            ? [styles.gridRow, isWide && styles.gridRowWide]
            : undefined
        }
        data={filtered}
        keyExtractor={(item) => item.id}
        renderItem={renderRow}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>
              {tab === 'bookmarks'
                ? 'Nothing saved yet'
                : tab === 'liked'
                  ? 'No liked slides yet'
                  : 'No notes yet'}
            </Text>
            <Text style={styles.emptyBody}>
              {tab === 'bookmarks'
                ? 'Double-tap any slide or press Save on the right rail.'
                : tab === 'liked'
                  ? 'Tap the Heart button on insightful slides to collect them.'
                  : 'Tap Note on the right rail to capture a note.'}
            </Text>
          </View>
        }
        contentContainerStyle={[
          styles.listContent,
          numCols === 1 && styles.listSingleCol,
        ]}
      />

      <ToastBanner message={exportMsg} />
      <BottomNav active="saved" />
    </ResponsiveShell>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  headerWide: {
    paddingHorizontal: 32,
  },
  exportBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  exportBtnHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  exportBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.textSecondary,
    fontWeight: '400',
  },
  title: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
  },
  controls: {
    padding: 16,
    gap: 12,
  },
  controlsWide: {
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 16,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
  },
  tabRowWide: {
    width: 300,
  },
  tabChip: {
    flex: 1,
    borderRadius: 6,
    paddingVertical: 6,
    alignItems: 'center',
  },
  tabChipActive: {
    backgroundColor: theme.colors.primary,
  },
  tabText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    fontWeight: '500',
  },
  tabTextActive: {
    color: theme.colors.onPrimary,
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
    maxWidth: 420,
  },
  searchInput: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    padding: 0,
  },
  listContent: {
    paddingBottom: 32,
  },
  listSingleCol: {
    paddingHorizontal: 16,
    gap: 12,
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
  card: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    gap: 8,
  },
  cardGrid: {
    flex: 1,
  },
  cardHover: {
    borderColor: theme.colors.outline,
    backgroundColor: theme.colors.surfaceVariant,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardDoc: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  cardPage: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  cardHeading: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 22,
    lineHeight: 26,
  },
  cardSnippet: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  empty: {
    paddingHorizontal: 24,
    paddingVertical: 48,
    gap: 8,
  },
  emptyTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
  },
  emptyBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
}));
