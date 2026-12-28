import React, { useCallback, useEffect } from 'react';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  FONT_SCALE_PRESETS,
  type CardDensity,
  type ReaderThemeMode,
} from '@scroll/contracts';
import { uiState$ } from '../../state/uiState';
import { patchReaderPrefs } from '../../storage/prefsHelper';
import { glassSurface } from '../../ui/glass';
import { Icon } from '../../ui/Icon';
import { resolveEffectiveDark } from '../../ui/themeUtils';
import { syncWebThemeSurface } from '../../ui/webTheme';
import { applyReaderThemeMode } from '../../unistyles';

interface ReaderAppearancePopoverProps {
  visible: boolean;
  onClose: () => void;
}

const THEME_OPTIONS: readonly { id: ReaderThemeMode; label: string; hint: string }[] = [
  { id: 'light', label: 'Light', hint: 'Paper' },
  { id: 'system', label: 'System', hint: 'Auto' },
  { id: 'dark', label: 'Dark', hint: 'Night' },
];

const DENSITY_OPTIONS: readonly { id: CardDensity; label: string }[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'airy', label: 'Airy' },
];

const SCALE_LABELS: Record<number, string> = {
  0.9: 'Small',
  1: 'Default',
  1.15: 'Large',
  1.3: 'XL',
};

/**
 * Monochrome frosted-glass appearance sheet triggered from the Reader `Type` control.
 */
export function ReaderAppearancePopover({ visible, onClose }: ReaderAppearancePopoverProps) {
  const { theme } = useUnistyles();
  const insets = useSafeAreaInsets();
  const themeMode = useSelector(uiState$.themeMode);
  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const isDark = resolveEffectiveDark(themeMode);

  const setTheme = useCallback((mode: ReaderThemeMode) => {
    uiState$.themeMode.set(mode);
    applyReaderThemeMode(mode);
    syncWebThemeSurface(mode);
    void patchReaderPrefs({ themeMode: mode }).catch(() => undefined);
  }, []);

  const setScale = useCallback((nextScale: number) => {
    const clamped = Math.max(0.85, Math.min(1.45, Math.round(nextScale * 20) / 20));
    uiState$.fontScale.set(clamped);
    void patchReaderPrefs({ fontScale: clamped }).catch(() => undefined);
  }, []);

  const setDensity = useCallback((next: CardDensity) => {
    uiState$.density.set(next);
    void patchReaderPrefs({ density: next }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, visible]);

  const toggleRail = useCallback(() => {
    const next = !uiState$.showRightRail.peek();
    uiState$.showRightRail.set(next);
    void patchReaderPrefs({ showRightRail: next }).catch(() => undefined);
  }, []);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(20, insets.bottom + 16) },
            glassSurface(isDark, 'modal'),
          ]}
        >
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Icon name="type" size={16} color={theme.colors.text} />
              <Text style={styles.title}>Reading appearance</Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityLabel="Close appearance settings"
            >
              <Icon name="close" size={15} color={theme.colors.text} />
            </Pressable>
          </View>

          <View style={styles.group}>
            <Text style={styles.groupLabel}>Surface</Text>
            <View style={styles.themeGrid}>
              {THEME_OPTIONS.map((opt) => {
                const selected = themeMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setTheme(opt.id)}
                    style={[styles.themeCard, selected && styles.themeCardActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <View
                      style={[
                        styles.swatch,
                        opt.id === 'light'
                          ? styles.swatchLight
                          : opt.id === 'dark'
                            ? styles.swatchDark
                            : styles.swatchSystem,
                      ]}
                    />
                    <Text style={[styles.themeLabel, selected && styles.textOnActive]}>
                      {opt.label}
                    </Text>
                    <Text style={[styles.themeHint, selected && styles.hintOnActive]}>
                      {opt.hint}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.group}>
            <View style={styles.labelRow}>
              <Text style={styles.groupLabel}>Text size</Text>
              <Text style={styles.monoValue}>{Math.round(fontScale * 100)}%</Text>
            </View>
            <View style={styles.segmentBar}>
              {FONT_SCALE_PRESETS.map((preset) => {
                const selected = Math.abs(fontScale - preset) < 0.025;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => setScale(preset)}
                    style={[styles.segmentBtn, selected && styles.segmentBtnActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.segmentText, selected && styles.textOnActive]}>
                      {SCALE_LABELS[preset] ?? `${Math.round(preset * 100)}%`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {Platform.OS === 'web' ? (
              <div style={{ paddingTop: 6, paddingBottom: 2 }}>
                <input
                  type="range"
                  className="scroll-range"
                  aria-label="Adjust reading text size"
                  min={0.85}
                  max={1.45}
                  step={0.05}
                  value={fontScale}
                  onChange={(e) => setScale(Number(e.currentTarget.value))}
                />
              </div>
            ) : null}
          </View>

          <View style={styles.group}>
            <Text style={styles.groupLabel}>Spacing density</Text>
            <View style={styles.segmentBar}>
              {DENSITY_OPTIONS.map((opt) => {
                const selected = density === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setDensity(opt.id)}
                    style={[styles.segmentBtn, selected && styles.segmentBtnActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.segmentText, selected && styles.textOnActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <Pressable
            onPress={toggleRail}
            style={styles.toggleRow}
            accessibilityRole="switch"
            accessibilityState={{ checked: showRightRail }}
          >
            <Text style={styles.toggleLabel}>Right action rail</Text>
            <View style={[styles.pill, showRightRail && styles.pillOn]}>
              <Text style={[styles.pillText, showRightRail && styles.textOnActive]}>
                {showRightRail ? 'On' : 'Off'}
              </Text>
            </View>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create((theme) => ({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.34)',
  },
  dismiss: {
    flex: 1,
    width: '100%',
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: theme.colors.glassCardStrong,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontFamily: theme.fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.text,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  group: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  groupLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  monoValue: {
    fontFamily: theme.fonts.mono,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text,
    fontVariant: ['tabular-nums'],
  },
  themeGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  themeCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 4,
  },
  themeCardActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  swatch: {
    width: 24,
    height: 16,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
  },
  swatchLight: {
    backgroundColor: '#FFFFFF',
  },
  swatchDark: {
    backgroundColor: '#111113',
  },
  swatchSystem: {
    backgroundColor: '#8A8A93',
  },
  themeLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text,
  },
  themeHint: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    color: theme.colors.textMuted,
  },
  hintOnActive: {
    color: theme.colors.onPrimary,
    opacity: 0.78,
  },
  segmentBar: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: theme.colors.primary,
  },
  segmentText: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  textOnActive: {
    color: theme.colors.onPrimary,
    fontWeight: '600',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  toggleLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.text,
  },
  pill: {
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  pillOn: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  pillText: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
}));