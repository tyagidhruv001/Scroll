import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet } from 'react-native-unistyles';
import type { DocumentMeta, Slide } from '@scroll/contracts';
import type { DocumentRevision } from '../../src/reader/pagination/paginationEngine';
import { uiState$ } from '../../src/state/uiState';
import { scrollRepository } from '../../src/storage/repository';
import type { FeedSlideItem } from '../../src/storage/types';
import { glassSurface } from '../../src/ui/glass';
import { ReelFeed } from '../../src/ui/ReelFeed';
import { ResponsiveShell } from '../../src/ui/ResponsiveShell';
import { resolveEffectiveDark } from '../../src/ui/themeUtils';

type ReaderLoadState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'parsing'; doc: DocumentMeta }
  | { kind: 'failed'; doc: DocumentMeta }
  | { kind: 'incomplete'; doc: DocumentMeta }
  | { kind: 'storage_error'; message: string }
  | { kind: 'ready'; doc: DocumentMeta; slides: Slide[] };

export default function ReaderScreen() {
  const { id, slide: slideParam } = useLocalSearchParams<{
    id: string;
    slide?: string;
  }>();
  const router = useRouter();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const [loadState, setLoadState] = useState<ReaderLoadState>({ kind: 'loading' });
  const [reloadSeq, setReloadSeq] = useState(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<{
    documentId: string;
    slideIndex: number;
    pageIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!id) {
      setLoadState({ kind: 'missing' });
      return;
    }
    let cancelled = false;
    setLoadState({ kind: 'loading' });

    Promise.all([
      scrollRepository.getDocument(id),
      scrollRepository.getSlides(id),
    ])
      .then(([loadedDoc, loadedSlides]) => {
        if (cancelled) return;
        if (!loadedDoc) {
          setLoadState({ kind: 'missing' });
          return;
        }
        if (loadedDoc.status === 'parsing') {
          setLoadState({ kind: 'parsing', doc: loadedDoc });
          return;
        }
        if (loadedDoc.status === 'error') {
          setLoadState({ kind: 'failed', doc: loadedDoc });
          return;
        }
        if (loadedSlides.length === 0) {
          setLoadState({ kind: 'incomplete', doc: loadedDoc });
          return;
        }
        setLoadState({ kind: 'ready', doc: loadedDoc, slides: loadedSlides });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadState({
          kind: 'storage_error',
          message:
            err instanceof Error
              ? err.message
              : 'Could not read local document storage.',
        });
      });

    return () => {
      cancelled = true;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingProgressRef.current;
      if (pending) {
        pendingProgressRef.current = null;
        void scrollRepository
          .saveReadingProgress(
            pending.documentId,
            pending.slideIndex,
            pending.pageIndex,
          )
          .catch(() => undefined);
      }
    };
  }, [id, reloadSeq]);

  const doc = loadState.kind === 'ready' ? loadState.doc : null;
  const slides = loadState.kind === 'ready' ? loadState.slides : [];

  const documentRevision = useMemo<DocumentRevision | undefined>(() => {
    if (!doc) return undefined;
    return {
      contentRevision: doc.contentRevision,
      extractionVersion: doc.extractionVersion,
      layoutVersion: doc.layoutVersion,
    };
  }, [doc]);

  const items = useMemo<FeedSlideItem[]>(() => {
    if (!doc) return [];
    return slides.map((s, idx) => ({
      slide: s,
      docTitle: doc.title,
      docPageCount: doc.pageCount,
      slideIndexInDoc: idx,
      docSlideCount: slides.length,
    }));
  }, [doc, slides]);

  const initialIndex = useMemo(() => {
    if (slides.length === 0) return 0;
    const requested = slideParam ? Number.parseInt(slideParam, 10) : Number.NaN;
    if (Number.isFinite(requested) && requested >= 0) {
      return Math.min(slides.length - 1, requested);
    }
    return doc ? Math.max(0, Math.min(slides.length - 1, doc.lastSlideIndex)) : 0;
  }, [doc, slideParam, slides.length]);

  const handleSettled = useCallback(
    (item: FeedSlideItem, flatIndex: number) => {
      if (!doc) return;
      pendingProgressRef.current = {
        documentId: doc.id,
        slideIndex: flatIndex,
        pageIndex: item.slide.anchor.sourcePageIndex,
      };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        const pending = pendingProgressRef.current;
        pendingProgressRef.current = null;
        if (!pending) return;
        void scrollRepository
          .saveReadingProgress(
            pending.documentId,
            pending.slideIndex,
            pending.pageIndex,
          )
          .catch(() => undefined);
      }, 200);
    },
    [doc],
  );

  const goLibrary = () => router.replace('/library');
  const retryLoad = () => setReloadSeq((n) => n + 1);

  return (
    <ResponsiveShell activeNav="reels" variant="stage">
      {loadState.kind === 'loading' ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.status}>Loading document…</Text>
          </View>
        </View>
      ) : loadState.kind === 'parsing' ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.cardTitle}>Still converting</Text>
            <Text style={styles.status}>
              “{loadState.doc.title}” is still being processed locally.
            </Text>
            <View style={styles.actions}>
              <Pressable onPress={retryLoad} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Refresh</Text>
              </Pressable>
              <Pressable onPress={goLibrary} style={styles.backBtn}>
                <Text style={styles.backBtnText}>Back to Library</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : loadState.kind === 'failed' ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.cardTitle}>Conversion failed</Text>
            <Text style={styles.status}>
              {loadState.doc.errorMessage || 'Document conversion failed.'}
            </Text>
            <Pressable onPress={goLibrary} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Back to Library</Text>
            </Pressable>
          </View>
        </View>
      ) : loadState.kind === 'incomplete' ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.cardTitle}>No slides ready</Text>
            <Text style={styles.status}>
              No published slides found for this document. Re-convert from Library.
            </Text>
            <Pressable onPress={goLibrary} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Back to Library</Text>
            </Pressable>
          </View>
        </View>
      ) : loadState.kind === 'storage_error' ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.cardTitle}>Storage error</Text>
            <Text style={styles.status}>{loadState.message}</Text>
            <View style={styles.actions}>
              <Pressable onPress={retryLoad} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Retry</Text>
              </Pressable>
              <Pressable onPress={goLibrary} style={styles.backBtn}>
                <Text style={styles.backBtnText}>Back to Library</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : loadState.kind === 'missing' || !doc ? (
        <View style={styles.centered}>
          <View style={[styles.card, glassSurface(isDark, 'card')]}>
            <Text style={styles.cardTitle}>Document not found</Text>
            <Text style={styles.status}>
              It may have been removed from local storage.
            </Text>
            <Pressable onPress={goLibrary} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Back to Library</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <ReelFeed
          key={`${doc.id}-${initialIndex}`}
          items={items}
          documentRevision={documentRevision}
          initialIndex={initialIndex}
          activeTitle={doc.title}
          activeSubtitle="Reading PDF"
          onBack={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              goLibrary();
            }
          }}
          onAddPdf={() => router.push('/convert')}
          onSlideSettled={handleSettled}
        />
      )}
    </ResponsiveShell>
  );
}

const styles = StyleSheet.create((theme) => ({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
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
  cardTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
  },
  status: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  primaryBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  backBtn: {
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.full,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  backBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
}));