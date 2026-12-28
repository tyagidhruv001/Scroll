import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet } from 'react-native-unistyles';
import { buildSampleLibrary } from '../src/content/sampleDeck';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { ReelFeed } from '../src/ui/ReelFeed';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';

export default function ReelsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<FeedSlideItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);

  const libraryRevision = useSelector(uiState$.libraryRevision);

  const loadFeed = useCallback(async () => {
    try {
      const slides = await scrollRepository.listAllFeedSlides();
      setItems(slides);
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Could not read local storage.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadFeed();
    }, [loadFeed]),
  );

  useEffect(() => {
    void loadFeed();
  }, [libraryRevision, loadFeed]);

  const handleLoadStarter = useCallback(async () => {
    if (isSeeding) return;
    setIsSeeding(true);
    try {
      const decks = buildSampleLibrary();
      for (const { doc, slides } of decks) {
        await scrollRepository.upsertDocument(doc);
        await scrollRepository.replaceSlides(doc.id, slides);
      }
      uiState$.libraryRevision.set((prev) => prev + 1);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load starter decks.');
    } finally {
      setIsSeeding(false);
    }
  }, [isSeeding]);

  return (
    <ResponsiveShell activeNav="reels" variant="stage">
      <View style={styles.body}>
        {!loaded ? (
          <View style={styles.empty}>
            <Text style={styles.emptyBody}>Loading…</Text>
          </View>
        ) : loadError ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Storage unavailable</Text>
            <Text style={styles.emptyBody}>{loadError}</Text>
            <Pressable onPress={() => void loadFeed()} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Retry</Text>
            </Pressable>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No PDF scrolls yet</Text>
            <Text style={styles.emptyBody}>
              Convert a local PDF into vertical slides or load the three starter
              editorial decks.
            </Text>
            <View style={styles.emptyActions}>
              <Pressable
                onPress={() => router.push('/convert')}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>Convert a PDF</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleLoadStarter()}
                disabled={isSeeding}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>
                  {isSeeding ? 'Loading…' : 'Load starter decks'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <ReelFeed
            items={items}
            activeTitle={items[0]?.docTitle ?? 'Scroll'}
            activeSubtitle="Active PDF"
            onAddPdf={() => router.push('/convert')}
          />
        )}
      </View>

      <BottomNav active="reels" />
    </ResponsiveShell>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    flex: 1,
  },
  empty: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.lg,
    gap: 14,
  },
  emptyTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
  },
  emptyBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 15,
    lineHeight: 22,
  },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
  },
  primaryBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.full,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  secondaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
}));
