import React, { memo } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon, type IconName } from './Icon';

export type AppTab = 'reels' | 'library' | 'convert' | 'saved';

interface BottomNavProps {
  active: AppTab;
}

const TABS: readonly {
  id: AppTab;
  label: string;
  icon: IconName;
  href: '/' | '/library' | '/convert' | '/saved';
}[] = [
  { id: 'reels', label: 'Reels', icon: 'reels', href: '/' },
  { id: 'library', label: 'Library', icon: 'library', href: '/library' },
  { id: 'convert', label: 'Convert', icon: 'convert', href: '/convert' },
  { id: 'saved', label: 'Saved', icon: 'saved', href: '/saved' },
];

/**
 * Mobile & tablet bottom navigation (< 960px).
 * Hidden automatically on desktop where `DesktopSidebar` provides navigation.
 */
export const BottomNav = memo(function BottomNav({ active }: BottomNavProps) {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();

  if (width >= 960) {
    return null;
  }

  return (
    <View style={styles.bar}>
      {TABS.map((tab) => {
        const selected = active === tab.id;
        const color = selected ? theme.colors.text : theme.colors.textSecondary;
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
            <Icon name={tab.icon} size={18} color={color} filled={selected} />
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
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
    borderRadius: 8,
  },
  tabHover: {
    backgroundColor: theme.colors.surfaceVariant,
  },
  label: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  labelActive: {
    fontWeight: '600',
  },
}));
