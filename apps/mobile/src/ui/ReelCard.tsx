import React, { memo, useEffect, useRef } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { CardDensity, ContentBlock, Slide } from '@scroll/contracts';
import { ReaderActions } from '../reader/components/ReaderActions';
import {
  computeReaderCardMetrics,
  type ReaderCardMetrics,
  type ViewportMetricsParams,
} from '../reader/pagination/viewportMetrics';
import { Icon } from './Icon';

export { computeReaderCardMetrics, type ReaderCardMetrics, type ViewportMetricsParams };

interface ReelCardProps {
  slide: Slide;
  docPageCount: number;
  height: number;
  viewportWidth?: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
  doubleTapEnabled: boolean;
  isLiked: boolean;
  isBookmarked: boolean;
  hasNote: boolean;
  notePreview?: string;
  onDoubleTapBookmark: () => void;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onOpenNote: () => void;
  onOpenPdf: () => void;
  onOpenJump: () => void;
  onShare: () => void;
  onSingleTap?: () => void;
}

const DOUBLE_TAP_MS = 260;

/**
 * Monochrome Scroll Card rendering full lossless restructured PDF content:
 * - Source page pill (`P. 14 / 34`) + Chapter label
 * - Instrument Serif headline + structured Instrument Sans body (paragraphs,
 *   inline `## ` subheadings, lists, compact TOC/index rows, quotes, tables, equations)
 * - Right-edge action rail (Like, Save, Note, PDF, Share)
 */
export const ReelCard = memo(function ReelCard({
  slide,
  docPageCount,
  height,
  viewportWidth,
  fontScale,
  density,
  showRightRail,
  doubleTapEnabled,
  isLiked,
  isBookmarked,
  hasNote,
  notePreview,
  onDoubleTapBookmark,
  onToggleLike,
  onToggleBookmark,
  onOpenNote,
  onOpenPdf,
  onOpenJump,
  onShare,
  onSingleTap,
}: ReelCardProps) {
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
    };
  }, []);

  const stampScale = useSharedValue(0);
  const stampOpacity = useSharedValue(0);
  const stampX = useSharedValue(0);
  const stampY = useSharedValue(0);

  const {
    isWide,
    isCompact,
    padH,
    padV,
    padRight,
    padBottom,
    headingSize,
    headingLh,
    bodySize,
    bodyLh,
  } = computeReaderCardMetrics({
    windowWidth: width,
    viewportWidth: viewportWidth && viewportWidth > 0 ? viewportWidth : width,
    viewportHeight: height,
    fontScale,
    density,
    showRightRail,
  });

  const isChapter = slide.variant === 'chapter';
  const cardBg = isChapter
    ? theme.colors.primary
    : isWide
      ? theme.colors.surface
      : theme.colors.canvas;
  const cardFg = isChapter ? theme.colors.onPrimary : theme.colors.text;
  const cardMuted = isChapter
    ? theme.colors.onPrimary
    : theme.colors.textSecondary;
  const cardBorder = isChapter
    ? theme.colors.primary
    : theme.colors.outlineVariant;

  const activeBody = slide.body ?? slide.summary ?? '';

  const totalPages = Math.max(docPageCount, slide.anchor.sourcePageIndex + 1);

  const triggerStamp = (x: number, y: number) => {
    stampX.value = x - 32;
    stampY.value = y - 32;
    stampScale.value = 0.65;
    stampOpacity.value = 1;
    stampScale.value = withSequence(
      withTiming(1.16, { duration: 130 }),
      withTiming(1, { duration: 90 }),
    );
    stampOpacity.value = withDelay(240, withTiming(0, { duration: 220 }));
  };

  const handlePress = (event: GestureResponderEvent) => {
    const now = Date.now();
    if (doubleTapEnabled && now - lastTapRef.current < DOUBLE_TAP_MS) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = 0;
      triggerStamp(event.nativeEvent.locationX, event.nativeEvent.locationY);
      onDoubleTapBookmark();
      return;
    }

    lastTapRef.current = now;
    if (!onSingleTap) return;
    if (!doubleTapEnabled) {
      onSingleTap();
      return;
    }
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = setTimeout(() => {
      onSingleTap();
      singleTapTimerRef.current = null;
    }, DOUBLE_TAP_MS);
  };

  const stampStyle = useAnimatedStyle(() => ({
    opacity: stampOpacity.value,
    transform: [
      { translateX: stampX.value },
      { translateY: stampY.value },
      { scale: stampScale.value },
    ],
  }));

  return (
    <View style={[styles.viewportRow, { height }, isWide && styles.viewportRowWide]}>
      {/* Full-bleed reading surface on phones; framed editorial card on tablet/desktop */}
      <Pressable
        onPress={handlePress}
        style={[
          isWide ? styles.cardWide : styles.cardFullBleed,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
          !isWide && isChapter && styles.chapterFullBleed,
        ]}
      >
        <ScrollView
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.cardInner,
            {
              paddingHorizontal: padH,
              paddingTop: padV,
              paddingBottom: padBottom,
              paddingRight: padRight,
            },
          ]}
        >
        <View style={styles.topSection}>
          {/* Source Metadata Row */}
          <View style={styles.metaRow}>
            <Pressable
              onPress={onOpenPdf}
              accessibilityLabel={`View original PDF page ${slide.anchor.sourcePageIndex + 1}`}
              style={({ hovered }) => [
                styles.pageChip,
                hovered && styles.pageChipHover,
                {
                  backgroundColor: isChapter ? cardBg : theme.colors.surfaceVariant,
                  borderColor: cardBorder,
                },
              ]}
            >
              <Text style={[styles.pageChipText, { color: cardFg }]}>
                {isWide
                  ? `Page ${slide.anchor.sourcePageIndex + 1} / ${totalPages}`
                  : `P. ${slide.anchor.sourcePageIndex + 1} / ${totalPages}`}
              </Text>
            </Pressable>
            <View style={styles.metaRight}>
              {isLiked || isBookmarked ? (
                <Text style={[styles.statusTag, { color: cardMuted }]}>
                  {[isLiked ? 'Liked' : null, isBookmarked ? 'Saved' : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : null}
              {slide.chapterLabel ? (
                <Text
                  style={[styles.chapterText, { color: cardMuted }]}
                  numberOfLines={1}
                >
                  {slide.chapterLabel}
                </Text>
              ) : null}
            </View>
          </View>

          {/* Editorial Serif Headline */}
          {slide.heading ? (
            <Text
              style={[
                styles.headline,
                {
                  color: cardFg,
                  fontSize: headingSize,
                  lineHeight: headingLh,
                },
              ]}
              numberOfLines={isCompact ? 3 : 4}
            >
              {slide.heading}
            </Text>
          ) : null}

          {slide.imageUri ? (
            <Image
              source={{ uri: slide.imageUri }}
              style={styles.figureImage}
              resizeMode="contain"
              fadeDuration={0}
            />
          ) : null}

          {/* Render typed ContentBlock[] directly when present; fall back to legacy formatted body string. */}
          {slide.blocks && slide.blocks.length > 0 ? (
            <TypedContentBlocks
              blocks={slide.blocks}
              color={cardFg}
              mutedColor={cardMuted}
              fontSize={bodySize}
              lineHeight={bodyLh}
            />
          ) : activeBody ? (
            <StructuredBody
              text={activeBody}
              color={cardFg}
              mutedColor={cardMuted}
              fontSize={bodySize}
              lineHeight={bodyLh}
            />
          ) : null}

          {/* Visible note indicator when this passage has a saved note */}
          {notePreview ? (
            <Pressable
              onPress={onOpenNote}
              style={[styles.noteStrip, { borderLeftColor: cardFg }]}
              accessibilityLabel="View or edit saved note on this passage"
            >
              <Text style={[styles.noteStripLabel, { color: cardMuted }]}>Note</Text>
              <Text
                style={[styles.noteStripText, { color: cardFg }]}
                numberOfLines={2}
              >
                {notePreview}
              </Text>
            </Pressable>
          ) : null}
        </View>
        </ScrollView>

        {/* Double-tap GPU Bookmark Stamp */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.stamp,
            {
              backgroundColor: theme.colors.primary,
              borderColor: theme.colors.onPrimary,
            },
            stampStyle,
          ]}
        >
          <Icon name="bookmark" size={26} color={theme.colors.onPrimary} filled />
        </Animated.View>
      </Pressable>

      {/* Right Action Rail (floating slim on phone, docked beside card on desktop) */}
      {showRightRail ? (
        <ReaderActions
          isWide={isWide}
          isLiked={isLiked}
          isBookmarked={isBookmarked}
          hasNote={hasNote}
          onToggleLike={onToggleLike}
          onToggleBookmark={onToggleBookmark}
          onOpenNote={onOpenNote}
          onOpenPdf={onOpenPdf}
          onShare={onShare}
        />
      ) : null}
    </View>
  );
});

const TypedContentBlocks = memo(function TypedContentBlocks({
  blocks,
  color,
  mutedColor,
  fontSize,
  lineHeight,
}: {
  blocks: readonly ContentBlock[];
  color: string;
  mutedColor: string;
  fontSize: number;
  lineHeight: number;
}) {
  return (
    <View style={styles.bodyStack}>
      {blocks.map((block, idx) => {
        const key = block.id ?? `${block.type}_${idx}`;
        switch (block.type) {
          case 'heading': {
            const subSize = Math.round(
              fontSize * (block.level === 1 ? 1.42 : block.level === 2 ? 1.32 : 1.15),
            );
            const subLh = Math.round(subSize * 1.2);
            return (
              <Text
                key={key}
                style={[
                  styles.inlineHeading,
                  { color, fontSize: subSize, lineHeight: subLh },
                  idx > 0 && styles.inlineHeadingGap,
                ]}
              >
                {block.text}
              </Text>
            );
          }
          case 'quote':
            return (
              <View key={key} style={[styles.quoteBlock, { borderLeftColor: mutedColor }]}>
                <Text style={[styles.body, { color, fontSize, lineHeight }]}>
                  {block.text}
                </Text>
              </View>
            );
          case 'list':
            return (
              <View key={key} style={styles.listStack}>
                {block.items.map((item, li) => (
                  <Text key={li} style={[styles.body, { color, fontSize, lineHeight }]}>
                    {block.ordered ? `${li + 1}. ${item}` : `• ${item}`}
                  </Text>
                ))}
              </View>
            );
          case 'table':
            return (
              <View key={key} style={styles.tableWrap}>
                {block.uncertain ? (
                  <Text style={[styles.tableHint, { color: mutedColor }]}>
                    Approx. table layout
                  </Text>
                ) : null}
                <Text
                  style={[
                    styles.monoBlock,
                    {
                      color,
                      fontSize: Math.max(12, fontSize - 4),
                      lineHeight: Math.max(18, lineHeight - 6),
                    },
                  ]}
                >
                  {block.rows.join('\n')}
                </Text>
              </View>
            );
          case 'equation':
            return (
              <Text
                key={key}
                style={[
                  styles.monoBlock,
                  {
                    color,
                    fontSize: Math.max(12, fontSize - 4),
                    lineHeight: Math.max(18, lineHeight - 6),
                  },
                ]}
              >
                {block.text}
              </Text>
            );
          case 'toc': {
            const compactLh = Math.max(20, lineHeight - 5);
            return (
              <View key={key} style={styles.compactStack}>
                {block.entries.map((entry, li) => (
                  <Text
                    key={li}
                    style={[
                      styles.body,
                      { color, fontSize: Math.max(14, fontSize - 2), lineHeight: compactLh },
                    ]}
                  >
                    {entry}
                  </Text>
                ))}
              </View>
            );
          }
          case 'image':
            return (
              <View key={key} style={styles.inlineImageWrap}>
                <Image
                  source={{ uri: block.uri }}
                  style={styles.figureImage}
                  resizeMode="contain"
                  fadeDuration={0}
                />
                {block.caption ? (
                  <Text style={[styles.captionText, { color: mutedColor }]}>
                    {block.caption}
                  </Text>
                ) : null}
              </View>
            );
          case 'paragraph':
            return (
              <Text key={key} style={[styles.body, { color, fontSize, lineHeight }]}>
                {block.text}
              </Text>
            );
        }
      })}
    </View>
  );
});

const StructuredBody = memo(function StructuredBody({
  text,
  color,
  mutedColor,
  fontSize,
  lineHeight,
}: {
  text: string;
  color: string;
  mutedColor: string;
  fontSize: number;
  lineHeight: number;
}) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <View style={styles.bodyStack}>
      {blocks.map((block, idx) => {
        if (block.startsWith('## ') || block.startsWith('### ')) {
          const level = block.startsWith('### ') ? 3 : 2;
          const label = block.replace(/^#{2,3}\s+/, '').trim();
          const subSize = Math.round(fontSize * (level === 2 ? 1.32 : 1.15));
          const subLh = Math.round(subSize * 1.2);
          return (
            <Text
              key={idx}
              style={[
                styles.inlineHeading,
                { color, fontSize: subSize, lineHeight: subLh },
                idx > 0 && styles.inlineHeadingGap,
              ]}
            >
              {label}
            </Text>
          );
        }
        if (block.startsWith('> ')) {
          return (
            <View key={idx} style={[styles.quoteBlock, { borderLeftColor: mutedColor }]}>
              <Text style={[styles.body, { color, fontSize, lineHeight }]}>
                {block.slice(2).trim()}
              </Text>
            </View>
          );
        }
        const lines = block.split('\n').filter(Boolean);
        const isList =
          lines.length > 0 && lines.every((l) => /^(?:• |\d+\. )/.test(l.trim()));
        if (isList) {
          return (
            <View key={idx} style={styles.listStack}>
              {lines.map((line, li) => (
                <Text key={li} style={[styles.body, { color, fontSize, lineHeight }]}>
                  {line}
                </Text>
              ))}
            </View>
          );
        }
        const isTable = lines.some((l) => l.includes('|') || l.includes('\t'));
        const isEquation =
          lines.length === 1 &&
          block.length <= 120 &&
          /[=∑∫√≈≠≤≥±∈∀∃]/.test(block) &&
          block.split(/\s+/).filter((w) => /^[A-Za-z]{4,}[.,;:!?]?$/.test(w)).length <= 2;
        if (isTable || isEquation) {
          return (
            <Text
              key={idx}
              style={[
                styles.monoBlock,
                { color, fontSize: Math.max(12, fontSize - 4), lineHeight: Math.max(18, lineHeight - 6) },
              ]}
            >
              {block}
            </Text>
          );
        }
        // Compact single-newline multi-line blocks (Table of Contents / Index entries).
        if (lines.length >= 2) {
          const compactLh = Math.max(20, lineHeight - 5);
          return (
            <View key={idx} style={styles.compactStack}>
              {lines.map((line, li) => (
                <Text
                  key={li}
                  style={[styles.body, { color, fontSize: Math.max(14, fontSize - 2), lineHeight: compactLh }]}
                >
                  {line}
                </Text>
              ))}
            </View>
          );
        }
        return (
          <Text key={idx} style={[styles.body, { color, fontSize, lineHeight }]}>
            {block}
          </Text>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  viewportRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
    overflow: 'hidden',
  },
  viewportRowWide: {
    paddingHorizontal: 24,
    paddingVertical: 10,
    gap: 12,
  },
  cardFullBleed: {
    flex: 1,
    minWidth: 0,
  },
  chapterFullBleed: {
    margin: 8,
    borderRadius: 16,
  },
  cardWide: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 16,
    overflow: 'hidden',
  },
  cardInner: {
    flexGrow: 1,
    gap: 12,
  },
  topSection: {
    gap: 14,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  pageChip: {
    borderWidth: 1,
    borderRadius: theme.radius.full,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  pageChipHover: {
    opacity: 0.78,
  },
  pageChipText: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.2,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  metaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  statusTag: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '500',
  },
  chapterText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    flexShrink: 1,
  },
  noteStrip: {
    marginTop: 6,
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 4,
    gap: 2,
  },
  noteStripLabel: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '600',
  },
  noteStripText: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
  },
  headline: {
    fontFamily: theme.fonts.display,
    fontWeight: '400',
    letterSpacing: -0.3,
  },
  bodyStack: {
    gap: 16,
  },
  inlineHeading: {
    fontFamily: theme.fonts.display,
    fontWeight: '400',
    letterSpacing: -0.2,
  },
  inlineHeadingGap: {
    marginTop: 6,
  },
  listStack: {
    gap: 4,
    paddingLeft: 4,
  },
  compactStack: {
    gap: 3,
  },
  quoteBlock: {
    borderLeftWidth: 2,
    paddingLeft: 12,
    paddingVertical: 2,
  },
  monoBlock: {
    fontFamily: theme.fonts.mono,
    fontWeight: '500',
  },
  tableWrap: {
    gap: 4,
  },
  tableHint: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '500',
  },
  inlineImageWrap: {
    gap: 6,
  },
  captionText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
  },
  body: {
    fontFamily: theme.fonts.body,
    fontWeight: '400',
  },
  figureImage: {
    width: '100%',
    height: 160,
    borderRadius: 10,
  },
  stamp: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
