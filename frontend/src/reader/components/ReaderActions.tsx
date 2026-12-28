import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../../state/uiState';
import { glassSurface } from '../../ui/glass';
import { Icon } from '../../ui/Icon';
import { resolveEffectiveDark } from '../../ui/themeUtils';

export interface ReaderActionsProps {
  isWide: boolean;
  isLiked: boolean;
  isBookmarked: boolean;
  hasNote: boolean;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onOpenNote: () => void;
  onOpenPdf: () => void;
  onOpenType?: () => void;
  onShare: () => void;
}

/**
 * Circular frosted-glass right action rail matching the Stitch Scroll Reader
 * strictly converted to monochrome Black & White.
 */
export const ReaderActions = memo(function ReaderActions({
  isWide,
  isLiked,
  isBookmarked,
  hasNote,
  onToggleLike,
  onToggleBookmark,
  onOpenNote,
  onOpenPdf,
  onOpenType,
  onShare,
}: ReaderActionsProps) {
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  return (
    <View style={isWide ? styles.railWide : styles.railFloating}>
      <GlassAction
        icon="bookmark"
        label={isBookmarked ? 'Saved' : 'Save'}
        a11yLabel={isBookmarked ? 'Remove bookmark' : 'Bookmark slide'}
        filled={isBookmarked}
        compact={!isWide}
        isDark={isDark}
        onPress={onToggleBookmark}
      />
      <GlassAction
        icon="spark"
        label="Highlight"
        a11yLabel={isLiked ? 'Remove highlight' : 'Highlight passage'}
        filled={isLiked}
        compact={!isWide}
        isDark={isDark}
        onPress={onToggleLike}
      />
      <GlassAction
        icon="quote"
        label={hasNote ? 'Noted' : 'Notes'}
        a11yLabel={hasNote ? 'Edit slide note' : 'Add note'}
        filled={hasNote}
        compact={!isWide}
        isDark={isDark}
        onPress={onOpenNote}
      />
      <GlassAction
        icon="pdf"
        label="PDF"
        a11yLabel="Inspect original PDF page"
        compact={!isWide}
        isDark={isDark}
        onPress={onOpenPdf}
      />
      {onOpenType ? (
        <GlassAction
          icon="type"
          label="Type"
          a11yLabel="Typography settings"
          compact={!isWide}
          isDark={isDark}
          onPress={onOpenType}
        />
      ) : null}
      <GlassAction
        icon="share"
        label="Share"
        a11yLabel="Share passage quote"
        compact={!isWide}
        isDark={isDark}
        onPress={onShare}
      />
    </View>
  );
});

const GlassAction = memo(function GlassAction({
  icon,
  label,
  a11yLabel,
  filled = false,
  compact = false,
  isDark,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  a11yLabel: string;
  filled?: boolean;
  compact?: boolean;
  isDark: boolean;
  onPress: () => void;
}) {
  const { theme } = useUnistyles();

  return (
    <View style={styles.item}>
      <Pressable
        onPress={onPress}
        accessibilityLabel={a11yLabel}
        accessibilityRole="button"
        accessibilityState={{ selected: filled }}
        style={({ hovered }) => [
          compact ? styles.btnCompact : styles.btnWide,
          glassSurface(isDark, 'subtle'),
          hovered && !filled && styles.btnHover,
          filled && styles.btnFilled,
        ]}
        hitSlop={6}
      >
        <Icon
          name={icon}
          size={compact ? 18 : 19}
          color={filled ? theme.colors.onPrimary : theme.colors.text}
          filled={filled}
        />
      </Pressable>
      <Text style={[styles.label, filled && styles.labelActive]}>{label}</Text>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  railWide: {
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 6,
  },
  railFloating: {
    position: 'absolute',
    right: 14,
    bottom: 18,
    alignItems: 'center',
    gap: 9,
  },
  item: {
    minWidth: 46,
    alignItems: 'center',
    gap: 3,
  },
  btnCompact: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnWide: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnHover: {
    backgroundColor: theme.colors.glassCardStrong,
    borderColor: theme.colors.glassBorderStrong,
  },
  btnFilled: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  label: {
    fontFamily: theme.fonts.body,
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  labelActive: {
    color: theme.colors.text,
    fontWeight: '600',
  },
}));