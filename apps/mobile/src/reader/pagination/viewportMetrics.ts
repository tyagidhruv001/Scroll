import type { CardDensity } from '@scroll/contracts';

export interface ViewportMetricsParams {
  windowWidth: number;
  viewportWidth: number;
  viewportHeight: number;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
}

export interface ReaderCardMetrics {
  isWide: boolean;
  isCompact: boolean;
  padH: number;
  padV: number;
  padRight: number;
  padBottom: number;
  headingSize: number;
  headingLh: number;
  bodySize: number;
  bodyLh: number;
  charsPerLine: number;
  maxLines: number;
}

export interface ViewportFit {
  charsPerLine: number;
  maxLines: number;
}

/**
 * Single source of truth for card layout metrics shared between `ReelCard`
 * rendering and cached viewport repagination.
 *
 * NOTE (known heuristic): `charsPerLine = Math.floor(textW / (bodySize * 0.51))`
 * approximates average glyph advance width for Instrument Sans. Actual rendered
 * wrapping depends on font metrics, weight, kerning, and platform text shaping.
 * Browser-based visual regression tests are recommended to catch edge-case overflow.
 */
export function computeReaderCardMetrics(
  params: ViewportMetricsParams,
): ReaderCardMetrics {
  const {
    windowWidth,
    viewportWidth,
    viewportHeight,
    fontScale,
    density,
    showRightRail,
  } = params;
  const isWide = windowWidth >= 720;
  const isCompact = viewportHeight > 0 && viewportHeight < 460;

  const padH = isWide
    ? density === 'compact'
      ? 24
      : density === 'airy'
        ? 40
        : 32
    : density === 'compact'
      ? 14
      : density === 'airy'
        ? 22
        : 18;
  const padV = isCompact
    ? 12
    : isWide
      ? density === 'compact'
        ? 18
        : density === 'airy'
          ? 34
          : 26
      : density === 'compact'
        ? 12
        : density === 'airy'
          ? 24
          : 18;
  const padRight = !isWide && showRightRail ? 50 : padH;
  const padBottom = !isWide && showRightRail ? padV + 10 : padV;

  const headlineBase = isCompact ? 28 : isWide ? 40 : 34;
  const headingSize = Math.round(headlineBase * fontScale);
  const headingLh = Math.round((headlineBase + 6) * fontScale);
  const bodyBase = isCompact ? 17 : isWide ? 22 : 20;
  const bodyLhBase = isCompact ? 26 : isWide ? 35 : 32;
  const bodySize = Math.round(bodyBase * fontScale);
  const bodyLh = Math.round(bodyLhBase * fontScale);

  const textW = isWide
    ? Math.max(180, viewportWidth - 48 - (showRightRail ? 54 : 0) - padH * 2 - 2)
    : Math.max(180, viewportWidth - padH - padRight);
  const textH = isWide
    ? Math.max(140, viewportHeight - 22 - padV * 2 - 34)
    : Math.max(140, viewportHeight - padV - padBottom - 34);

  return {
    isWide,
    isCompact,
    padH,
    padV,
    padRight,
    padBottom,
    headingSize,
    headingLh,
    bodySize,
    bodyLh,
    charsPerLine: Math.max(16, Math.floor(textW / (bodySize * 0.51))),
    maxLines: Math.max(6, Math.floor(textH / bodyLh) - 1),
  };
}

/**
 * Quantizes viewport dimensions into stable cache buckets (16px width x 24px height steps)
 * plus layout breakpoint flags (`w`/`m`, `c`/`r`) so tiny window jitters reuse cached pagination.
 */
export function quantizeViewportBucket(
  windowWidth: number,
  viewportWidth: number,
  viewportHeight: number,
): string {
  const layoutClass = windowWidth >= 720 ? 'w' : 'm';
  const heightClass = viewportHeight > 0 && viewportHeight < 460 ? 'c' : 'r';
  const wBucket = Math.max(16, Math.round(viewportWidth / 16) * 16);
  const hBucket = Math.max(24, Math.round(viewportHeight / 24) * 24);
  return `${layoutClass}${heightClass}:${wBucket}x${hBucket}`;
}
