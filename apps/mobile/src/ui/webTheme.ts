import { Platform } from 'react-native';
import type { ReaderThemeMode } from '@scroll/contracts';

const WEB_STYLE_ID = 'scroll-web-polish';

const WEB_POLISH_CSS = `
html, body, #root {
  height: 100%;
  margin: 0;
  padding: 0;
  overflow-x: hidden;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
*, *::before, *::after {
  box-sizing: border-box;
}
button, [role="button"], [role="tab"], a {
  cursor: pointer;
}
:focus-visible {
  outline: 2px solid var(--scroll-fg, #000000);
  outline-offset: 2px;
}
input:focus-visible, textarea:focus-visible {
  outline: none;
}
::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: var(--scroll-border, #C8C6C5);
  border-radius: 9999px;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--scroll-muted, #787776);
}
`;

/**
 * Installs minimal monochrome base CSS on Web and keeps body background/scrollbar
 * variables synced with Light/Dark theme mode (zero white flash around dark mode).
 */
export function syncWebThemeSurface(mode: ReaderThemeMode): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return;
  }

  let style = document.getElementById(WEB_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = WEB_STYLE_ID;
    style.textContent = WEB_POLISH_CSS;
    document.head.appendChild(style);
  }

  const prefersDark =
    mode === 'system' &&
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || prefersDark;

  const bg = isDark ? '#000000' : '#FFFFFF';
  const fg = isDark ? '#FFFFFF' : '#000000';
  const border = isDark ? '#474646' : '#C8C6C5';
  const muted = isDark ? '#929090' : '#787776';

  const root = document.documentElement;
  root.style.backgroundColor = bg;
  root.style.colorScheme = isDark ? 'dark' : 'light';
  root.style.setProperty('--scroll-fg', fg);
  root.style.setProperty('--scroll-border', border);
  root.style.setProperty('--scroll-muted', muted);
  document.body.style.backgroundColor = bg;
  document.body.style.color = fg;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', bg);
  }
}
