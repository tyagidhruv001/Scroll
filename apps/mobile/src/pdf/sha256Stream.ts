import { WEB_PDF_BUDGET } from './webMemoryBudget';

// FIPS 180-4 SHA-256 round constants (first 32 bits of fractional parts of cube roots of first 64 primes).
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure TypeScript incremental SHA-256 hasher (zero dependencies, constant ~384 B state).
 * Eliminates full-file `ArrayBuffer` allocations required by Web Crypto `subtle.digest`.
 */
export class Sha256Hasher {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly w = new Uint32Array(64);
  private readonly block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0;
  private finalized = false;

  update(chunk: Uint8Array): this {
    if (this.finalized) {
      throw new Error('Cannot update finalized Sha256Hasher.');
    }
    let offset = 0;
    const len = chunk.byteLength;
    this.totalBytes += len;

    while (offset < len) {
      const space = 64 - this.blockLen;
      const copyLen = Math.min(space, len - offset);
      this.block.set(chunk.subarray(offset, offset + copyLen), this.blockLen);
      this.blockLen += copyLen;
      offset += copyLen;

      if (this.blockLen === 64) {
        this.compress(this.block);
        this.blockLen = 0;
      }
    }
    return this;
  }

  digestHex(): string {
    if (!this.finalized) {
      const totalBits = this.totalBytes * 8;
      this.block[this.blockLen++] = 0x80;

      if (this.blockLen > 56) {
        this.block.fill(0, this.blockLen, 64);
        this.compress(this.block);
        this.blockLen = 0;
      }
      this.block.fill(0, this.blockLen, 56);

      // Write 64-bit big-endian bit length safely for multi-GB sizes.
      const highBits = Math.floor(totalBits / 0x100000000);
      const lowBits = totalBits >>> 0;
      const view = new DataView(this.block.buffer, this.block.byteOffset, 64);
      view.setUint32(56, highBits, false);
      view.setUint32(60, lowBits, false);
      this.compress(this.block);
      this.finalized = true;
    }

    let hex = '';
    for (let i = 0; i < 8; i += 1) {
      hex += (this.h[i] ?? 0).toString(16).padStart(8, '0');
    }
    return hex;
  }

  private compress(buf: Uint8Array): void {
    const view = new DataView(buf.buffer, buf.byteOffset, 64);
    const w = this.w;
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = this.h[0] ?? 0;
    let b = this.h[1] ?? 0;
    let c = this.h[2] ?? 0;
    let d = this.h[3] ?? 0;
    let e = this.h[4] ?? 0;
    let f = this.h[5] ?? 0;
    let g = this.h[6] ?? 0;
    let h = this.h[7] ?? 0;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h[0] = ((this.h[0] ?? 0) + a) >>> 0;
    this.h[1] = ((this.h[1] ?? 0) + b) >>> 0;
    this.h[2] = ((this.h[2] ?? 0) + c) >>> 0;
    this.h[3] = ((this.h[3] ?? 0) + d) >>> 0;
    this.h[4] = ((this.h[4] ?? 0) + e) >>> 0;
    this.h[5] = ((this.h[5] ?? 0) + f) >>> 0;
    this.h[6] = ((this.h[6] ?? 0) + g) >>> 0;
    this.h[7] = ((this.h[7] ?? 0) + h) >>> 0;
  }
}

export interface HashBlobOptions {
  chunkBytes?: number;
  signal?: AbortSignal;
  onProgress?: (hashedBytes: number, totalBytes: number) => void;
}

/**
 * Incrementally hashes a `Blob`/`File` in bounded slices (`<= 1 MB` peak RAM).
 * Never calls `blob.arrayBuffer()` on the full file.
 */
export async function hashBlobStreaming(
  blob: Blob,
  options?: HashBlobOptions,
): Promise<string> {
  const chunkSize = Math.max(4096, options?.chunkBytes ?? WEB_PDF_BUDGET.hashChunkBytes);
  const total = blob.size;
  const hasher = new Sha256Hasher();

  for (let offset = 0; offset < total; offset += chunkSize) {
    if (options?.signal?.aborted) {
      throw new Error('Hashing canceled.');
    }
    const end = Math.min(total, offset + chunkSize);
    const buf = await blob.slice(offset, end).arrayBuffer();
    hasher.update(new Uint8Array(buf));
    options?.onProgress?.(end, total);
    if (end < total) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return hasher.digestHex();
}
