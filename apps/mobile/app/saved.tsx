import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';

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

  const [tab, setTab] = useState<SavedTab>('bookmarks');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<SavedRow[]>([]);
  const savedRevision = useSelector(uiState$.savedRevision);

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
            snippet: item?.slide.takeaway ?? item?.slide.summary ?? item?.slide.body ?? '',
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
            snippet: item?.slide.takeaway ?? item?.slide.summary ?? item?.slide.body ?? '',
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
        style={styles.card}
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
    [router],
  );

  return (
    <ResponsiveShell maxWidth={420}>
      <View style={styles.header}>
        <Text style={styles.subLabel}>Distilled Deck</Text>
        <Text style={styles.title}>Saved</Text>
      </View>

      <View style={styles.controls}>
        <View style={styles.tabRow}>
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

        <View style={styles.searchRow}>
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
                  : 'Tap Note on the right rail to capture a takeaway.'}
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
      />

      <BottomNav active="saved" />
    </ResponsiveShell>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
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
  title: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '400',
  },
  controls: {
    padding: theme.spacing.page,
    gap: 12,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tabChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.full,
    paddingVertical: 8,
    alignItems: 'center',
  },
  tabChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  tabText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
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
  listContent: {
    paddingBottom: 24,
  },
  card: {
    marginHorizontal: theme.spacing.page,
    marginBottom: 10,
    padding: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    gap: 6,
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
