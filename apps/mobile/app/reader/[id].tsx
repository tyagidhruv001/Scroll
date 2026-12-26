import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native-unistyles';
import type { DocumentMeta, Slide } from '@scroll/contracts';
import { scrollRepository } from '../../src/storage/repository';
import type { FeedSlideItem } from '../../src/storage/types';
import { ReelFeed } from '../../src/ui/ReelFeed';
import { ResponsiveShell } from '../../src/ui/ResponsiveShell';

export default function ReaderScreen() {
  const { id, slide: slideParam } = useLocalSearchParams<{
    id: string;
    slide?: string;
  }>();
  const router = useRouter();

  const [doc, setDoc] = useState<DocumentMeta | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [loading, setLoading] = useState(true);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    Promise.all([
      scrollRepository.getDocument(id),
      scrollRepository.getSlides(id),
    ])
      .then(([loadedDoc, loadedSlides]) => {
        if (cancelled) return;
        setDoc(loadedDoc);
        setSlides(loadedSlides);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [id]);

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
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void scrollRepository.saveReadingProgress(
          doc.id,
          flatIndex,
          item.slide.anchor.sourcePageIndex,
        );
      }, 200);
    },
    [doc],
  );

  return (
    <ResponsiveShell activeNav="reels" variant="stage">
      {loading ? (
        <View style={styles.centered}>
          <Text style={styles.status}>Loading…</Text>
        </View>
      ) : !doc || items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.status}>Document not found</Text>
          <Pressable
            onPress={() => router.replace('/library')}
            style={styles.backBtn}
          >
            <Text style={styles.backBtnText}>Back to Library</Text>
          </Pressable>
        </View>
      ) : (
        <ReelFeed
          key={`${doc.id}-${initialIndex}`}
          items={items}
          initialIndex={initialIndex}
          activeTitle={doc.title}
          activeSubtitle="Reading PDF"
          onBack={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/library');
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
    gap: 16,
    padding: 24,
  },
  status: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 15,
    fontWeight: '500',
  },
  backBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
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
