import React, { memo } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { uiState$ } from '../state/uiState';
import { glassSurface } from './glass';
import { Icon, type IconName } from './Icon';
import { resolveEffectiveDark } from './themeUtils';

export type AppTab = 'library' | 'convert' | 'reels' | 'saved' | 'settings';

interface BottomNavProps {
  active: AppTab;
}

const TABS: readonly {
  id: AppTab;
  label: string;
  icon: IconName;
  href: '/library' | '/convert' | '/' | '/saved' | '/settings';
}[] = [
  { id: 'library', label: 'Library', icon: 'library', href: '/library' },
  { id: 'convert', label: 'Convert', icon: 'convert', href: '/convert' },
  { id: 'reels', label: 'Reader', icon: 'reels', href: '/' },
  { id: 'saved', label: 'Saved', icon: 'saved', href: '/saved' },
  { id: 'settings', label: 'Settings', icon: 'settings', href: '/settings' },
];

/**
 * Shared 5-tab frosted glass bottom navigation (< 960px) matching the Stitch layout.
 * Hidden automatically on desktop where `DesktopSidebar` provides navigation.
 */
export const BottomNav = memo(function BottomNav({ active }: BottomNavProps) {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  if (width >= 960) {
    return null;
  }

  return (
    <View style={[styles.bar, glassSurface(isDark, 'bar')]}>
      {TABS.map((tab) => {
        const selected = active === tab.id;
        const color = selected ? theme.colors.text : theme.colors.textMuted;
        return (
          <Pressable
            key={tab.id}
            onPress={() => {
              if (!selected) {
                router.replace(tab.href);
              }
            }}
            style={({ hovered }) => [styles.tab, hovered && !selected && styles.tabHover]}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
          >
            <View style={[styles.indicator, selected && styles.indicatorActive]} />
            <Icon name={tab.icon} size={20} color={color} filled={selected} />
            <Text style={[styles.label, { color }, selected && styles.labelActive]}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  bar: {
    flexDirection: 'row',
    height: 70,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassNav,
    paddingHorizontal: 6,
    paddingBottom: 4,
    zIndex: 30,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 10,
    position: 'relative',
  },
  tabHover: {
    backgroundColor: theme.colors.surfaceVariant,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    width: 24,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'transparent',
  },
  indicatorActive: {
    backgroundColor: theme.colors.primary,
  },
  label: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
  },
  labelActive: {
    fontWeight: '600',
  },
}));