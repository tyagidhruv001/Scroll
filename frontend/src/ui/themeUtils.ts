import { Platform } from 'react-native';
import type { ReaderThemeMode } from '@scroll/contracts';

export function resolveEffectiveDark(mode: ReaderThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}