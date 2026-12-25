import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  DAILY_GOAL_PRESETS,
  FONT_SCALE_PRESETS,
  PDF_SECURITY_LIMITS,
  type CardDensity,
  type ReaderPrefs,
  type ReaderThemeMode,
} from '@scroll/contracts';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import { Icon } from '../src/ui/Icon';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { applyReaderThemeMode } from '../src/unistyles';

const THEME_OPTIONS: readonly { id: ReaderThemeMode; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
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

export default function SettingsScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();

  const themeMode = useSelector(uiState$.themeMode);
  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const dailyGoal = useSelector(uiState$.dailyGoal);

  const [counts, setCounts] = useState({ docs: 0, bookmarks: 0, notes: 0 });
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    Promise.all([
      scrollRepository.listDocuments(),
      scrollRepository.listBookmarks(),
      scrollRepository.listNotes(),
    ])
      .then(([docs, bms, notes]) => {
        setCounts({ docs: docs.length, bookmarks: bms.length, notes: notes.length });
      })
      .catch(() => {});
  }, []);

  const persistPatch = useCallback(async (patch: Partial<ReaderPrefs>) => {
    const current = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...current, ...patch });
  }, []);

  const setTheme = useCallback(
    (mode: ReaderThemeMode) => {
      uiState$.themeMode.set(mode);
      applyReaderThemeMode(mode);
      void persistPatch({ themeMode: mode });
    },
    [persistPatch],
  );

  const setScale = useCallback(
    (nextScale: number) => {
      uiState$.fontScale.set(nextScale);
      void persistPatch({ fontScale: nextScale });
    },
    [persistPatch],
  );

  const setDensity = useCallback(
    (next: CardDensity) => {
      uiState$.density.set(next);
      void persistPatch({ density: next });
    },
    [persistPatch],
  );

  const setGoal = useCallback(
    (next: number) => {
      uiState$.dailyGoal.set(next);
      void persistPatch({ dailyGoal: next });
    },
    [persistPatch],
  );

  const toggleRail = useCallback(() => {
    const next = !uiState$.showRightRail.peek();
    uiState$.showRightRail.set(next);
    void persistPatch({ showRightRail: next });
  }, [persistPatch]);

  const toggleDoubleTap = useCallback(() => {
    const next = !uiState$.doubleTapBookmark.peek();
    uiState$.doubleTapBookmark.set(next);
    void persistPatch({ doubleTapBookmark: next });
  }, [persistPatch]);

  const handleResetStats = useCallback(async () => {
    await scrollRepository.resetStats();
    uiState$.statsRevision.set((prev) => prev + 1);
    setConfirmReset(false);
  }, []);

  return (
    <ResponsiveShell maxWidth={420}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          style={styles.circleBtn}
          accessibilityLabel="Back"
        >
          <Icon name="back" size={16} color={theme.colors.text} />
        </Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={styles.spacer} />
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>APPEARANCE</Text>
          <View style={styles.optionRow}>
            {THEME_OPTIONS.map((opt) => {
              const selected = themeMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setTheme(opt.id)}
                  style={selected ? styles.optionActive : styles.option}
                >
                  <Text style={selected ? styles.optionActiveText : styles.optionText}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>TEXT SIZE</Text>
          <View style={styles.optionRow}>
            {FONT_SCALE_PRESETS.map((preset) => {
              const selected = Math.abs(fontScale - preset) < 0.02;
              return (
                <Pressable
                  key={preset}
                  onPress={() => setScale(preset)}
                  style={selected ? styles.optionActive : styles.option}
                >
                  <Text style={selected ? styles.optionActiveText : styles.optionText}>
                    {SCALE_LABELS[preset] ?? `${Math.round(preset * 100)}%`}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.previewBox}>
            <Text
              style={[
                styles.previewTitle,
                { fontSize: Math.round(24 * fontScale), lineHeight: Math.round(28 * fontScale) },
              ]}
            >
              Calm monochrome focus
            </Text>
            <Text
              style={[
                styles.previewBody,
                { fontSize: Math.round(15 * fontScale), lineHeight: Math.round(22 * fontScale) },
              ]}
            >
              Paper light and ink dark keep every vertical slide effortless to read.
            </Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>CARD DENSITY</Text>
          <View style={styles.optionRow}>
            {DENSITY_OPTIONS.map((opt) => {
              const selected = density === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setDensity(opt.id)}
                  style={selected ? styles.optionActive : styles.option}
                >
                  <Text style={selected ? styles.optionActiveText : styles.optionText}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>DAILY SLIDE GOAL</Text>
          <View style={styles.optionRow}>
            {DAILY_GOAL_PRESETS.map((goal) => {
              const selected = dailyGoal === goal;
              return (
                <Pressable
                  key={goal}
                  onPress={() => setGoal(goal)}
                  style={selected ? styles.optionActive : styles.option}
                >
                  <Text style={selected ? styles.optionActiveText : styles.optionText}>
                    {goal}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>CONTROLS</Text>
          <ToggleRow label="Right action rail" value={showRightRail} onPress={toggleRail} />
          <ToggleRow
            label="Double-tap to save"
            value={doubleTapBookmark}
            onPress={toggleDoubleTap}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>LOCAL STORAGE</Text>
          <View style={styles.infoBox}>
            <Text style={styles.infoLine}>Documents: {counts.docs}</Text>
            <Text style={styles.infoLine}>Saved: {counts.bookmarks}</Text>
            <Text style={styles.infoLine}>Notes: {counts.notes}</Text>
            <Text style={styles.infoLine}>
              Max PDF: {Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024))} MB · Bitmap cap:{' '}
              {PDF_SECURITY_LIMITS.maxBitmapWidthPx}px
            </Text>
          </View>

          {confirmReset ? (
            <View style={styles.optionRow}>
              <Pressable onPress={() => void handleResetStats()} style={styles.optionActive}>
                <Text style={styles.optionActiveText}>Confirm reset</Text>
              </Pressable>
              <Pressable onPress={() => setConfirmReset(false)} style={styles.option}>
                <Text style={styles.optionText}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable onPress={() => setConfirmReset(true)} style={styles.option}>
              <Text style={styles.optionText}>Reset reading streak &amp; stats</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>KEYBOARD SHORTCUTS (WEB)</Text>
          <View style={styles.infoBox}>
            <Text style={styles.infoLine}>↑ / ↓ · j / k · Space — previous / next</Text>
            <Text style={styles.infoLine}>l — like · b — save · n — note · p — jump</Text>
          </View>
        </View>
      </ScrollView>
    </ResponsiveShell>
  );
}

function ToggleRow({
  label,
  value,
  onPress,
}: {
  label: string;
  value: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.toggleRow}>
      <Text style={styles.toggleLabel}>{label}</Text>
      <View style={value ? styles.togglePillOn : styles.togglePillOff}>
        <Text style={value ? styles.togglePillTextOn : styles.togglePillTextOff}>
          {value ? 'On' : 'Off'}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.page,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
  },
  spacer: {
    width: 36,
  },
  body: {
    padding: theme.spacing.page,
    gap: 22,
    paddingBottom: 40,
  },
  section: {
    gap: 10,
  },
  sectionLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    letterSpacing: 0.4,
    fontWeight: '500',
  },
  optionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  option: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.full,
    paddingVertical: 9,
    alignItems: 'center',
  },
  optionText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  optionActive: {
    flex: 1,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingVertical: 9,
    alignItems: 'center',
  },
  optionActiveText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  previewBox: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 6,
  },
  previewTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
  },
  previewBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  toggleLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
  togglePillOn: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  togglePillOff: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: theme.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  togglePillTextOn: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  togglePillTextOff: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  infoBox: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.md,
    padding: 14,
    gap: 6,
  },
  infoLine: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
}));
