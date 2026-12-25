import { Platform } from 'react-native';
import { StyleSheet, UnistylesRuntime } from 'react-native-unistyles';
import type { ReaderThemeMode } from '@scroll/contracts';

/**
 * Editorial monochrome tonal palette matching the ScrollLeaf design system.
 * Strictly neutral ink/paper ramp for both light and dark modes (zero hue chroma).
 */
const lightTheme = {
  colors: {
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceVariant: '#F3F0EF',
    surfaceContainer: '#E5E2E1',
    surfaceContainerHigh: '#C8C6C5',
    outline: '#787776',
    outlineVariant: '#C8C6C5',
    text: '#000000',
    textSecondary: '#474646',
    primary: '#000000',
    onPrimary: '#FFFFFF',
    invertedBg: '#000000',
    invertedText: '#FFFFFF',
    border: '#C8C6C5',
  },
  fonts: {
    display: Platform.select({
      web: '"Instrument Serif", Georgia, serif',
      ios: 'Georgia',
      android: 'serif',
      default: 'serif',
    })!,
    body: Platform.select({
      web: '"Instrument Sans", system-ui, -apple-system, sans-serif',
      default: undefined,
    }),
    mono: Platform.select({
      web: '"Source Code Pro", ui-monospace, SFMono-Regular, monospace',
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    })!,
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32,
    page: 20,
  },
  radius: {
    sm: 4,
    DEFAULT: 8,
    md: 12,
    lg: 16,
    xl: 24,
    full: 9999,
  },
} as const;

const darkTheme = {
  colors: {
    canvas: '#000000',
    surface: '#1C1B1B',
    surfaceVariant: '#313030',
    surfaceContainer: '#313030',
    surfaceContainerHigh: '#474646',
    outline: '#929090',
    outlineVariant: '#474646',
    text: '#FFFFFF',
    textSecondary: '#C8C6C5',
    primary: '#FFFFFF',
    onPrimary: '#000000',
    invertedBg: '#FFFFFF',
    invertedText: '#000000',
    border: '#474646',
  },
  fonts: lightTheme.fonts,
  spacing: lightTheme.spacing,
  radius: lightTheme.radius,
} as const;

const appThemes = {
  light: lightTheme,
  dark: darkTheme,
};

type AppThemes = typeof appThemes;

declare module 'react-native-unistyles' {
  export interface UnistylesThemes extends AppThemes {}
}

StyleSheet.configure({
  themes: appThemes,
  settings: {
    initialTheme: 'light',
  },
});

export function applyReaderThemeMode(mode: ReaderThemeMode): void {
  if (mode === 'system') {
    UnistylesRuntime.setAdaptiveThemes(true);
    return;
  }
  UnistylesRuntime.setAdaptiveThemes(false);
  UnistylesRuntime.setTheme(mode);
}
