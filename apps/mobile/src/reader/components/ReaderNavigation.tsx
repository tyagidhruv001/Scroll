import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from '../../ui/Icon';

export interface ReaderNavigationProps {
  activeIndex: number;
  totalCount: number;
  nextPageNumber: number | null;
  onStep: (delta: number) => void;
}

export const ReaderNavigation = memo(function ReaderNavigation({
  activeIndex,
  totalCount,
  nextPageNumber,
  onStep,
}: ReaderNavigationProps) {
  const { theme } = useUnistyles();

  return (
    <View style={styles.peekOuter}>
      <View style={styles.peekBar}>
        <Pressable
          onPress={() => onStep(-1)}
          style={({ hovered }) => [
            styles.peekTextBtn,
            hovered && activeIndex > 0 && styles.peekBtnHover,
            activeIndex === 0 && styles.peekBtnDisabled,
          ]}
          disabled={activeIndex === 0}
          accessibilityLabel="Previous slide"
        >
          <Icon name="up" size={13} color={theme.colors.text} />
          <Text style={styles.peekBtnLabel}>Prev</Text>
        </Pressable>

        <Text style={styles.peekText} numberOfLines={1}>
          {nextPageNumber !== null && activeIndex < totalCount - 1
            ? `Next: Slide ${activeIndex + 2} · Book p.${nextPageNumber}`
            : 'End of document'}
        </Text>

        <Pressable
          onPress={() => onStep(1)}
          style={[
            styles.peekTextBtnPrimary,
            activeIndex >= totalCount - 1 && styles.peekBtnDisabled,
          ]}
          disabled={activeIndex >= totalCount - 1}
          accessibilityLabel="Next slide"
        >
          <Text style={styles.peekBtnLabelPrimary}>Next</Text>
          <Icon name="down" size={13} color={theme.colors.onPrimary} />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  peekOuter: {
    paddingHorizontal: 24,
    paddingTop: 4,
    paddingBottom: 12,
    backgroundColor: theme.colors.canvas,
  },
  peekBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
  },
  peekTextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
  },
  peekBtnHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  peekTextBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: theme.colors.primary,
  },
  peekBtnLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text,
  },
  peekBtnLabelPrimary: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.onPrimary,
  },
  peekBtnDisabled: {
    opacity: 0.35,
  },
  peekText: {
    flex: 1,
    textAlign: 'center',
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
}));
