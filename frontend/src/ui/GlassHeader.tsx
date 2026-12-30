import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../state/uiState';
import { resolveEffectiveDark } from './themeUtils';
import { glassSurface } from './glass';
import { Icon } from './Icon';

interface GlassHeaderProps {
  title: string;
  isWide?: boolean;
  right?: React.ReactNode;
}

/**
 * Shared 64px frosted-glass app header matching the Stitch specification
 * converted strictly to monochrome Black & White.
 */
export const GlassHeader = memo(function GlassHeader({
  title,
  isWide = false,
  right,
}: GlassHeaderProps) {
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  return (
    <View style={[styles.header, isWide && styles.headerWide, glassSurface(isDark, 'bar')]}>
      <View style={styles.left}>
        <Icon name="reels" size={20} color={theme.colors.primary} filled />
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
      </View>

      {right ?? (
        <View style={styles.offlinePill} accessibilityLabel="Offline local storage ready">
          <Icon name="offline" size={14} color={theme.colors.text} />
          <Text style={styles.offlineText}>Offline</Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  header: {
    height: 64,
    paddingHorizontal: 20,
    backgroundColor: theme.colors.glassHeader,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 20,
  },
  headerWide: {
    paddingHorizontal: 32,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    flex: 1,
  },
  title: {
    fontFamily: theme.fonts.display,
    fontSize: 26,
    lineHeight: 30,
    fontWeight: '400',
    color: theme.colors.text,
  },
  offlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9999,
    backgroundColor: theme.colors.surfaceVariant,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  offlineText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
}));