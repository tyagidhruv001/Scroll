import type { CardDensity } from '@scroll/contracts';

export const DEFAULT_PAGINATION_CACHE_SIZE = 16;
export const DEFAULT_PAGINATION_CACHE_MAX_BYTES = 4 * 1024 * 1024;

export interface PaginationCacheKeyParts {
  docId: string;
  docVersion: string;
  viewportBucket: string;
  fontScale: number;
  density: CardDensity;
  showRightRail: boolean;
}

export interface PaginationCacheStats {
  entries: number;
  totalBytes: number;
  maxEntries: number;
  maxTotalBytes: number;
  hits: number;
  misses: number;
  evictions: number;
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

interface CacheEntry<T> {
  value: T;
  weight: number;
}

/**
 * Bounded memory-aware LRU cache for repaginated slide arrays (pure TS, zero external deps).
 */
export class PaginationCache<T> {
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly weightFn: (value: T) => number;
  private readonly map = new Map<string, CacheEntry<T>>();
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    maxEntries = DEFAULT_PAGINATION_CACHE_SIZE,
    options?: {
      maxTotalBytes?: number;
      weightFn?: (value: T) => number;
    },
  ) {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
    this.maxTotalBytes = Math.max(
      1,
      Math.trunc(options?.maxTotalBytes ?? DEFAULT_PAGINATION_CACHE_MAX_BYTES),
    );
    this.weightFn = options?.weightFn ?? (() => 1);
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    // Promote to most-recently-used.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    const rawWeight = this.weightFn(value);
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.trunc(rawWeight) : 1;

    const existing = this.map.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.weight);
      this.map.delete(key);
    }

    // Do not retain a single entry larger than the entire byte budget.
    if (weight > this.maxTotalBytes) {
      this.evictions += 1;
      return;
    }

    while (
      this.map.size > 0 &&
      (this.map.size >= this.maxEntries || this.totalBytes + weight > this.maxTotalBytes)
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const victim = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (victim) {
        this.totalBytes = Math.max(0, this.totalBytes - victim.weight);
      }
      this.evictions += 1;
    }

    this.map.set(key, { value, weight });
    this.totalBytes += weight;
  }

  clear(): void {
    this.map.clear();
    this.totalBytes = 0;
  }

  getStats(): PaginationCacheStats {
    return {
      entries: this.map.size,
      totalBytes: this.totalBytes,
      maxEntries: this.maxEntries,
      maxTotalBytes: this.maxTotalBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  get size(): number {
    return this.map.size;
  }
}
