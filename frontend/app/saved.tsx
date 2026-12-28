import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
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
import { glassSurface } from '../src/ui/glass';
import { GlassHeader } from '../src/ui/GlassHeader';
import { Icon } from '../src/ui/Icon';
import { ToastBanner } from '../src/ui/ReaderSheets';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { resolveEffectiveDark } from '../src/ui/themeUtils';
import { exportMarkdownFile } from '../src/utils/exportMarkdown';
import { formatSavedMarkdown, type MarkdownExportEntry } from '../src/utils/formatMarkdown';
import { shareQuoteText } from '../src/utils/shareQuote';

type SavedTab = 'liked' | 'bookmarks' | 'notes';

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
  { id: 'liked', label: 'Highlights' },
  { id: 'bookmarks', label: 'Bookmarks' },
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
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSeqRef = useRef(0);
  const savedRevision = useSelector(uiState$.savedRevision);
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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
      showToast(status);
    } catch {
      showToast('Could not export Markdown');
    } finally {
      setIsExporting(false);
    }
  }, [showToast]);

  const handleCopyRow = useCallback(
    async (item: SavedRow) => {
      const text = [item.heading, item.snippet]
        .filter(Boolean)
        .join('\n\n')
        .concat(`\n— ${item.docTitle}, p.${item.sourcePageIndex + 1}`);
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          showToast('Copied passage');
          return;
        } catch {
          // Fall through to share helper.
        }
      }
      const status = await shareQuoteText(text, item.docTitle);
      showToast(status);
    },
    [showToast],
  );

  const loadSaved = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
    const [feedItems, bms, hls, notes] = await Promise.all([
      scrollRepository.listAllFeedSlides(),
      scrollRepository.listBookmarks(),
      scrollRepository.listHighlights(),
      scrollRepository.listNotes(),
    ]);
    if (seq !== loadSeqRef.current) return;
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
    } catch {
      if (seq === loadSeqRef.current) showToast('Could not load saved items');
    }
  }, [showToast, tab]);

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

  const openRow = useCallback(
    (item: SavedRow) => {
      router.push({
        pathname: '/reader/[id]',
        params: { id: item.documentId, slide: String(item.slideIndex) },
      });
    },
    [router],
  );

  const renderRow = useCallback(
    ({ item }: { item: SavedRow }) => (
      <View
        style={[
          styles.card,
          tab !== 'bookmarks' && styles.cardQuoted,
          numCols > 1 && styles.cardGrid,
          glassSurface(isDark, 'subtle'),
        ]}
      >
        <Pressable onPress={() => openRow(item)} style={styles.cardBody}>
          <View style={styles.cardMetaRow}>
            <Text style={styles.cardDoc} numberOfLines={1}>
              {item.docTitle.replace(/\.pdf$/i, '')}
            </Text>
            <Text style={styles.cardPage}>
              P.{item.sourcePageIndex + 1} · #{item.slideIndex + 1}
            </Text>
          </View>
          <Text style={styles.cardHeading} numberOfLines={2}>
            {item.heading}
          </Text>
          {item.snippet ? (
            <View style={[styles.snippetWrap, tab === 'liked' && styles.highlightWash]}>
              <Text style={styles.cardSnippet} numberOfLines={4}>
                {item.snippet}
              </Text>
            </View>
          ) : null}
        </Pressable>

        <View style={styles.cardActions}>
          <Pressable
            onPress={() => openRow(item)}
            style={({ hovered }) => [styles.actionLink, hovered && styles.actionHover]}
          >
            <Text style={styles.actionLinkText}>Open Section</Text>
            <Icon name="arrowRight" size={13} color={theme.colors.text} />
          </Pressable>
          <Pressable
            onPress={() => void handleCopyRow(item)}
            style={({ hovered }) => [styles.copyBtn, hovered && styles.actionHover]}
            accessibilityLabel="Copy passage"
          >
            <Icon name="copy" size={14} color={theme.colors.textSecondary} />
          </Pressable>
        </View>
      </View>
    ),
    [handleCopyRow, isDark, numCols, openRow, tab, theme.colors.text, theme.colors.textSecondary],
  );

  const placeholderLabel =
    tab === 'liked'
      ? 'Search highlights'
      : tab === 'bookmarks'
        ? 'Search bookmarks'
        : 'Search notes';

  return (
    <ResponsiveShell activeNav="saved" variant="workspace">
      <GlassHeader
        title="Saved"
        isWide={isWide}
        right={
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
              {isExporting ? 'Exporting…' : 'Export .md'}
            </Text>
          </Pressable>
        }
      />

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
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.searchRow, numCols > 1 && styles.searchRowWide]}>
          <Icon name="search" size={16} color={theme.colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={placeholderLabel}
            placeholderTextColor={theme.colors.textMuted}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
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
          <View style={[styles.emptyWrap, numCols > 1 && styles.emptyWrapGrid, isWide && styles.emptyWrapWide]}>
            <View style={[styles.emptyCard, glassSurface(isDark, 'card')]}>
              <View style={styles.emptyIcon}>
                <Icon
                  name={tab === 'liked' ? 'spark' : tab === 'bookmarks' ? 'bookmark' : 'quote'}
                  size={20}
                  color={theme.colors.text}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {query.trim()
                  ? tab === 'bookmarks'
                    ? 'No matching bookmarks'
                    : tab === 'liked'
                      ? 'No matching highlights'
                      : 'No matching notes'
                  : tab === 'bookmarks'
                    ? 'No bookmarks yet'
                    : tab === 'liked'
                      ? 'No highlights yet'
                      : 'No notes yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {query.trim()
                  ? 'Try another keyword or clear your search filter.'
                  : tab === 'bookmarks'
                    ? 'Double-tap any section or tap Save on the Reader action rail.'
                    : tab === 'liked'
                      ? 'Tap Highlight on passages you want to revisit.'
                      : 'Tap Notes on any section to capture thoughts in your own words.'}
              </Text>
              {query.trim() ? (
                <Pressable onPress={() => setQuery('')} style={styles.clearBtn}>
                  <Text style={styles.clearBtnText}>Clear search</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        }
        contentContainerStyle={[
          styles.listContent,
          numCols === 1 && styles.listSingleCol,
        ]}
      />

      <ToastBanner message={toastMsg} />
      <BottomNav active="saved" />
    </ResponsiveShell>
  );
}

const styles = StyleSheet.create((theme) => ({
  exportBtn: {
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  exportBtnHover: {
    backgroundColor: theme.colors.glassCardStrong,
    borderColor: theme.colors.glassBorderStrong,
  },
  exportBtnText: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  controls: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    gap: 12,
  },
  controlsWide: {
    paddingHorizontal: 32,
    paddingTop: 22,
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
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
  },
  tabRowWide: {
    width: 320,
  },
  tabChip: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 7,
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
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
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
    paddingHorizontal: 20,
    gap: 12,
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
  card: {
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    gap: 12,
    justifyContent: 'space-between',
  },
  cardQuoted: {
    borderLeftWidth: 4,
    borderLeftColor: theme.colors.primary,
  },
  cardGrid: {
    flex: 1,
    maxWidth: '49%',
  },
  cardBody: {
    gap: 8,
  },
  cardMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    alignItems: 'center',
  },
  cardDoc: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.textMuted,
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
  snippetWrap: {
    borderRadius: 10,
  },
  highlightWash: {
    backgroundColor: theme.colors.glassHighlight,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  cardSnippet: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
  },
  actionLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 8,
  },
  actionHover: {
    backgroundColor: theme.colors.surfaceVariant,
  },
  actionLinkText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text,
  },
  copyBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyWrap: { paddingHorizontal: 0, paddingTop: 12 },
  emptyWrapGrid: { paddingHorizontal: 20 },
  emptyWrapWide: { paddingHorizontal: 32 },
  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 24,
    lineHeight: 28,
    textAlign: 'center',
  },
  clearBtn: {
    marginTop: 4,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  clearBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 360,
  },
}));