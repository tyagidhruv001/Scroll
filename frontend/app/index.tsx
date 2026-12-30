import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { DocumentMeta, Slide } from '@scroll/contracts';
import { buildSampleLibrary } from '../src/content/sampleDeck';
import type { DocumentRevision } from '../src/reader/pagination/paginationEngine';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import type { FeedSlideItem } from '../src/storage/types';
import { BottomNav } from '../src/ui/BottomNav';
import { glassSurface } from '../src/ui/glass';
import { GlassHeader } from '../src/ui/GlassHeader';
import { Icon } from '../src/ui/Icon';
import { ReelFeed } from '../src/ui/ReelFeed';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { resolveEffectiveDark } from '../src/ui/themeUtils';

export default function ReelsScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const isWide = width >= 720;

  const [activeDoc, setActiveDoc] = useState<DocumentMeta | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);

  const libraryRevision = useSelector(uiState$.libraryRevision);
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const pendingProgressRef = useRef<{
    documentId: string;
    slideIndex: number;
    pageIndex: number;
  } | null>(null);

  const loadFeed = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const docs = await scrollRepository.listDocuments();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      const readyDoc = docs.find((d) => d.status === 'ready' && d.slideCount > 0) ?? null;
      if (!readyDoc) {
        setActiveDoc(null);
        setSlides([]);
        setLoadError(null);
        return;
      }
      const docSlides = await scrollRepository.getSlides(readyDoc.id);
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (docSlides.length === 0) {
        setActiveDoc(null);
        setSlides([]);
        setLoadError(null);
        return;
      }
      setActiveDoc(readyDoc);
      setSlides(docSlides);
      setLoadError(null);
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Could not read local storage.');
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoaded(true);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadFeed();
      return () => {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        const pending = pendingProgressRef.current;
        if (pending) {
          pendingProgressRef.current = null;
          void scrollRepository
            .saveReadingProgress(pending.documentId, pending.slideIndex, pending.pageIndex)
            .catch(() => undefined);
        }
      };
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
      for (const { doc, slides: seedSlides } of decks) {
        await scrollRepository.upsertDocument(doc);
        await scrollRepository.replaceSlides(doc.id, seedSlides);
      }
      uiState$.libraryRevision.set((prev) => prev + 1);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load starter decks.');
    } finally {
      setIsSeeding(false);
    }
  }, [isSeeding]);

  const items = useMemo<FeedSlideItem[]>(() => {
    if (!activeDoc) return [];
    return slides.map((s, idx) => ({
      slide: s,
      docTitle: activeDoc.title,
      docPageCount: activeDoc.pageCount,
      slideIndexInDoc: idx,
      docSlideCount: slides.length,
    }));
  }, [activeDoc, slides]);

  const documentRevision = useMemo<DocumentRevision | undefined>(() => {
    if (!activeDoc) return undefined;
    return {
      contentRevision: activeDoc.contentRevision,
      extractionVersion: activeDoc.extractionVersion,
      layoutVersion: activeDoc.layoutVersion,
    };
  }, [activeDoc]);

  const initialIndex = activeDoc
    ? Math.max(0, Math.min(Math.max(0, slides.length - 1), activeDoc.lastSlideIndex))
    : 0;

  const handleSettled = useCallback(
    (item: FeedSlideItem, flatIndex: number) => {
      if (!activeDoc) return;
      pendingProgressRef.current = {
        documentId: activeDoc.id,
        slideIndex: flatIndex,
        pageIndex: item.slide.anchor.sourcePageIndex,
      };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        const pending = pendingProgressRef.current;
        pendingProgressRef.current = null;
        if (!pending) return;
        void scrollRepository
          .saveReadingProgress(pending.documentId, pending.slideIndex, pending.pageIndex)
          .catch(() => undefined);
      }, 200);
    },
    [activeDoc],
  );

  return (
    <ResponsiveShell activeNav="reels" variant="stage">
      <View style={styles.body}>
        {!loaded ? (
          <View style={styles.center}>
            <View style={[styles.statusCard, glassSurface(isDark, 'card')]}>
              <Text style={styles.statusBody}>Loading local library…</Text>
            </View>
          </View>
        ) : loadError ? (
          <View style={styles.center}>
            <View style={[styles.statusCard, glassSurface(isDark, 'card')]}>
              <Text style={styles.statusTitle}>Storage unavailable</Text>
              <Text style={styles.statusBody}>{loadError}</Text>
              <Pressable onPress={() => void loadFeed()} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Retry</Text>
              </Pressable>
            </View>
          </View>
        ) : !activeDoc || items.length === 0 ? (
          <View style={styles.homeWrap}>
            <GlassHeader title="Scroll" isWide={isWide} />
            <ScrollView contentContainerStyle={styles.homeScroll} showsVerticalScrollIndicator={false}>
              <View style={[styles.heroCard, glassSurface(isDark, 'card')]}>
                <View style={styles.kickerPill}>
                  <Icon name="offline" size={13} color={theme.colors.text} />
                  <Text style={styles.kickerText}>Local-first PDF reader</Text>
                </View>

                <Text style={styles.heroTitle}>
                  Upload a PDF. Let Scroll transform it. Just scroll and read.
                </Text>
                <Text style={styles.heroBody}>
                  Multi-column papers, books, and notes are reconstructed on your device into calm vertical slides ready offline.
                </Text>

                <View style={styles.ctaRow}>
                  <Pressable
                    onPress={() => router.push('/convert')}
                    style={({ hovered }) => [styles.primaryBtn, hovered && styles.primaryBtnHover]}
                  >
                    <Icon name="convert" size={16} color={theme.colors.onPrimary} />
                    <Text style={styles.primaryBtnText}>Upload a PDF</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => void handleLoadStarter()}
                    disabled={isSeeding}
                    style={({ hovered }) => [styles.secondaryBtn, hovered && styles.secondaryBtnHover]}
                  >
                    <Icon name="library" size={16} color={theme.colors.text} />
                    <Text style={styles.secondaryBtnText}>
                      {isSeeding ? 'Loading…' : 'Try Sample Paper'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.capGrid}>
                <CapabilityCard
                  icon="reels"
                  title="Structured reading"
                  detail="Preserves headings, paragraphs, lists, quotes, tables, and equations."
                  isDark={isDark}
                  iconColor={theme.colors.text}
                />
                <CapabilityCard
                  icon="pdf"
                  title="Source-linked pages"
                  detail="Jump back to any original PDF page from the folio chip on every slide."
                  isDark={isDark}
                  iconColor={theme.colors.text}
                />
                <CapabilityCard
                  icon="offline"
                  title="Private & offline"
                  detail="Zero mandatory cloud uploads. Documents stay inside your browser storage."
                  isDark={isDark}
                  iconColor={theme.colors.text}
                />
              </View>
            </ScrollView>
          </View>
        ) : (
          <ReelFeed
            key={activeDoc.id}
            items={items}
            documentRevision={documentRevision}
            initialIndex={initialIndex}
            activeTitle={activeDoc.title}
            activeSubtitle="Now reading"
            onAddPdf={() => router.push('/convert')}
            onSlideSettled={handleSettled}
          />
        )}
      </View>

      <BottomNav active="reels" />
    </ResponsiveShell>
  );
}

function CapabilityCard({
  icon,
  title,
  detail,
  isDark,
  iconColor,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  title: string;
  detail: string;
  isDark: boolean;
  iconColor: string;
}) {
  return (
    <View style={[styles.capCard, glassSurface(isDark, 'card')]}>
      <View style={styles.capIcon}>
        <Icon name={icon} size={18} color={iconColor} />
      </View>
      <View style={styles.capText}>
        <Text style={styles.capTitle}>{title}</Text>
        <Text style={styles.capDetail}>{detail}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  homeWrap: {
    flex: 1,
  },
  homeScroll: {
    padding: 20,
    paddingBottom: 36,
    gap: 16,
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 24,
    gap: 16,
  },
  kickerPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
  },
  kickerText: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  heroTitle: {
    fontFamily: theme.fonts.display,
    fontSize: 34,
    lineHeight: 39,
    color: theme.colors.text,
    letterSpacing: -0.4,
  },
  heroBody: {
    fontFamily: theme.fonts.body,
    fontSize: 15,
    lineHeight: 23,
    color: theme.colors.textSecondary,
  },
  ctaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingTop: 4,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  primaryBtnHover: {
    opacity: 0.88,
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  secondaryBtnHover: {
    backgroundColor: theme.colors.glassCardStrong,
  },
  secondaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  capGrid: {
    gap: 10,
  },
  capCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 16,
  },
  capIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  capText: {
    flex: 1,
    gap: 3,
  },
  capTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.text,
  },
  capDetail: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.textSecondary,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  statusCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    padding: 24,
    alignItems: 'center',
    gap: 14,
  },
  statusTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
    textAlign: 'center',
  },
  statusBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
}));