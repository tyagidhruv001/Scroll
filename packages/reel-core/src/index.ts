/**
 * Pure TypeScript PDF-to-Reel core (zero RN / Node / DOM / Drizzle imports).
 * Full column sort, header/footer strip, hyphenation repair, heading detection,
 * viewport-fit chunking, and sourcePageIndex anchor mapping land in T4.
 */
export const REEL_CORE_VERSION = '0.0.0-t0';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

/**
 * Checks whether the leading bytes match the required `%PDF-` signature.
 */
export function hasPdfMagicBytes(header: Uint8Array): boolean {
  if (header.byteLength < PDF_MAGIC.length) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC.length; i += 1) {
    if (header[i] !== PDF_MAGIC[i]) {
      return false;
    }
  }
  return true;
}
