import React, { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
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

export const BottomNav = memo(function BottomNav({ active }: BottomNavProps) {
  const router = useRouter();
  const { theme } = useUnistyles();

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
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
          >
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
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
    paddingHorizontal: theme.spacing.page,
    paddingVertical: theme.spacing.sm,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  label: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.2,
    fontWeight: '500',
  },
  labelActive: {
    fontWeight: '600',
  },
}));
