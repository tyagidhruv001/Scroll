import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from '../../ui/Icon';

export interface ReaderActionsProps {
  isWide: boolean;
  isLiked: boolean;
  isBookmarked: boolean;
  hasNote: boolean;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onOpenNote: () => void;
  onOpenPdf: () => void;
  onShare: () => void;
}

export const ReaderActions = memo(function ReaderActions({
  isWide,
  isLiked,
  isBookmarked,
  hasNote,
  onToggleLike,
  onToggleBookmark,
  onOpenNote,
  onOpenPdf,
  onShare,
}: ReaderActionsProps) {
  return (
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
      <Text
        style={[
          styles.railLabel,
          compact && styles.railLabelCompact,
          mono && styles.railLabelMono,
        ]}
      >
        {label}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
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
