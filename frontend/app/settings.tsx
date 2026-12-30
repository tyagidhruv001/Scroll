import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet } from 'react-native-unistyles';
import {
  DAILY_GOAL_PRESETS,
  FONT_SCALE_PRESETS,
  PDF_SECURITY_LIMITS,
  type CardDensity,
  type ReaderThemeMode,
} from '@scroll/contracts';
import { uiState$ } from '../src/state/uiState';
import {
  applyPendingPwaUpdate,
  getPwaStatus,
  subscribePwaStatus,
  type PwaStatus,
} from '../src/pwa/registerPwa';
import { patchReaderPrefs } from '../src/storage/prefsHelper';
import { scrollRepository } from '../src/storage/repository';
import {
  getWebStorageDiagnostics,
  requestWebPersistentStorage,
  type WebStorageDiagnosticsSummary,
} from '../src/storage/webControls';
import { BottomNav } from '../src/ui/BottomNav';
import { glassSurface } from '../src/ui/glass';
import { GlassHeader } from '../src/ui/GlassHeader';
import { Keycap } from '../src/ui/Keycap';
import { ToastBanner } from '../src/ui/ReaderSheets';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';
import { resolveEffectiveDark } from '../src/ui/themeUtils';
import { syncWebThemeSurface } from '../src/ui/webTheme';
import { applyReaderThemeMode } from '../src/unistyles';

const THEME_OPTIONS: readonly { id: ReaderThemeMode; label: string; hint: string }[] = [
  { id: 'light', label: 'Paper', hint: 'Light glass' },
  { id: 'system', label: 'Slate', hint: 'System auto' },
  { id: 'dark', label: 'Night', hint: 'Dark glass' },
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
  const { width } = useWindowDimensions();
  const isWide = width >= 860;

  const themeMode = useSelector(uiState$.themeMode);
  const fontScale = useSelector(uiState$.fontScale);
  const density = useSelector(uiState$.density);
  const showRightRail = useSelector(uiState$.showRightRail);
  const doubleTapBookmark = useSelector(uiState$.doubleTapBookmark);
  const dailyGoal = useSelector(uiState$.dailyGoal);
  const isDark = resolveEffectiveDark(themeMode);

  const [counts, setCounts] = useState({ docs: 0, bookmarks: 0, notes: 0 });
  const [confirmReset, setConfirmReset] = useState(false);
  const [webDiag, setWebDiag] = useState<WebStorageDiagnosticsSummary | null>(null);
  const [persistNotice, setPersistNotice] = useState<string | null>(null);
  const [pwaStatus, setPwaStatus] = useState<PwaStatus>(() => getPwaStatus());
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2000);
  }, []);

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
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    };
  }, []);

  const handleRequestPersist = useCallback(async () => {
    try {
      const granted = await requestWebPersistentStorage();
      setPersistNotice(
        granted
          ? 'Persistent storage enabled.'
          : 'Browser kept storage as best-effort.',
      );
      const diag = await getWebStorageDiagnostics().catch(() => null);
      if (diag) setWebDiag(diag);
    } catch {
      setPersistNotice('Could not request persistent storage.');
      showToast('Storage request failed');
    }
  }, [showToast]);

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
    reloadTimerRef.current = setTimeout(reloadOnce, 1500);
  }, []);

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

  const setGoal = useCallback((next: number) => {
    uiState$.dailyGoal.set(next);
    void patchReaderPrefs({ dailyGoal: next }).catch(() => undefined);
  }, []);

  const toggleRail = useCallback(() => {
    const next = !uiState$.showRightRail.peek();
    uiState$.showRightRail.set(next);
    void patchReaderPrefs({ showRightRail: next }).catch(() => undefined);
  }, []);

  const toggleDoubleTap = useCallback(() => {
    const next = !uiState$.doubleTapBookmark.peek();
    uiState$.doubleTapBookmark.set(next);
    void patchReaderPrefs({ doubleTapBookmark: next }).catch(() => undefined);
  }, []);

  const handleResetStats = useCallback(async () => {
    try {
      await scrollRepository.resetStats();
      uiState$.statsRevision.set((prev) => prev + 1);
      setConfirmReset(false);
      showToast('Reading stats reset');
    } catch {
      showToast('Could not reset stats');
    }
  }, [showToast]);

  const previewLineMult = density === 'compact' ? 1.32 : density === 'airy' ? 1.62 : 1.48;
  const quotaPct =
    webDiag?.usageBytes !== null &&
    webDiag?.usageBytes !== undefined &&
    webDiag?.quotaBytes !== null &&
    webDiag?.quotaBytes !== undefined &&
    webDiag.quotaBytes > 0
      ? Math.max(2, Math.min(100, Math.round((webDiag.usageBytes / webDiag.quotaBytes) * 100)))
      : 0;
  return (
    <ResponsiveShell activeNav="settings" variant="workspace">
      <GlassHeader title="Preferences" isWide={isWide} />

      <ScrollView contentContainerStyle={[styles.body, isWide && styles.bodyWide]}>
        {/* Live Reading Preview */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>LIVE READING PREVIEW</Text>
          <View style={[styles.previewCard, glassSurface(isDark, 'card')]}>
            <Text style={styles.previewKicker}>
              {Math.round(fontScale * 100)}% · {density.toUpperCase()} · {isDark ? 'NIGHT GLASS' : 'PAPER GLASS'}
            </Text>
            <Text
              style={[
                styles.previewTitle,
                { fontSize: Math.round(24 * fontScale), lineHeight: Math.round(29 * fontScale) },
              ]}
            >
              Calm monochrome focus
            </Text>
            <Text
              style={[
                styles.previewBody,
                {
                  fontSize: Math.round(15 * fontScale),
                  lineHeight: Math.round(15 * fontScale * previewLineMult),
                },
              ]}
            >
              Translucent glass layers stay strictly black and white so long-form technical papers remain crisp in daylight or night reading.
            </Text>
          </View>
        </View>

        {/* Typography & Surface */}
        <View style={isWide ? styles.gridRow : styles.stack}>
          <View style={[styles.sectionBlock, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>TYPOGRAPHY</Text>
            <View style={[styles.panel, glassSurface(isDark, 'card')]}>
              <View style={styles.labelRow}>
                <Text style={styles.panelTitle}>Text size</Text>
                <Text style={styles.monoVal}>{Math.round(fontScale * 100)}%</Text>
              </View>
              <View style={styles.optionRow}>
                {FONT_SCALE_PRESETS.map((preset) => {
                  const selected = Math.abs(fontScale - preset) < 0.025;
                  return (
                    <Pressable
                      key={preset}
                      onPress={() => setScale(preset)}
                      style={selected ? styles.optionActive : styles.option}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={selected ? styles.optionActiveText : styles.optionText}>
                        {SCALE_LABELS[preset] ?? `${Math.round(preset * 100)}%`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {Platform.OS === 'web' ? (
                <div style={{ paddingTop: 4, paddingBottom: 2 }}>
                  <input
                    type="range"
                    className="scroll-range"
                    aria-label="Reading text scale slider"
                    min={0.85}
                    max={1.45}
                    step={0.05}
                    value={fontScale}
                    onChange={(e) => setScale(Number(e.currentTarget.value))}
                  />
                </div>
              ) : null}

              <Text style={styles.panelTitle}>Spacing density</Text>
              <View style={styles.optionRow}>
                {DENSITY_OPTIONS.map((opt) => {
                  const selected = density === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => setDensity(opt.id)}
                      style={selected ? styles.optionActive : styles.option}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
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

          <View style={[styles.sectionBlock, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>READING SURFACE</Text>
            <View style={[styles.panel, glassSurface(isDark, 'card')]}>
              <View style={styles.surfaceGrid}>
                {THEME_OPTIONS.map((opt) => {
                  const selected = themeMode === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => setTheme(opt.id)}
                      style={[styles.surfaceCard, selected && styles.surfaceCardActive]}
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
                      <Text style={selected ? styles.optionActiveText : styles.surfaceLabel}>
                        {opt.label}
                      </Text>
                      <Text style={[styles.surfaceHint, selected && styles.surfaceHintActive]}>
                        {opt.hint}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.panelTitle}>Daily slide goal</Text>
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
          </View>
        </View>

        {/* Scroll Controls & Offline Cache */}
        <View style={isWide ? styles.gridRow : styles.stack}>
          <View style={[styles.sectionBlock, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>SCROLL & OFFLINE</Text>
            <View style={[styles.panel, glassSurface(isDark, 'card')]}>
              <ToggleRow label="Right action rail" value={showRightRail} onPress={toggleRail} />
              <ToggleRow
                label="Double-tap to save"
                value={doubleTapBookmark}
                onPress={toggleDoubleTap}
              />

              <View style={styles.infoBox}>
                <View style={styles.labelRow}>
                  <Text style={styles.panelTitle}>Offline library cache</Text>
                  <Text style={styles.monoVal}>{counts.docs} docs</Text>
                </View>
                <Text style={styles.infoLine}>
                  Bookmarks: {counts.bookmarks} · Notes: {counts.notes}
                </Text>
                <Text style={styles.infoLine}>
                  Max PDF: {Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024))} MB · Bitmap cap: {PDF_SECURITY_LIMITS.maxBitmapWidthPx}px
                </Text>
                {Platform.OS === 'web' && webDiag?.supported ? (
                  <>
                    <Text style={styles.infoLine}>
                      Cached originals: {webDiag.blobCount} ({(webDiag.blobTotalBytes / (1024 * 1024)).toFixed(1)} MB)
                    </Text>
                    {webDiag.usageBytes !== null && webDiag.quotaBytes !== null ? (
                      <>
                        <Text style={styles.infoLine}>
                          Browser quota: {(webDiag.usageBytes / (1024 * 1024)).toFixed(1)} / {(webDiag.quotaBytes / (1024 * 1024)).toFixed(0)} MB ({webDiag.persisted ? 'Persistent' : 'Best-effort'})
                        </Text>
                        <View style={styles.quotaTrack}>
                          <View style={[styles.quotaFill, { width: `${quotaPct}%` }]} />
                        </View>
                      </>
                    ) : null}
                    {webDiag.pendingDeletions > 0 || webDiag.cleanupErrors.length > 0 ? (
                      <Text style={styles.infoLine}>
                        Pending cleanup: {webDiag.pendingDeletions} · Errors: {webDiag.cleanupErrors.length}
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
                <Pressable onPress={handleApplyPwaUpdate} style={styles.primaryActionBtn}>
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
          </View>

          <View style={[styles.sectionBlock, isWide && styles.half]}>
            <Text style={styles.sectionLabel}>KEYBOARD SHORTCUTS</Text>
            <View style={[styles.panel, glassSurface(isDark, 'card')]}>
              <View style={styles.shortcutList}>
                <ShortcutRow label="Previous / next slide" keys={['↑', '↓']} />
                <ShortcutRow label="Search slides and notes" keys={['/', '⌘K']} />
                <ShortcutRow label="Original PDF page" keys={['O']} />
                <ShortcutRow label="Jump to slide grid" keys={['P']} />
                <ShortcutRow label="Highlight · Save · Note" keys={['L', 'B', 'N']} />
                <ShortcutRow label="Close sheet or modal" keys={['Esc']} isLast />
              </View>
            </View>
          </View>
        </View>
      </ScrollView>

      <ToastBanner message={toastMsg} />
      <BottomNav active="settings" />
    </ResponsiveShell>
  );
}

function ShortcutRow({
  label,
  keys,
  isLast = false,
}: {
  label: string;
  keys: readonly string[];
  isLast?: boolean;
}) {
  return (
    <View style={[styles.shortcutRow, isLast && styles.shortcutRowLast]}>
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
    <Pressable
      onPress={onPress}
      style={styles.toggleRow}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
    >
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
  body: { padding: 20, gap: 18, paddingBottom: 36 },
  bodyWide: { padding: 32, gap: 20 },
  stack: { gap: 18 },
  gridRow: { flexDirection: 'row', gap: 18, alignItems: 'stretch' },
  half: { flex: 1 },
  sectionBlock: { gap: 8 },
  sectionLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.8,
    color: theme.colors.textMuted,
  },
  previewCard: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: theme.colors.glassBorder,
    borderLeftColor: theme.colors.primary,
    backgroundColor: theme.colors.glassCard,
    borderRadius: 18,
    padding: 20,
    gap: 8,
  },
  previewKicker: {
    fontFamily: theme.fonts.mono,
    fontSize: 10,
    letterSpacing: 0.6,
    color: theme.colors.textMuted,
  },
  previewTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
  },
  previewBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
  },
  panel: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassCard,
    borderRadius: 18,
    padding: 18,
    gap: 12,
  },
  labelRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  panelTitle: { fontFamily: theme.fonts.body, color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  monoVal: { fontFamily: theme.fonts.mono, color: theme.colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  optionRow: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
  },
  option: { flex: 1, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  optionText: { fontFamily: theme.fonts.body, color: theme.colors.textSecondary, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  optionActive: { flex: 1, backgroundColor: theme.colors.primary, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  optionActiveText: { fontFamily: theme.fonts.body, color: theme.colors.onPrimary, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  surfaceGrid: { flexDirection: 'row', gap: 8 },
  surfaceCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 4,
  },
  surfaceCardActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  swatch: { width: 28, height: 18, borderRadius: 5, borderWidth: 1, borderColor: theme.colors.glassBorderStrong },
  swatchLight: { backgroundColor: '#FFFFFF' },
  swatchDark: { backgroundColor: '#111113' },
  swatchSystem: { backgroundColor: '#8A8A93' },
  surfaceLabel: { fontFamily: theme.fonts.body, fontSize: 13, fontWeight: '600', color: theme.colors.text },
  surfaceHint: { fontFamily: theme.fonts.mono, fontSize: 10, color: theme.colors.textMuted },
  surfaceHintActive: { color: theme.colors.onPrimary, opacity: 0.78 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  toggleLabel: { fontFamily: theme.fonts.body, color: theme.colors.text, fontSize: 14, fontWeight: '500' },
  togglePillOn: { backgroundColor: theme.colors.primary, borderRadius: 9999, paddingHorizontal: 10, paddingVertical: 3 },
  togglePillOff: { borderWidth: 1, borderColor: theme.colors.glassBorder, backgroundColor: theme.colors.glassCard, borderRadius: 9999, paddingHorizontal: 10, paddingVertical: 3 },
  togglePillTextOn: { fontFamily: theme.fonts.mono, color: theme.colors.onPrimary, fontSize: 11, fontWeight: '600' },
  togglePillTextOff: { fontFamily: theme.fonts.mono, color: theme.colors.textSecondary, fontSize: 11, fontWeight: '500' },
  infoBox: {
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 12,
    padding: 14,
    gap: 5,
  },
  infoLine: { fontFamily: theme.fonts.mono, color: theme.colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  quotaTrack: { width: '100%', height: 5, borderRadius: 9999, backgroundColor: theme.colors.surfaceContainerHigh, overflow: 'hidden', marginTop: 2 },
  quotaFill: { height: '100%', borderRadius: 9999, backgroundColor: theme.colors.primary },
  primaryActionBtn: { backgroundColor: theme.colors.primary, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  resetBtn: {
    borderWidth: 1,
    borderColor: theme.colors.glassBorderStrong,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  resetBtnText: { fontFamily: theme.fonts.body, color: theme.colors.text, fontSize: 13, fontWeight: '500' },
  shortcutList: { gap: 4 },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  shortcutRowLast: { borderBottomWidth: 0 },
  shortcutLabel: { fontFamily: theme.fonts.body, color: theme.colors.textSecondary, fontSize: 13 },
  shortcutKeys: { flexDirection: 'row', gap: 4 },
}));