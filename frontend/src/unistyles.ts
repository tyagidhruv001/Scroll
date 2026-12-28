import { Platform } from 'react-native';
import { StyleSheet, UnistylesRuntime } from 'react-native-unistyles';
import type { ReaderThemeMode } from '@scroll/contracts';

const sharedFonts = {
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
};

const sharedSpacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 20,
  xl: 24,
  section: 32,
  page: 20,
} as const;

const sharedRadius = {
  sm: 4,
  DEFAULT: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

/**
 * Strictly Monochrome Black & White Glassmorphic Design System.
 * Zero hue chroma across every surface, highlight, badge, button, and text token.
 */
const lightTheme = {
  colors: {
    canvas: '#F2F2F3',
    surface: 'rgba(255, 255, 255, 0.72)',
    surfaceSolid: '#FFFFFF',
    surfaceVariant: 'rgba(0, 0, 0, 0.045)',
    surfaceContainer: 'rgba(0, 0, 0, 0.075)',
    surfaceContainerHigh: 'rgba(0, 0, 0, 0.12)',
    glassHeader: 'rgba(248, 248, 249, 0.76)',
    glassNav: 'rgba(255, 255, 255, 0.80)',
    glassCard: 'rgba(255, 255, 255, 0.62)',
    glassCardStrong: 'rgba(255, 255, 255, 0.82)',
    glassBorder: 'rgba(0, 0, 0, 0.12)',
    glassBorderStrong: 'rgba(0, 0, 0, 0.24)',
    glassHighlight: 'rgba(0, 0, 0, 0.055)',
    outline: 'rgba(0, 0, 0, 0.34)',
    outlineVariant: 'rgba(0, 0, 0, 0.12)',
    text: '#09090B',
    textSecondary: '#3F3F46',
    textMuted: '#5C5C64',
    primary: '#09090B',
    onPrimary: '#FFFFFF',
    invertedBg: '#09090B',
    invertedText: '#FFFFFF',
    border: 'rgba(0, 0, 0, 0.12)',
  },
  fonts: sharedFonts,
  spacing: sharedSpacing,
  radius: sharedRadius,
} as const;

const darkTheme = {
  colors: {
    canvas: '#09090B',
    surface: 'rgba(24, 24, 27, 0.68)',
    surfaceSolid: '#141416',
    surfaceVariant: 'rgba(255, 255, 255, 0.065)',
    surfaceContainer: 'rgba(255, 255, 255, 0.10)',
    surfaceContainerHigh: 'rgba(255, 255, 255, 0.16)',
    glassHeader: 'rgba(10, 10, 12, 0.74)',
    glassNav: 'rgba(12, 12, 14, 0.82)',
    glassCard: 'rgba(24, 24, 27, 0.56)',
    glassCardStrong: 'rgba(30, 30, 34, 0.78)',
    glassBorder: 'rgba(255, 255, 255, 0.14)',
    glassBorderStrong: 'rgba(255, 255, 255, 0.30)',
    glassHighlight: 'rgba(255, 255, 255, 0.07)',
    outline: 'rgba(255, 255, 255, 0.34)',
    outlineVariant: 'rgba(255, 255, 255, 0.14)',
    text: '#FAFAFA',
    textSecondary: '#D4D4D8',
    textMuted: '#A1A1AA',
    primary: '#FAFAFA',
    onPrimary: '#09090B',
    invertedBg: '#FAFAFA',
    invertedText: '#09090B',
    border: 'rgba(255, 255, 255, 0.14)',
  },
  fonts: sharedFonts,
  spacing: sharedSpacing,
  radius: sharedRadius,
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