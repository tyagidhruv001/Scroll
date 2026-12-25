import { Platform } from 'react-native';

const GOOGLE_FONTS_ID = 'scroll-editorial-fonts';
const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif&family=Source+Code+Pro:wght@500&display=swap';

/**
 * Loads Instrument Serif, Instrument Sans, and Source Code Pro on Web only
 * (zero network font loading or APK bloat on native Android/iOS).
 */
export function ensureWebEditorialFonts(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return;
  }
  if (document.getElementById(GOOGLE_FONTS_ID)) {
    return;
  }
  const link = document.createElement('link');
  link.id = GOOGLE_FONTS_ID;
  link.rel = 'stylesheet';
  link.href = GOOGLE_FONTS_HREF;
  document.head.appendChild(link);
}
