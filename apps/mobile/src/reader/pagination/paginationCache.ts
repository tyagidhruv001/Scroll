import type { CardDensity } from '@scroll/contracts';

export const DEFAULT_PAGINATION_CACHE_SIZE = 16;

export interface PaginationCacheKeyParts {
  docId: string;
  docVersion: string;
  viewportBucket: string;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
}

export function buildPaginationCacheKey(parts: PaginationCacheKeyParts): string {
  const scaleKey = Number.isFinite(parts.fontScale)
    ? parts.fontScale.toFixed(2)
    : '1.00';
  return [
    parts.docId,
    parts.docVersion,
    parts.viewportBucket,
    scaleKey,
    parts.density,
    parts.showRightRail ? 'r1' : 'r0',
  ].join('|');
}

/**
 * Bounded LRU cache for repaginated slide arrays (pure TS, zero external deps).
 */
export class PaginationCache<T> {
  private readonly maxEntries: number;
  private readonly map = new Map<string, T>();

  constructor(maxEntries = DEFAULT_PAGINATION_CACHE_SIZE) {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value === undefined) {
      return undefined;
    }
    // Promote to most-recently-used.
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}
