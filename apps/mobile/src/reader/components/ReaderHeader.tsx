import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from '../../ui/Icon';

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
  activeSubtitle,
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

  return (
    <View style={[styles.header, isWideHeader && styles.headerWidePad]}>
      <View style={styles.headerTop}>
        <View style={styles.titleCluster}>
          {onBack ? (
            <Pressable
              onPress={onBack}
              style={({ hovered }) => [
                styles.circleIconBtn,
                hovered && styles.circleIconBtnHover,
              ]}
              hitSlop={6}
              accessibilityLabel="Back"
            >
              <Icon name="back" size={16} color={theme.colors.text} />
            </Pressable>
          ) : (
            <View style={styles.brandBadge}>
              <Icon name="book" size={15} color={theme.colors.onPrimary} />
            </View>
          )}
          <View style={styles.titleTextWrap}>
            {isWideHeader ? (
              <Text style={styles.subLabel} numberOfLines={1}>
                {activeSubtitle}
              </Text>
            ) : null}
            <Text style={styles.activeTitle} numberOfLines={1}>
              {activeTitle}
            </Text>
          </View>
        </View>

        <View style={styles.headerRightBtns}>
          <Pressable
            onPress={onOpenJump}
            hitSlop={6}
            accessibilityLabel={`Slide ${activeIndex + 1} of ${slideCount}. Open chapters and slide jump`}
          >
            <Text style={styles.counter}>{counterText}</Text>
          </Pressable>
          <Pressable
            onPress={onOpenSearch}
            style={({ hovered }) => [
              styles.circleIconBtn,
              hovered && styles.circleIconBtnHover,
            ]}
            accessibilityLabel="Search slides and notes"
          >
            <Icon name="search" size={15} color={theme.colors.text} />
          </Pressable>
          {!isDesktop ? (
            <Pressable
              onPress={onToggleTheme}
              style={({ hovered }) => [
                styles.circleIconBtn,
                hovered && styles.circleIconBtnHover,
              ]}
              accessibilityLabel={`Current theme: ${isDarkActive ? 'Dark' : 'Light'}. Switch to ${isDarkActive ? 'Light' : 'Dark'}`}
            >
              <Icon
                name={isDarkActive ? 'moon' : 'sun'}
                size={15}
                color={theme.colors.text}
              />
            </Pressable>
          ) : null}
          {onAddPdf ? (
            <Pressable
              onPress={onAddPdf}
              style={({ hovered }) => [
                styles.circleIconBtn,
                hovered && styles.circleIconBtnHover,
              ]}
              accessibilityLabel="Upload new PDF"
            >
              <Icon name="plus" size={15} color={theme.colors.text} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  header: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
  },
  headerWidePad: {
    paddingHorizontal: 24,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  brandBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400',
    color: theme.colors.textSecondary,
  },
  activeTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: theme.colors.text,
  },
  headerRightBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  circleIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleIconBtnHover: {
    backgroundColor: theme.colors.surfaceVariant,
    borderColor: theme.colors.outline,
  },
  counter: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
    paddingRight: 2,
  },
}));
