import React, { memo, useRef } from 'react';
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
import type { CardDensity, Slide } from '@scroll/contracts';
import { Icon } from './Icon';

interface ReelCardProps {
  slide: Slide;
  docPageCount: number;
  height: number;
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
 * Single source of truth for card layout metrics shared between `ReelCard`
 * rendering and `ReelFeed`'s live viewport repagination.
 * Generous editorial typography keeps content light per swipe (~80–110 words)
 * while filling the full vertical frame without empty gaps.
 */
export function computeReaderCardMetrics(params: {
  windowWidth: number;
  viewportWidth: number;
  viewportHeight: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
}) {
  const { windowWidth, viewportWidth, viewportHeight, fontScale, density, showRightRail } = params;
  const isWide = windowWidth >= 720;
  const isCompact = viewportHeight > 0 && viewportHeight < 460;

  const padH = isWide
    ? density === 'compact'
      ? 24
      : density === 'airy'
        ? 40
        : 32
    : density === 'compact'
      ? 14
      : density === 'airy'
        ? 22
        : 18;
  const padV = isCompact
    ? 12
    : isWide
      ? density === 'compact'
        ? 18
        : density === 'airy'
          ? 34
          : 26
      : density === 'compact'
        ? 12
        : density === 'airy'
          ? 24
          : 18;
  const padRight = !isWide && showRightRail ? 50 : padH;
  const padBottom = !isWide && showRightRail ? padV + 10 : padV;

  const headlineBase = isCompact ? 28 : isWide ? 40 : 34;
  const headingSize = Math.round(headlineBase * fontScale);
  const headingLh = Math.round((headlineBase + 6) * fontScale);
  const bodyBase = isCompact ? 17 : isWide ? 22 : 20;
  const bodyLhBase = isCompact ? 26 : isWide ? 35 : 32;
  const bodySize = Math.round(bodyBase * fontScale);
  const bodyLh = Math.round(bodyLhBase * fontScale);

  const textW = isWide
    ? Math.max(180, viewportWidth - 48 - (showRightRail ? 54 : 0) - padH * 2 - 2)
    : Math.max(180, viewportWidth - padH - padRight);
  const textH = isWide
    ? Math.max(140, viewportHeight - 22 - padV * 2 - 34)
    : Math.max(140, viewportHeight - padV - padBottom - 34);

  return {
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
    charsPerLine: Math.max(16, Math.floor(textW / (bodySize * 0.51))),
    maxLines: Math.max(6, Math.floor(textH / bodyLh) - 1),
  };
}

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
    viewportWidth: width,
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

          {/* Full lossless body copy (preserves paragraphs, subheadings, lists, TOC/index rows, quotes, tables & equations) */}
          {activeBody ? (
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

      {/* Instagram-Reels-Style Right Action Rail (floating slim on phone, docked beside card on desktop) */}
      {showRightRail ? (
        <View style={isWide ? styles.railWide : styles.railFloating}>
          <CircleAction
            icon="heart"
            label={isLiked ? '1' : 'Like'}
            filled={isLiked}
            mono={isLiked}
            onPress={onToggleLike}
            compact={!isWide}
          />
          <CircleAction
            icon="bookmark"
            label="Save"
            filled={isBookmarked}
            onPress={onToggleBookmark}
            compact={!isWide}
          />
          <CircleAction
            icon="note"
            label={hasNote ? '1' : 'Note'}
            filled={hasNote}
            mono={hasNote}
            onPress={onOpenNote}
            compact={!isWide}
          />
          <CircleAction
            icon="pdf"
            label="PDF"
            onPress={onOpenPdf}
            compact={!isWide}
          />
          <CircleAction
            icon="share"
            label="Share"
            onPress={onShare}
            compact={!isWide}
          />
        </View>
      ) : null}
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

const CircleAction = memo(function CircleAction({
  icon,
  label,
  filled = false,
  mono = false,
  compact = false,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  filled?: boolean;
  mono?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  const { theme } = useUnistyles();

  return (
    <View style={styles.railItem}>
      <Pressable
        onPress={onPress}
        accessibilityLabel={label}
        accessibilityState={{ selected: filled }}
        style={({ hovered }) => [
          compact ? styles.actionBtnCompact : styles.circleBtn,
          hovered && !filled && styles.circleBtnHover,
          filled && styles.circleBtnFilled,
        ]}
        hitSlop={6}
      >
        <Icon
          name={icon}
          size={compact ? 20 : 18}
          color={filled ? theme.colors.onPrimary : theme.colors.text}
          filled={filled}
        />
      </Pressable>
      <Text style={[styles.railLabel, compact && styles.railLabelCompact, mono && styles.railLabelMono]}>
        {label}
      </Text>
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
  railWide: {
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 4,
  },
  railFloating: {
    position: 'absolute',
    right: 6,
    bottom: 12,
    alignItems: 'center',
    gap: 10,
  },
  railItem: {
    alignItems: 'center',
    gap: 2,
  },
  actionBtnCompact: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleBtnHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  circleBtnFilled: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  railLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  railLabelCompact: {
    fontSize: 10,
    lineHeight: 12,
  },
  railLabelMono: {
    fontFamily: theme.fonts.mono,
    fontVariant: ['tabular-nums'],
  },
}));
