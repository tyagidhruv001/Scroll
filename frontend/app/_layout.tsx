import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSelector } from '@legendapp/state/react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureStarterLibrary } from '../src/content/seedHelper';
import { ensureWebPwa } from '../src/pwa/registerPwa';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import { ensureWebEditorialFonts } from '../src/ui/fonts';
import { resolveEffectiveDark } from '../src/ui/themeUtils';
import { syncWebThemeSurface } from '../src/ui/webTheme';
import { applyReaderThemeMode } from '../src/unistyles';

export default function RootLayout() {
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: isDark,
      colors: {
        ...base.colors,
        background:
          Platform.OS === 'web'
            ? 'transparent'
            : isDark
              ? '#09090B'
              : '#F2F2F3',
        card:
          Platform.OS === 'web'
            ? 'transparent'
            : isDark
              ? '#141416'
              : '#FFFFFF',
        primary: isDark ? '#FAFAFA' : '#09090B',
        text: isDark ? '#FAFAFA' : '#09090B',
        border: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)',
        notification: isDark ? '#FAFAFA' : '#09090B',
      },
    };
  }, [isDark]);

  useEffect(() => {
    syncWebThemeSurface(themeMode);
    if (
      Platform.OS !== 'web' ||
      themeMode !== 'system' ||
      typeof window === 'undefined' ||
      !window.matchMedia
    ) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      syncWebThemeSurface('system');
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [themeMode]);

  useEffect(() => {
    ensureWebPwa();
    ensureWebEditorialFonts();
    syncWebThemeSurface(uiState$.themeMode.peek());
    let cancelled = false;
    scrollRepository
      .init()
      .then(() => scrollRepository.recoverInterruptedImports())
      .then(() => ensureStarterLibrary())
      .then(() => scrollRepository.getPrefs())
      .then((prefs) => {
        if (cancelled) return;
        uiState$.themeMode.set(prefs.themeMode);
        uiState$.fontScale.set(prefs.fontScale);
        uiState$.density.set(prefs.density);
        uiState$.showRightRail.set(prefs.showRightRail);
        uiState$.doubleTapBookmark.set(prefs.doubleTapBookmark);
        uiState$.autoAdvanceSeconds.set(prefs.autoAdvanceSeconds);
        uiState$.dailyGoal.set(prefs.dailyGoal);
        uiState$.libraryRevision.set((prev) => prev + 1);
        applyReaderThemeMode(prefs.themeMode);
        syncWebThemeSurface(prefs.themeMode);
      })
      .catch(() => {
        // Keep safe defaults if local storage initialization fails.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const statusBarStyle =
    themeMode === 'dark' ? 'light' : themeMode === 'light' ? 'dark' : 'auto';

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={navTheme}>
          <StatusBar style={statusBarStyle} />
          <Stack
            screenOptions={{
              headerShown: false,
              animation: 'none',
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}