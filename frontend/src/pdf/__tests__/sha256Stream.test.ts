import { describe, expect, it } from 'vitest';
import { hashBlobStreaming, Sha256Hasher } from '../sha256Stream';

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

describe('sha256Stream', () => {
  it('matches standard FIPS 180-4 empty and "abc" SHA-256 vectors', () => {
    expect(new Sha256Hasher().digestHex()).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    const abc = new TextEncoder().encode('abc');
    expect(new Sha256Hasher().update(abc).digestHex()).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('matches Web Crypto SHA-256 across arbitrary multi-chunk Blob slices', async () => {
    const payload = new Uint8Array(210_003);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 31 + 17) & 0xff;
    }
    const expected = toHex(await crypto.subtle.digest('SHA-256', payload));

    const blob = new Blob([payload]);
    const progressCalls: number[] = [];
    const actual = await hashBlobStreaming(blob, {
      chunkBytes: 16_384,
      onProgress: (hashed) => progressCalls.push(hashed),
    });

    expect(actual).toBe(expected);
    expect(progressCalls.at(-1)).toBe(payload.length);
    expect(progressCalls.length).toBeGreaterThan(5);
  });

  it('aborts cleanly when AbortSignal fires', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      hashBlobStreaming(new Blob([new Uint8Array(10_000)]), {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/canceled/i);
  });
});
