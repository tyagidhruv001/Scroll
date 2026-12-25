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
import type { ReelContentMode } from '../state/uiState';
import { Icon } from './Icon';

interface ReelCardProps {
  slide: Slide;
  docPageCount: number;
  contentMode: ReelContentMode;
  height: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
  doubleTapEnabled: boolean;
  isLiked: boolean;
  isBookmarked: boolean;
  hasNote: boolean;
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
 * Editorial monochrome Reel Card matching the ScrollLeaf reference:
 * - Rounded bordered card on canvas (or inverted chapter opener)
 * - Source page pill (`P. 14 / 34`) + Chapter label
 * - Instrument Serif display headline + Instrument Sans body (Key Points vs Full Text)
 * - KEY TAKEAWAY neutral callout box with quote mark
 * - Circular outlined right-edge action rail (Like, Save, Note, PDF, Share)
 */
export const ReelCard = memo(function ReelCard({
  slide,
  docPageCount,
  contentMode,
  height,
  fontScale,
  density,
  showRightRail,
  doubleTapEnabled,
  isLiked,
  isBookmarked,
  hasNote,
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

  const isCompact = height > 0 && height < 460;
  const isWide = width >= 720;
  const isChapter = slide.variant === 'chapter';

  const cardBg = isChapter ? theme.colors.primary : theme.colors.surface;
  const cardFg = isChapter ? theme.colors.onPrimary : theme.colors.text;
  const cardMuted = isChapter
    ? theme.colors.onPrimary
    : theme.colors.textSecondary;
  const cardSubBg = isChapter
    ? theme.colors.primary
    : theme.colors.surfaceVariant;
  const cardBorder = isChapter
    ? theme.colors.primary
    : theme.colors.outlineVariant;

  const padInner =
    isCompact || density === 'compact'
      ? 16
      : density === 'airy'
        ? isWide
          ? 36
          : 28
        : isWide
          ? 28
          : 20;
  const headlineBase = isCompact ? 24 : isWide ? 36 : 30;
  const headingSize = Math.round(headlineBase * fontScale);
  const headingLh = Math.round((headlineBase + 6) * fontScale);
  const bodySize = Math.round((isCompact ? 15 : isWide ? 18 : 16) * fontScale);
  const bodyLh = Math.round((isCompact ? 22 : isWide ? 28 : 24) * fontScale);

  const activeBody =
    contentMode === 'summary'
      ? (slide.summary ?? slide.body ?? '')
      : (slide.body ?? slide.summary ?? '');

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
    <View style={[styles.viewportRow, { height, paddingHorizontal: isWide ? 24 : 16 }]}>
      {/* Main Rounded Editorial Card */}
      <Pressable
        onPress={handlePress}
        style={[
          styles.card,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
        ]}
      >
        <ScrollView
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.cardInner, { padding: padInner }]}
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
                  backgroundColor: cardSubBg,
                  borderColor: cardBorder,
                },
              ]}
            >
              <Text style={[styles.pageChipText, { color: cardFg }]}>
                P. {slide.anchor.sourcePageIndex + 1} / {totalPages}
              </Text>
            </Pressable>
            {slide.chapterLabel ? (
              <Text
                style={[styles.chapterText, { color: cardMuted }]}
                numberOfLines={1}
              >
                {slide.chapterLabel}
              </Text>
            ) : null}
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

          {/* Body Copy (switches between Key Points & Full Text) */}
          {activeBody ? (
            <Text
              style={[
                styles.body,
                {
                  color: cardFg,
                  fontSize: bodySize,
                  lineHeight: bodyLh,
                },
              ]}
              numberOfLines={isCompact ? 5 : 9}
            >
              {activeBody}
            </Text>
          ) : null}
        </View>

        {/* Highlighted KEY TAKEAWAY Box */}
        {slide.takeaway ? (
          <View
            style={[
              styles.takeawayBox,
              {
                backgroundColor: cardSubBg,
                borderColor: cardBorder,
              },
            ]}
          >
            <View style={styles.takeawayHeader}>
              <Text style={[styles.takeawayLabel, { color: cardMuted }]}>
                Key takeaway
              </Text>
              <Icon name="quote" size={14} color={cardFg} />
            </View>
            <Text
              style={[styles.takeawayText, { color: cardFg }]}
              numberOfLines={isCompact ? 2 : 3}
            >
              {slide.takeaway}
            </Text>
          </View>
        ) : null}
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

      {/* Instagram-Reels-Style Right Action Rail */}
      {showRightRail ? (
        <View style={styles.rail}>
          <CircleAction
            icon="heart"
            label={isLiked ? '1' : 'Like'}
            filled={isLiked}
            mono={isLiked}
            onPress={onToggleLike}
          />
          <CircleAction
            icon="bookmark"
            label="Save"
            filled={isBookmarked}
            onPress={onToggleBookmark}
          />
          <CircleAction
            icon="note"
            label={hasNote ? '1' : 'Note'}
            filled={hasNote}
            mono={hasNote}
            onPress={onOpenNote}
          />
          <CircleAction
            icon="pdf"
            label="PDF"
            onPress={onOpenPdf}
          />
          <CircleAction
            icon="share"
            label="Share"
            onPress={onShare}
          />
        </View>
      ) : null}
    </View>
  );
});

const CircleAction = memo(function CircleAction({
  icon,
  label,
  filled = false,
  mono = false,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  filled?: boolean;
  mono?: boolean;
  onPress: () => void;
}) {
  const { theme } = useUnistyles();

  return (
    <View style={styles.railItem}>
      <Pressable
        onPress={onPress}
        style={({ hovered }) => [
          styles.circleBtn,
          hovered && !filled && styles.circleBtnHover,
          filled && styles.circleBtnFilled,
        ]}
        hitSlop={6}
      >
        <Icon
          name={icon}
          size={19}
          color={filled ? theme.colors.onPrimary : theme.colors.text}
          filled={filled}
        />
      </Pressable>
      <Text style={[styles.railLabel, mono && styles.railLabelMono]}>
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
    paddingVertical: 12,
    gap: 12,
  },
  card: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 16,
    overflow: 'hidden',
  },
  cardInner: {
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: 20,
  },
  topSection: {
    gap: 16,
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
    paddingVertical: 4,
  },
  pageChipHover: {
    opacity: 0.78,
  },
  pageChipText: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.2,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  chapterText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    flexShrink: 1,
  },
  headline: {
    fontFamily: theme.fonts.display,
    fontWeight: '400',
    letterSpacing: -0.3,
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
  takeawayBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 16,
    gap: 8,
  },
  takeawayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  takeawayLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  takeawayText: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400',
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
  rail: {
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 4,
  },
  railItem: {
    alignItems: 'center',
    gap: 4,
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
  railLabelMono: {
    fontFamily: theme.fonts.mono,
    fontVariant: ['tabular-nums'],
  },
}));
