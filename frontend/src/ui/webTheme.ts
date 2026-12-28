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
body {
  background-color: var(--scroll-bg, #F2F2F3);
  background-image: var(--scroll-mesh, none);
  background-attachment: fixed;
  color: var(--scroll-fg, #09090B);
}
*, *::before, *::after {
  box-sizing: border-box;
}
button, [role="button"], [role="tab"], a {
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.2, 0, 0, 1),
    border-color 140ms cubic-bezier(0.2, 0, 0, 1),
    opacity 140ms cubic-bezier(0.2, 0, 0, 1),
    transform 120ms cubic-bezier(0.2, 0, 0, 1);
}
button:active, [role="button"]:active {
  transform: scale(0.985);
}
:focus-visible {
  outline: 2px solid var(--scroll-fg, #09090B);
  outline-offset: 2px;
}
input:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--scroll-fg, #09090B);
  outline-offset: 1px;
}
input[type="range"].scroll-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  border-radius: 9999px;
  background: var(--scroll-track, rgba(0,0,0,0.14));
  cursor: pointer;
}
input[type="range"].scroll-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  background: var(--scroll-fg, #09090B);
  border: 2px solid var(--scroll-thumb-ring, #FFFFFF);
  box-shadow: 0 2px 6px rgba(0,0,0,0.22);
}
input[type="range"].scroll-range::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  background: var(--scroll-fg, #09090B);
  border: 2px solid var(--scroll-thumb-ring, #FFFFFF);
  box-shadow: 0 2px 6px rgba(0,0,0,0.22);
}
::selection {
  background: var(--scroll-selection, rgba(0, 0, 0, 0.14));
  color: var(--scroll-fg, #09090B);
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: var(--scroll-border, rgba(0,0,0,0.18));
  border-radius: 9999px;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--scroll-muted, rgba(0,0,0,0.34));
}
`;

/**
 * Installs monochrome glassmorphic ambient mesh backdrop + CSS variables on Web,
 * synced cleanly with Light / Dark / System modes (zero hue chroma).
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

  const bg = isDark ? '#09090B' : '#EFEFF1';
  const fg = isDark ? '#FAFAFA' : '#09090B';
  const border = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.16)';
  const muted = isDark ? 'rgba(255,255,255,0.32)' : 'rgba(0,0,0,0.32)';
  const track = isDark ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.14)';
  const thumbRing = isDark ? '#09090B' : '#FFFFFF';
  const selection = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.14)';
  // Subtle purely achromatic architectural radial depth so frosted glass actually reads as glass.
  const mesh = isDark
    ? 'radial-gradient(64% 52% at 14% 8%, rgba(255,255,255,0.11) 0%, rgba(255,255,255,0) 70%), radial-gradient(56% 48% at 88% 18%, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0) 68%), radial-gradient(70% 60% at 50% 96%, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0) 70%)'
    : 'radial-gradient(62% 48% at 12% 8%, rgba(0,0,0,0.085) 0%, rgba(0,0,0,0) 70%), radial-gradient(56% 52% at 88% 16%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0) 68%), radial-gradient(72% 58% at 52% 96%, rgba(0,0,0,0.09) 0%, rgba(0,0,0,0) 70%)';

  const root = document.documentElement;
  root.style.backgroundColor = bg;
  root.style.colorScheme = isDark ? 'dark' : 'light';
  root.style.setProperty('--scroll-bg', bg);
  root.style.setProperty('--scroll-fg', fg);
  root.style.setProperty('--scroll-border', border);
  root.style.setProperty('--scroll-muted', muted);
  root.style.setProperty('--scroll-track', track);
  root.style.setProperty('--scroll-thumb-ring', thumbRing);
  root.style.setProperty('--scroll-selection', selection);
  root.style.setProperty('--scroll-mesh', mesh);
  document.body.style.backgroundColor = bg;
  document.body.style.color = fg;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', bg);
  }
}