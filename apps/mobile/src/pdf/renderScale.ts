import { PDF_SECURITY_LIMITS } from '@scroll/contracts';

/**
 * Clamps a desired PDF canvas render scale so the resulting bitmap never exceeds
 * `PDF_SECURITY_LIMITS` (max 2048px per edge and max 4,194,304 total pixels).
 */
export function clampPdfRenderScale(
  pageWidth: number,
  pageHeight: number,
  desiredScale: number,
): number {
  if (
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0 ||
    !Number.isFinite(desiredScale) ||
    desiredScale <= 0
  ) {
    return 1;
  }

  const maxWidthScale = PDF_SECURITY_LIMITS.maxBitmapWidthPx / pageWidth;
  const maxHeightScale = PDF_SECURITY_LIMITS.maxBitmapHeightPx / pageHeight;
  const maxAreaScale = Math.sqrt(
    PDF_SECURITY_LIMITS.maxBitmapPixels / (pageWidth * pageHeight),
  );

  return Math.max(0.1, Math.min(desiredScale, maxWidthScale, maxHeightScale, maxAreaScale));
}
