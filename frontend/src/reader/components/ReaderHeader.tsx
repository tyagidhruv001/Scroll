import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../../state/uiState';
import { glassSurface } from '../../ui/glass';
import { Icon } from '../../ui/Icon';
import { resolveEffectiveDark } from '../../ui/themeUtils';

export interface ReaderHeaderProps {
  isWideHeader: boolean;
  isDesktop: boolean;
  activeSubtitle: string;
  activeTitle: string;
  counterText: string;
  activeIndex: number;
  slideCount: number;
  isDarkActive: boolean;
  onBack?: () => void;
  onOpenJump: () => void;
  onOpenSearch: () => void;
  onToggleTheme: () => void;
  onAddPdf?: () => void;
}

export const ReaderHeader = memo(function ReaderHeader({
  isWideHeader,
  isDesktop,
  activeTitle,
  counterText,
  activeIndex,
  slideCount,
  isDarkActive,
  onBack,
  onOpenJump,
  onOpenSearch,
  onToggleTheme,
  onAddPdf,
}: ReaderHeaderProps) {
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  return (
    <View style={[styles.header, isWideHeader && styles.headerWide, glassSurface(isDark, 'bar')]}>
      <View style={styles.titleCluster}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            style={({ hovered }) => [styles.circleBtn, hovered && styles.btnHover]}
            hitSlop={6}
            accessibilityLabel="Back to Library"
          >
            <Icon name="back" size={16} color={theme.colors.text} />
          </Pressable>
        ) : null}
        <View style={styles.titleWrap}>
          <Text style={styles.activeTitle} numberOfLines={1}>
            {activeTitle.replace(/\.pdf$/i, '')}
          </Text>
        </View>
      </View>

      <View style={styles.rightBtns}>
        <Pressable
          onPress={onOpenJump}
          style={({ hovered }) => [styles.counterPill, hovered && styles.btnHover]}
          hitSlop={4}
          accessibilityLabel={`Slide ${activeIndex + 1} of ${slideCount}. Open chapters and slide jump`}
        >
          <Text style={styles.counter}>{counterText}</Text>
        </Pressable>

        <Pressable
          onPress={onOpenSearch}
          style={({ hovered }) => [styles.circleBtn, hovered && styles.btnHover]}
          accessibilityLabel="Search slides and notes"
        >
          <Icon name="search" size={15} color={theme.colors.text} />
        </Pressable>

        {!isDesktop ? (
          <Pressable
            onPress={onToggleTheme}
            style={({ hovered }) => [styles.circleBtn, hovered && styles.btnHover]}
            accessibilityLabel={`Current theme: ${isDarkActive ? 'Dark' : 'Light'}. Switch theme`}
          >
            <Icon name={isDarkActive ? 'sun' : 'moon'} size={15} color={theme.colors.text} />
          </Pressable>
        ) : null}

        {onAddPdf && isWideHeader ? (
          <Pressable
            onPress={onAddPdf}
            style={({ hovered }) => [styles.circleBtn, hovered && styles.btnHover]}
            accessibilityLabel="Upload new PDF"
          >
            <Icon name="plus" size={15} color={theme.colors.text} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: theme.colors.glassHeader,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    zIndex: 20,
  },
  headerWide: {
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  activeTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
    color: theme.colors.text,
  },
  rightBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  counterPill: {
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counter: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  circleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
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
}));