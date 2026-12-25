import { describe, expect, it } from 'vitest';
import { hasPdfMagicBytes } from '../index';

describe('@scroll/reel-core', () => {
  it('accepts a valid %PDF-1.7 header', () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    expect(hasPdfMagicBytes(bytes)).toBe(true);
  });

  it('rejects non-PDF headers and short buffers', () => {
    expect(hasPdfMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(false);
    expect(hasPdfMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe(false);
  });
});
