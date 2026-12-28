import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../../state/uiState';
import { glassSurface } from '../../ui/glass';
import { Icon } from '../../ui/Icon';
import { resolveEffectiveDark } from '../../ui/themeUtils';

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
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  return (
    <View style={styles.outer}>
      <View style={[styles.bar, glassSurface(isDark, 'card')]}>
        <Pressable
          onPress={() => onStep(-1)}
          style={({ hovered }) => [styles.btnGhost, hovered && activeIndex > 0 && styles.btnGhostHover, activeIndex === 0 && styles.disabled]}
          disabled={activeIndex === 0}
          accessibilityLabel="Previous slide"
        >
          <Icon name="up" size={14} color={theme.colors.text} />
          <Text style={styles.btnGhostText}>Prev</Text>
        </Pressable>

        <Text style={styles.cue} numberOfLines={1}>
          {nextPageNumber !== null && activeIndex < totalCount - 1
            ? `Next: Section ${activeIndex + 2} · p.${nextPageNumber}`
            : 'End of document'}
        </Text>

        <Pressable
          onPress={() => onStep(1)}
          style={({ hovered }) => [styles.btnPrimary, hovered && activeIndex < totalCount - 1 && styles.btnPrimaryHover, activeIndex >= totalCount - 1 && styles.disabled]}
          disabled={activeIndex >= totalCount - 1}
          accessibilityLabel="Next slide"
        >
          <Text style={styles.btnPrimaryText}>Next</Text>
          <Icon name="down" size={14} color={theme.colors.onPrimary} />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  outer: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 14 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
  },
  btnGhost: {
    flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 12,
    borderRadius: 9999, borderWidth: 1, borderColor: theme.colors.glassBorder, backgroundColor: theme.colors.surfaceVariant,
  },
  btnGhostHover: { backgroundColor: theme.colors.glassCardStrong, borderColor: theme.colors.glassBorderStrong },
  btnPrimary: {
    flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 14,
    borderRadius: 9999, backgroundColor: theme.colors.primary,
  },
  btnPrimaryHover: { opacity: 0.9 },
  btnGhostText: { fontFamily: theme.fonts.body, fontSize: 12, fontWeight: '500', color: theme.colors.text },
  btnPrimaryText: { fontFamily: theme.fonts.body, fontSize: 12, fontWeight: '600', color: theme.colors.onPrimary },
  disabled: { opacity: 0.35 },
  cue: { flex: 1, textAlign: 'center', fontFamily: theme.fonts.mono, fontSize: 11, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
}));