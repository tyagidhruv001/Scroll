import React, { memo, useCallback } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ReaderThemeMode } from '@scroll/contracts';
import { uiState$ } from '../state/uiState';
import { scrollRepository } from '../storage/repository';
import { applyReaderThemeMode } from '../unistyles';
import type { AppTab } from './BottomNav';
import { Icon, type IconName } from './Icon';
import { Keycap } from './Keycap';
import { syncWebThemeSurface } from './webTheme';

interface DesktopSidebarProps {
  active?: AppTab | 'settings';
}

const NAV_ITEMS: readonly {
  id: AppTab | 'settings';
  label: string;
  icon: IconName;
  href: '/' | '/library' | '/convert' | '/saved' | '/settings';
}[] = [
  { id: 'reels', label: 'Reels', icon: 'reels', href: '/' },
  { id: 'library', label: 'Library', icon: 'library', href: '/library' },
  { id: 'convert', label: 'Convert', icon: 'convert', href: '/convert' },
  { id: 'saved', label: 'Saved', icon: 'saved', href: '/saved' },
  { id: 'settings', label: 'Settings', icon: 'settings', href: '/settings' },
];

/**
 * Desktop navigation rail (>= 960px): replaces bottom phone tabs so vertical
 * height goes entirely to reading and lists/grids can fill the workspace.
 */
export const DesktopSidebar = memo(function DesktopSidebar({
  active,
}: DesktopSidebarProps) {
  const router = useRouter();
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);

  const handleToggleTheme = useCallback(async () => {
    const next: ReaderThemeMode = themeMode === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, [themeMode]);

  return (
    <View style={styles.rail}>
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <Icon name="book" size={16} color={theme.colors.onPrimary} />
        </View>
        <Text style={styles.wordmark}>Scroll</Text>
      </View>

      <View style={styles.navGroup}>
        <Text style={styles.groupLabel}>Workspace</Text>
        {NAV_ITEMS.map((item) => {
          const selected = active === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => {
                if (!selected) {
                  router.replace(item.href);
                }
              }}
              style={({ hovered }) => [
                styles.navRow,
                hovered && !selected && styles.navRowHover,
                selected && styles.navRowActive,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
            >
              <View style={styles.iconSlot}>
                <Icon
                  name={item.icon}
                  size={16}
                  color={selected ? theme.colors.text : theme.colors.textSecondary}
                  filled={selected}
                />
              </View>
              <Text style={[styles.navLabel, selected && styles.navLabelActive]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.spacer} />

      <View style={styles.shortcutsBox}>
        <Text style={styles.groupLabel}>Reader keys</Text>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Move</Text>
          <View style={styles.keyPair}>
            <Keycap>↑</Keycap>
            <Keycap>↓</Keycap>
          </View>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Search</Text>
          <Keycap>/</Keycap>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Original PDF</Text>
          <Keycap>O</Keycap>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Save · Note</Text>
          <View style={styles.keyPair}>
            <Keycap>B</Keycap>
            <Keycap>N</Keycap>
          </View>
        </View>
      </View>

      <Pressable
        onPress={() => void handleToggleTheme()}
        style={({ hovered }) => [styles.themeRow, hovered && styles.navRowHover]}
        accessibilityLabel="Toggle light or dark appearance"
      >
        <View style={styles.iconSlot}>
          <Icon
            name={themeMode === 'dark' ? 'sun' : 'moon'}
            size={16}
            color={theme.colors.textSecondary}
          />
        </View>
        <Text style={styles.navLabel}>
          {themeMode === 'dark' ? 'Paper light' : 'Ink dark'}
        </Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  rail: {
    width: 240,
    borderRightWidth: 1,
    borderRightColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
    paddingHorizontal: 16,
    paddingVertical: 20,
    gap: 24,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 8,
  },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '400',
  },
  navGroup: {
    gap: 4,
  },
  groupLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    paddingHorizontal: 8,
    marginBottom: 4,
  },
  navRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  navRowHover: {
    backgroundColor: theme.colors.surfaceVariant,
  },
  navRowActive: {
    backgroundColor: theme.colors.surfaceVariant,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
  },
  iconSlot: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  navLabelActive: {
    color: theme.colors.text,
    fontWeight: '600',
  },
  spacer: {
    flex: 1,
  },
  shortcutsBox: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    paddingTop: 16,
    gap: 8,
  },
  keyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  keyLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  keyPair: {
    flexDirection: 'row',
    gap: 4,
  },
  themeRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
  },
}));
