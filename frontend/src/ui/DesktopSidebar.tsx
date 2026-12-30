import React, { memo, useCallback } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ReaderThemeMode } from '@scroll/contracts';
import { uiState$ } from '../state/uiState';
import { patchReaderPrefs } from '../storage/prefsHelper';
import { applyReaderThemeMode } from '../unistyles';
import type { AppTab } from './BottomNav';
import { glassSurface } from './glass';
import { Icon, type IconName } from './Icon';
import { Keycap } from './Keycap';
import { resolveEffectiveDark } from './themeUtils';
import { syncWebThemeSurface } from './webTheme';

interface DesktopSidebarProps {
  active?: AppTab;
}

const NAV_ITEMS: readonly {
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
 * Desktop frosted-glass navigation rail (>= 960px) in strict monochrome B&W.
 */
export const DesktopSidebar = memo(function DesktopSidebar({ active }: DesktopSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);
  const activeReader = useSelector(uiState$.activeReader);
  const isDark = resolveEffectiveDark(themeMode);

  const dispatchReaderAction = useCallback(
    (kind: 'jump' | 'note' | 'chapters' | 'grid', index?: number) => {
      const prevSeq = uiState$.pendingReaderAction.peek()?.seq ?? 0;
      uiState$.pendingReaderAction.set({ kind, index, seq: prevSeq + 1 });
    },
    [],
  );

  const handleToggleTheme = useCallback(async () => {
    const current = uiState$.themeMode.peek();
    const next: ReaderThemeMode = resolveEffectiveDark(current) ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    try {
      await patchReaderPrefs({ themeMode: next });
    } catch {
      uiState$.toastMessage.set('Could not save theme');
      setTimeout(() => uiState$.toastMessage.set(null), 1800);
    }
  }, []);

  const progressRatio =
    activeReader && activeReader.slideCount > 0
      ? Math.max(0.02, Math.min(1, (activeReader.slideIndex + 1) / activeReader.slideCount))
      : 0;

  return (
    <View style={[styles.rail, glassSurface(isDark, 'bar')]}>
      <Pressable onPress={() => { if (pathname !== '/library') router.replace('/library'); }} style={styles.brandRow} accessibilityRole="button" accessibilityLabel="Go to Library">
        <View style={styles.brandMark}>
          <Icon name="reels" size={15} color={theme.colors.onPrimary} filled />
        </View>
        <Text style={styles.wordmark}>Scroll</Text>
      </Pressable>

      <View style={styles.navGroup}>
        <Text style={styles.groupLabel}>Workspace</Text>
        {NAV_ITEMS.map((item) => {
          const selected = active === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => {
                if (!selected && pathname !== item.href) router.replace(item.href);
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
                  color={selected ? theme.colors.text : theme.colors.textMuted}
                  filled={selected}
                />
              </View>
              <Text style={[styles.navLabel, selected && styles.navLabelActive]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {activeReader ? (
        <View style={styles.readerSection}>
          <View style={styles.bookCard}>
            <Text style={styles.groupLabelNoPad}>Now reading</Text>
            <Text style={styles.bookTitle} numberOfLines={1}>
              {activeReader.docTitle.replace(/\.pdf$/i, '')}
            </Text>
            <Text style={styles.bookMeta}>
              Sec {activeReader.slideIndex + 1}/{activeReader.slideCount} · p.{activeReader.pageNumber}/{activeReader.pageCount}
            </Text>
            <View style={styles.miniTrack}>
              <View style={[styles.miniFill, { width: `${Math.round(progressRatio * 100)}%` }]} />
            </View>
          </View>

          <View style={styles.chapterSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.groupLabelNoPad}>Contents</Text>
              <Pressable onPress={() => dispatchReaderAction('grid')} hitSlop={6}>
                <Text style={styles.sectionAction}>Grid</Text>
              </Pressable>
            </View>
            {activeReader.chapters.length > 0 ? (
              <ScrollView style={styles.chapterScroll} showsVerticalScrollIndicator={false}>
                {activeReader.chapters.map((chapter, idx) => {
                  const nextStart = activeReader.chapters[idx + 1]?.slideIndex ?? activeReader.slideCount;
                  const isCurrent =
                    activeReader.slideIndex >= chapter.slideIndex && activeReader.slideIndex < nextStart;
                  return (
                    <Pressable
                      key={`${chapter.slideIndex}-${chapter.label}`}
                      onPress={() => dispatchReaderAction('jump', chapter.slideIndex)}
                      style={({ hovered }) => [
                        styles.chapterRow,
                        hovered && !isCurrent && styles.navRowHover,
                        isCurrent && styles.chapterRowActive,
                      ]}
                    >
                      <Text style={[styles.chapterLabel, isCurrent && styles.chapterLabelActive]} numberOfLines={1}>
                        {chapter.label}
                      </Text>
                      <Text style={styles.chapterPage}>p.{chapter.pageNumber}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={styles.emptyMetaText}>No headings found. Press P for grid.</Text>
            )}
          </View>
        </View>
      ) : (
        <View style={styles.spacer} />
      )}

      <View style={styles.shortcutsBox}>
        <Text style={styles.groupLabel}>Shortcuts</Text>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Scroll</Text>
          <View style={styles.keyPair}><Keycap>↑</Keycap><Keycap>↓</Keycap></View>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Search · PDF</Text>
          <View style={styles.keyPair}><Keycap>/</Keycap><Keycap>O</Keycap></View>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Save · Note</Text>
          <View style={styles.keyPair}><Keycap>B</Keycap><Keycap>N</Keycap></View>
        </View>
      </View>

      <Pressable
        onPress={() => void handleToggleTheme()}
        style={({ hovered }) => [styles.themeRow, hovered && styles.navRowHover]}
        accessibilityLabel={`Current theme: ${isDark ? 'Dark' : 'Light'}. Switch theme`}
      >
        <View style={styles.iconSlot}>
          <Icon name={isDark ? 'sun' : 'moon'} size={15} color={theme.colors.text} />
        </View>
        <Text style={styles.themeText}>{isDark ? 'Dark glass' : 'Light glass'}</Text>
        <Text style={styles.themeHint}>{isDark ? 'Light' : 'Dark'}</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  rail: {
    width: 248,
    borderRightWidth: 1,
    borderRightColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassHeader,
    paddingHorizontal: 12,
    paddingVertical: 16,
    gap: 16,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, paddingVertical: 4 },
  brandMark: { width: 28, height: 28, borderRadius: 8, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  wordmark: { fontFamily: theme.fonts.display, color: theme.colors.text, fontSize: 26, lineHeight: 28 },
  navGroup: { gap: 2 },
  groupLabel: { fontFamily: theme.fonts.body, color: theme.colors.textMuted, fontSize: 11, fontWeight: '600', paddingHorizontal: 8, marginBottom: 4 },
  groupLabelNoPad: { fontFamily: theme.fonts.body, color: theme.colors.textMuted, fontSize: 11, fontWeight: '600' },
  navRow: { height: 36, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: 'transparent' },
  navRowHover: { backgroundColor: theme.colors.surfaceVariant },
  navRowActive: { backgroundColor: theme.colors.glassCardStrong, borderColor: theme.colors.glassBorder },
  iconSlot: { width: 18, alignItems: 'center', justifyContent: 'center' },
  navLabel: { fontFamily: theme.fonts.body, color: theme.colors.textSecondary, fontSize: 14, fontWeight: '500' },
  navLabelActive: { color: theme.colors.text, fontWeight: '600' },
  readerSection: { flex: 1, minHeight: 0, gap: 12, borderTopWidth: 1, borderTopColor: theme.colors.glassBorder, paddingTop: 14 },
  bookCard: { gap: 4, paddingHorizontal: 8 },
  bookTitle: { fontFamily: theme.fonts.body, color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  bookMeta: { fontFamily: theme.fonts.mono, color: theme.colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  miniTrack: { height: 3, marginTop: 4, borderRadius: 2, backgroundColor: theme.colors.surfaceContainer, overflow: 'hidden' },
  miniFill: { height: '100%', backgroundColor: theme.colors.primary, borderRadius: 2 },
  chapterSection: { flex: 1, minHeight: 0, gap: 4 },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, marginBottom: 2 },
  sectionAction: { fontFamily: theme.fonts.mono, fontSize: 11, color: theme.colors.textSecondary },
  chapterScroll: { flex: 1, minHeight: 0 },
  chapterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 },
  chapterRowActive: { backgroundColor: theme.colors.glassCardStrong, borderWidth: 1, borderColor: theme.colors.glassBorder },
  chapterLabel: { flex: 1, fontFamily: theme.fonts.body, fontSize: 12, color: theme.colors.textSecondary },
  chapterLabelActive: { color: theme.colors.text, fontWeight: '600' },
  chapterPage: { fontFamily: theme.fonts.mono, fontSize: 10, color: theme.colors.textMuted, fontVariant: ['tabular-nums'] },
  emptyMetaText: { fontFamily: theme.fonts.body, fontSize: 12, color: theme.colors.textMuted, paddingHorizontal: 8 },
  spacer: { flex: 1 },
  shortcutsBox: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorder, paddingTop: 12, gap: 6 },
  keyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  keyLabel: { fontFamily: theme.fonts.body, color: theme.colors.textMuted, fontSize: 11 },
  keyPair: { flexDirection: 'row', gap: 4 },
  themeRow: { height: 36, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.glassBorder, backgroundColor: theme.colors.glassCard },
  themeText: { flex: 1, fontFamily: theme.fonts.body, color: theme.colors.text, fontSize: 12, fontWeight: '600' },
  themeHint: { fontFamily: theme.fonts.mono, color: theme.colors.textMuted, fontSize: 11 },
}));