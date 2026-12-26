import React, { memo, useCallback } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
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
  { id: 'reels', label: 'Scroll', icon: 'reels', href: '/' },
  { id: 'library', label: 'Library', icon: 'library', href: '/library' },
  { id: 'convert', label: 'Convert', icon: 'convert', href: '/convert' },
  { id: 'saved', label: 'Saved', icon: 'saved', href: '/saved' },
  { id: 'settings', label: 'Settings', icon: 'settings', href: '/settings' },
];

/**
 * Desktop navigation rail (>= 960px):
 * - Primary workspace navigation
 * - Active book progress, chapter quick-jump list, and current passage note preview
 * - Compact keyboard shortcuts + unambiguous active theme toggle
 */
export const DesktopSidebar = memo(function DesktopSidebar({
  active,
}: DesktopSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);
  const activeReader = useSelector(uiState$.activeReader);
  const isDark = themeMode === 'dark';

  const dispatchReaderAction = useCallback(
    (kind: 'jump' | 'note' | 'chapters' | 'grid', index?: number) => {
      const prevSeq = uiState$.pendingReaderAction.peek()?.seq ?? 0;
      uiState$.pendingReaderAction.set({ kind, index, seq: prevSeq + 1 });
    },
    [],
  );

  const handleToggleTheme = useCallback(async () => {
    const current = uiState$.themeMode.peek();
    const next: ReaderThemeMode = current === 'dark' ? 'light' : 'dark';
    uiState$.themeMode.set(next);
    applyReaderThemeMode(next);
    syncWebThemeSurface(next);
    const prefs = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...prefs, themeMode: next });
  }, []);

  const progressRatio =
    activeReader && activeReader.slideCount > 0
      ? Math.max(0.02, Math.min(1, (activeReader.slideIndex + 1) / activeReader.slideCount))
      : 0;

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
                if (pathname !== item.href) {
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

      {activeReader ? (
        <View style={styles.readerSection}>
          <View style={styles.bookCard}>
            <Text style={styles.groupLabelNoPad}>Now reading</Text>
            <Text style={styles.bookTitle} numberOfLines={1}>
              {activeReader.docTitle}
            </Text>
            <Text style={styles.bookMeta}>
              Slide {activeReader.slideIndex + 1} / {activeReader.slideCount} · Page{' '}
              {activeReader.pageNumber} / {activeReader.pageCount}
            </Text>
            <View style={styles.miniProgressTrack}>
              <View
                style={[
                  styles.miniProgressFill,
                  { width: `${Math.round(progressRatio * 100)}%` },
                ]}
              />
            </View>
          </View>

          <View style={styles.chapterSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.groupLabelNoPad}>Chapters</Text>
              <Pressable
                onPress={() => dispatchReaderAction('grid')}
                hitSlop={6}
              >
                <Text style={styles.sectionAction}>Slide grid</Text>
              </Pressable>
            </View>
            {activeReader.chapters.length > 0 ? (
              <ScrollView
                style={styles.chapterScroll}
                showsVerticalScrollIndicator={false}
              >
                {activeReader.chapters.map((chapter, idx) => {
                  const nextStart =
                    activeReader.chapters[idx + 1]?.slideIndex ?? activeReader.slideCount;
                  const isCurrent =
                    activeReader.slideIndex >= chapter.slideIndex &&
                    activeReader.slideIndex < nextStart;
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
                      <Text
                        style={[
                          styles.chapterLabel,
                          isCurrent && styles.chapterLabelActive,
                        ]}
                        numberOfLines={1}
                      >
                        {chapter.label}
                      </Text>
                      <Text style={styles.chapterPage}>p.{chapter.pageNumber}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={styles.emptyMetaText}>
                No chapter headings detected. Use Slide grid (P) to jump directly.
              </Text>
            )}
          </View>

          <Pressable
            onPress={() => dispatchReaderAction('note')}
            style={({ hovered }) => [styles.noteBox, hovered && styles.navRowHover]}
          >
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.groupLabelNoPad}>
                {activeReader.currentNote ? 'Passage note' : 'Add note'}
              </Text>
              <Text style={styles.sectionAction}>
                {activeReader.currentNote ? 'Edit' : 'N'}
              </Text>
            </View>
            {activeReader.currentNote ? (
              <Text style={styles.notePreview} numberOfLines={3}>
                {activeReader.currentNote}
              </Text>
            ) : (
              <Text style={styles.emptyMetaText}>
                {activeReader.currentLiked || activeReader.currentSaved
                  ? [
                      activeReader.currentLiked ? 'Liked' : null,
                      activeReader.currentSaved ? 'Saved' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'No note on this slide yet.'}
              </Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View style={styles.spacer} />
      )}

      <View style={styles.shortcutsBox}>
        <Text style={styles.groupLabel}>Keyboard</Text>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Prev / Next slide</Text>
          <View style={styles.keyPair}>
            <Keycap>↑</Keycap>
            <Keycap>↓</Keycap>
          </View>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Chapters · Grid</Text>
          <View style={styles.keyPair}>
            <Keycap>C</Keycap>
            <Keycap>P</Keycap>
          </View>
        </View>
        <View style={styles.keyRow}>
          <Text style={styles.keyLabel}>Search · PDF</Text>
          <View style={styles.keyPair}>
            <Keycap>/</Keycap>
            <Keycap>O</Keycap>
          </View>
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
        accessibilityLabel={`Current theme: ${isDark ? 'Dark' : 'Light'}. Switch to ${isDark ? 'Light' : 'Dark'}`}
      >
        <View style={styles.iconSlot}>
          <Icon
            name={isDark ? 'moon' : 'sun'}
            size={15}
            color={theme.colors.text}
          />
        </View>
        <Text style={styles.themeActiveText}>
          Theme: {isDark ? 'Dark' : 'Light'}
        </Text>
        <Text style={styles.themeSwitchHint}>{isDark ? '→ Light' : '→ Dark'}</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  rail: {
    width: 248,
    borderRightWidth: 1,
    borderRightColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.canvas,
    paddingHorizontal: 14,
    paddingVertical: 16,
    gap: 16,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
  },
  brandMark: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
    fontWeight: '400',
  },
  navGroup: {
    gap: 3,
  },
  groupLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    paddingHorizontal: 8,
    marginBottom: 2,
  },
  groupLabelNoPad: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
  },
  navRow: {
    height: 34,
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
    width: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '500',
  },
  navLabelActive: {
    color: theme.colors.text,
    fontWeight: '600',
  },
  readerSection: {
    flex: 1,
    minHeight: 0,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    paddingTop: 14,
  },
  bookCard: {
    gap: 4,
    paddingHorizontal: 8,
  },
  bookTitle: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  bookMeta: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  miniProgressTrack: {
    height: 3,
    marginTop: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.surfaceContainer,
    overflow: 'hidden',
  },
  miniProgressFill: {
    height: '100%',
    backgroundColor: theme.colors.primary,
  },
  chapterSection: {
    flex: 1,
    minHeight: 0,
    gap: 6,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  sectionAction: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    color: theme.colors.textSecondary,
  },
  chapterScroll: {
    flex: 1,
    minHeight: 0,
  },
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  chapterRowActive: {
    backgroundColor: theme.colors.surfaceVariant,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
  },
  chapterLabel: {
    flex: 1,
    fontFamily: theme.fonts.body,
    fontSize: 12,
    color: theme.colors.textSecondary,
  },
  chapterLabelActive: {
    color: theme.colors.text,
    fontWeight: '600',
  },
  chapterPage: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  noteBox: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    paddingVertical: 8,
    gap: 4,
  },
  notePreview: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.text,
    paddingHorizontal: 8,
  },
  emptyMetaText: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: theme.colors.textSecondary,
    paddingHorizontal: 8,
  },
  spacer: {
    flex: 1,
  },
  shortcutsBox: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    paddingTop: 12,
    gap: 6,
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
    fontSize: 11,
    lineHeight: 15,
  },
  keyPair: {
    flexDirection: 'row',
    gap: 4,
  },
  themeRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
  },
  themeActiveText: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  themeSwitchHint: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
  },
}));
