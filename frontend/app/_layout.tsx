import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSelector } from '@legendapp/state/react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ensureStarterLibrary } from '../src/content/seedHelper';
import { ensureWebPwa } from '../src/pwa/registerPwa';
import { uiState$ } from '../src/state/uiState';
import { scrollRepository } from '../src/storage/repository';
import { ensureWebEditorialFonts } from '../src/ui/fonts';
import { syncWebThemeSurface } from '../src/ui/webTheme';
import { applyReaderThemeMode } from '../src/unistyles';

export default function RootLayout() {
  const themeMode = useSelector(uiState$.themeMode);

  useEffect(() => {
    syncWebThemeSurface(themeMode);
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
        <StatusBar style={statusBarStyle} />
        <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
