import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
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
import {
  applyPendingPwaUpdate,
  getPwaStatus,
  subscribePwaStatus,
  type PwaStatus,
} from '../src/pwa/registerPwa';
import { scrollRepository } from '../src/storage/repository';
import {
  getWebStorageDiagnostics,
  requestWebPersistentStorage,
  type WebStorageDiagnosticsSummary,
} from '../src/storage/webControls';
import { Icon } from '../src/ui/Icon';
import { Keycap } from '../src/ui/Keycap';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { syncWebThemeSurface } from '../src/ui/webTheme';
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
  const { width } = useWindowDimensions();
  const isWide = width >= 860;

  const themeMode = useSelector(uiState$.themeMode);
  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const dailyGoal = useSelector(uiState$.dailyGoal);

  const [counts, setCounts] = useState({ docs: 0, bookmarks: 0, notes: 0 });
  const [confirmReset, setConfirmReset] = useState(false);
  const [webDiag, setWebDiag] = useState<WebStorageDiagnosticsSummary | null>(null);
  const [persistNotice, setPersistNotice] = useState<string | null>(null);
  const [pwaStatus, setPwaStatus] = useState<PwaStatus>(() => getPwaStatus());

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      scrollRepository.listDocuments(),
      scrollRepository.listBookmarks(),
      scrollRepository.listNotes(),
    ])
      .then(([docs, bms, notes]) => {
        if (!cancelled) {
          setCounts({ docs: docs.length, bookmarks: bms.length, notes: notes.length });
        }
      })
      .catch(() => undefined);

    if (Platform.OS === 'web') {
      void getWebStorageDiagnostics()
        .then((diag) => {
          if (!cancelled) setWebDiag(diag);
        })
        .catch(() => undefined);
    }

    const unsubscribe = subscribePwaStatus((status) => {
      if (!cancelled) setPwaStatus(status);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleRequestPersist = useCallback(async () => {
    const granted = await requestWebPersistentStorage();
    setPersistNotice(
      granted
        ? 'Persistent storage enabled.'
        : 'Browser kept storage as best-effort.',
    );
    const diag = await getWebStorageDiagnostics().catch(() => null);
    if (diag) setWebDiag(diag);
  }, []);

  const handleApplyPwaUpdate = useCallback(() => {
    const sent = applyPendingPwaUpdate();
    if (!sent || typeof window === 'undefined') {
      return;
    }
    let reloaded = false;
    const reloadOnce = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (sw && typeof sw.addEventListener === 'function') {
      sw.addEventListener('controllerchange', reloadOnce, { once: true });
    }
    setTimeout(reloadOnce, 1500);
  }, []);

  const persistPatch = useCallback(async (patch: Partial<ReaderPrefs>) => {
    const current = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...current, ...patch });
  }, []);

  const setTheme = useCallback(
    (mode: ReaderThemeMode) => {
      uiState$.themeMode.set(mode);
      applyReaderThemeMode(mode);
      syncWebThemeSurface(mode);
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
    <ResponsiveShell activeNav="settings" variant="workspace">
      <View style={[styles.header, isWide && styles.headerWide]}>
        <Pressable
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/library');
            }
          }}
          style={styles.circleBtn}
          accessibilityLabel="Back"
        >
          <Icon name="back" size={16} color={theme.colors.text} />
        </Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={styles.spacer} />
      </View>

      <ScrollView contentContainerStyle={[styles.body, isWide && styles.bodyWide]}>
        <View style={isWide ? styles.gridRow : styles.stack}>
          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Appearance</Text>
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

          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Card density</Text>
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
        </View>

        <View style={styles.panel}>
          <Text style={styles.sectionLabel}>Text size</Text>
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

        <View style={isWide ? styles.gridRow : styles.stack}>
          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Daily slide goal</Text>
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

          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Controls</Text>
            <ToggleRow label="Right action rail" value={showRightRail} onPress={toggleRail} />
            <ToggleRow
              label="Double-tap to save"
              value={doubleTapBookmark}
              onPress={toggleDoubleTap}
            />
          </View>
        </View>

        <View style={isWide ? styles.gridRow : styles.stack}>
          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Local storage</Text>
            <View style={styles.infoBox}>
              <Text style={styles.infoLine}>Documents: {counts.docs}</Text>
              <Text style={styles.infoLine}>Saved: {counts.bookmarks}</Text>
              <Text style={styles.infoLine}>Notes: {counts.notes}</Text>
              <Text style={styles.infoLine}>
                Max PDF: {Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024))} MB · Bitmap cap:{' '}
                {PDF_SECURITY_LIMITS.maxBitmapWidthPx}px
              </Text>
              {Platform.OS === 'web' && webDiag?.supported ? (
                <>
                  <Text style={styles.infoLine}>
                    Cached originals: {webDiag.blobCount} (
                    {(webDiag.blobTotalBytes / (1024 * 1024)).toFixed(1)} MB)
                  </Text>
                  {webDiag.usageBytes !== null && webDiag.quotaBytes !== null ? (
                    <Text style={styles.infoLine}>
                      Browser quota: {(webDiag.usageBytes / (1024 * 1024)).toFixed(1)} /{' '}
                      {(webDiag.quotaBytes / (1024 * 1024)).toFixed(0)} MB (
                      {webDiag.persisted ? 'Persistent' : 'Best-effort'})
                    </Text>
                  ) : null}
                  {webDiag.pendingDeletions > 0 || webDiag.cleanupErrors.length > 0 ? (
                    <Text style={styles.infoLine}>
                      Pending cleanup: {webDiag.pendingDeletions} · Errors:{' '}
                      {webDiag.cleanupErrors.length}
                    </Text>
                  ) : null}
                  {webDiag.prefsCorrupt || webDiag.statsCorrupt ? (
                    <Text style={styles.infoLine}>
                      Recovered corrupt local preference/stat record.
                    </Text>
                  ) : null}
                </>
              ) : null}
              {persistNotice ? <Text style={styles.infoLine}>{persistNotice}</Text> : null}
              {Platform.OS === 'web' && pwaStatus.lastError ? (
                <Text style={styles.infoLine}>Offline cache: {pwaStatus.lastError}</Text>
              ) : null}
            </View>

            {Platform.OS === 'web' && pwaStatus.updateAvailable ? (
              <Pressable onPress={handleApplyPwaUpdate} style={styles.optionActive}>
                <Text style={styles.optionActiveText}>Update ready — Reload app</Text>
              </Pressable>
            ) : null}

            {Platform.OS === 'web' && webDiag?.supported && !webDiag.persisted ? (
              <Pressable onPress={() => void handleRequestPersist()} style={styles.resetBtn}>
                <Text style={styles.resetBtnText}>Keep offline storage persistent</Text>
              </Pressable>
            ) : null}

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
              <Pressable onPress={() => setConfirmReset(true)} style={styles.resetBtn}>
                <Text style={styles.resetBtnText}>Reset reading streak and stats</Text>
              </Pressable>
            )}
          </View>

          <View style={[styles.panel, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>Keyboard shortcuts</Text>
            <View style={styles.shortcutList}>
              <ShortcutRow label="Previous / next slide" keys={['↑', '↓']} />
              <ShortcutRow label="Search slides and notes" keys={['/', '⌘K']} />
              <ShortcutRow label="Original PDF page" keys={['O']} />
              <ShortcutRow label="Jump to slide grid" keys={['P']} />
              <ShortcutRow label="Like · Save · Note" keys={['L', 'B', 'N']} />
              <ShortcutRow label="Close sheet or modal" keys={['Esc']} />
            </View>
          </View>
        </View>
      </ScrollView>
    </ResponsiveShell>
  );
}

function ShortcutRow({ label, keys }: { label: string; keys: readonly string[] }) {
  return (
    <View style={styles.shortcutRow}>
      <Text style={styles.shortcutLabel}>{label}</Text>
      <View style={styles.shortcutKeys}>
        {keys.map((k) => (
          <Keycap key={k}>{k}</Keycap>
        ))}
      </View>
    </View>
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
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  headerWide: {
    paddingHorizontal: 32,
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
    fontSize: 28,
    lineHeight: 32,
  },
  spacer: {
    width: 36,
  },
  body: {
    padding: 16,
    gap: 16,
    paddingBottom: 40,
  },
  bodyWide: {
    padding: 32,
    gap: 20,
  },
  stack: {
    gap: 16,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 16,
    alignItems: 'stretch',
  },
  half: {
    flex: 1,
  },
  panel: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  sectionLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  optionRow: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
  },
  option: {
    flex: 1,
    borderRadius: 6,
    paddingVertical: 8,
    alignItems: 'center',
  },
  optionText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  optionActive: {
    flex: 1,
    backgroundColor: theme.colors.primary,
    borderRadius: 6,
    paddingVertical: 8,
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
    borderRadius: 10,
    padding: 16,
    gap: 8,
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
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toggleLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
  togglePillOn: {
    backgroundColor: theme.colors.primary,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  togglePillOff: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 6,
    paddingHorizontal: 10,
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
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  infoLine: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  resetBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  resetBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  shortcutList: {
    gap: 8,
  },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  shortcutLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
  },
  shortcutKeys: {
    flexDirection: 'row',
    gap: 4,
  },
}));
