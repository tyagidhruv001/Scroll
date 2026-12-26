import { describe, expect, it } from 'vitest';
import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import { clampPdfRenderScale, isValidBitmapDimensions } from '../renderScale';

describe('clampPdfRenderScale', () => {
  it('keeps normal A4 scale when within safety caps', () => {
    const scale = clampPdfRenderScale(595, 842, 1.5);
    expect(scale).toBe(1.5);
    expect(595 * scale).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapWidthPx);
    expect(842 * scale).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapHeightPx);
  });

  it('clamps oversized zoom and gigantic PDF dimensions under maxBitmapPixels', () => {
    const zoomed = clampPdfRenderScale(1200, 1600, 3);
    expect(Math.floor(1200 * zoomed)).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapWidthPx);
    expect(Math.floor(1600 * zoomed)).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapHeightPx);
    expect(1200 * zoomed * (1600 * zoomed)).toBeLessThanOrEqual(
      PDF_SECURITY_LIMITS.maxBitmapPixels + 1,
    );

    const bomb = clampPdfRenderScale(10_000, 10_000, 2);
    expect(10_000 * bomb).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapWidthPx);
    expect(10_000 * bomb).toBeLessThanOrEqual(PDF_SECURITY_LIMITS.maxBitmapHeightPx);
  });

  it('returns 1 safely on non-positive or non-finite input', () => {
    expect(clampPdfRenderScale(0, 800, 1.5)).toBe(1);
    expect(clampPdfRenderScale(600, Number.NaN, 1.5)).toBe(1);
    expect(clampPdfRenderScale(600, 800, -2)).toBe(1);
  });

  it('independently rejects width/height exceeding 2048px even when total area fits', () => {
    // 4096 * 100 = 409,600 px (< 4,194,304 area cap) but violates maxBitmapWidthPx = 2048
    expect(isValidBitmapDimensions(4096, 100)).toBe(false);
    expect(isValidBitmapDimensions(100, 4096)).toBe(false);
    expect(isValidBitmapDimensions(2048, 2048)).toBe(true);
    expect(isValidBitmapDimensions(0, 100)).toBe(false);
  });
});
