import { createGenerationId } from '../storage/types';

const LOCK_PREFIX = 'scroll:import-lock:';
const RECOVERY_LOCK_NAME = 'scroll:import-recovery';
const FALLBACK_LEASE_TTL_MS = 90_000;
const FALLBACK_HEARTBEAT_MS = 20_000;

interface FallbackLeaseRecord {
  owner: string;
  expiresAt: number;
}

const localHeldLocks = new Set<string>();

function getWebLocks(): LockManager | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

function readLease(storageKey: string): FallbackLeaseRecord | null {
  if (typeof localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FallbackLeaseRecord>;
    if (typeof parsed.owner !== 'string' || typeof parsed.expiresAt !== 'number') {
      return null;
    }
    return { owner: parsed.owner, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function tryAcquireFallbackLease(
  storageKey: string,
  owner: string,
  ttlMs = FALLBACK_LEASE_TTL_MS,
): boolean {
  if (localHeldLocks.has(storageKey)) {
    return false;
  }
  const now = Date.now();
  const existing = readLease(storageKey);
  if (existing && existing.owner !== owner && existing.expiresAt > now) {
    return false;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const next: FallbackLeaseRecord = { owner, expiresAt: now + ttlMs };
      localStorage.setItem(storageKey, JSON.stringify(next));
      // Best-effort post-write ownership check to catch simultaneous tab acquisitions.
      const verify = readLease(storageKey);
      if (verify && verify.owner !== owner) {
        return false;
      }
    } catch {
      // Storage unavailable/full — fall back to in-tab mutual exclusion only.
    }
  }
  localHeldLocks.add(storageKey);
  return true;
}

function releaseFallbackLease(storageKey: string, owner: string): void {
  localHeldLocks.delete(storageKey);
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    const current = readLease(storageKey);
    if (current && current.owner === owner) {
      localStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage cleanup errors.
  }
}

function renewFallbackLease(
  storageKey: string,
  owner: string,
  ttlMs = FALLBACK_LEASE_TTL_MS,
): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    const current = readLease(storageKey);
    if (!current || current.owner === owner) {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ owner, expiresAt: Date.now() + ttlMs } satisfies FallbackLeaseRecord),
      );
    }
  } catch {
    // Ignore renewal failures.
  }
}

export type LockAttemptResult<T> =
  | { acquired: true; value: T }
  | { acquired: false };

async function withNamedExclusiveLock<T>(
  lockName: string,
  fn: () => Promise<T>,
  options?: { ifAvailable?: boolean; leaseTtlMs?: number },
): Promise<LockAttemptResult<T>> {
  const webLocks = getWebLocks();
  if (webLocks) {
    return webLocks.request(
      lockName,
      options?.ifAvailable
        ? { mode: 'exclusive', ifAvailable: true }
        : { mode: 'exclusive' },
      async (lock) => {
        if (!lock) {
          return { acquired: false } as const;
        }
        const value = await fn();
        return { acquired: true, value } as const;
      },
    );
  }

  const owner = createGenerationId();
  const ttlMs = options?.leaseTtlMs ?? FALLBACK_LEASE_TTL_MS;
  const acquired = tryAcquireFallbackLease(lockName, owner, ttlMs);
  if (!acquired) {
    return { acquired: false };
  }

  const heartbeat = setInterval(
    () => renewFallbackLease(lockName, owner, ttlMs),
    Math.min(FALLBACK_HEARTBEAT_MS, Math.max(5_000, Math.floor(ttlMs / 3))),
  );
  try {
    const value = await fn();
    return { acquired: true, value };
  } finally {
    clearInterval(heartbeat);
    releaseFallbackLease(lockName, owner);
  }
}

export function getDocumentImportLockName(documentId: string): string {
  return `${LOCK_PREFIX}${documentId}`;
}

/**
 * Acquires a cross-tab exclusive lock keyed by `documentId`.
 * Uses Web Locks API when available, with an in-memory + `localStorage` TTL lease fallback.
 * Always releases the lock on success, failure, cancellation, or timeout.
 */
export async function tryWithDocumentImportLock<T>(
  documentId: string,
  fn: () => Promise<T>,
): Promise<LockAttemptResult<T>> {
  return withNamedExclusiveLock(getDocumentImportLockName(documentId), fn, {
    ifAvailable: true,
  });
}

/**
 * Non-blocking exclusive lock for startup recovery so multiple tabs opening at once
 * never run overlapping recovery sweeps.
 */
export async function tryWithRecoveryLock<T>(
  fn: () => Promise<T>,
): Promise<LockAttemptResult<T>> {
  return withNamedExclusiveLock(RECOVERY_LOCK_NAME, fn, { ifAvailable: true });
}

/**
 * Checks whether any tab currently holds the import lock for `documentId`.
 * Used by startup recovery so Tab B never fails or deletes Tab A's active import.
 */
export async function isDocumentImportLocked(documentId: string): Promise<boolean> {
  const lockName = getDocumentImportLockName(documentId);
  if (localHeldLocks.has(lockName)) {
    return true;
  }
  const webLocks = getWebLocks();
  if (webLocks && typeof webLocks.query === 'function') {
    try {
      const snapshot = await webLocks.query();
      if (snapshot.held?.some((entry) => entry.name === lockName)) {
        return true;
      }
      if (snapshot.pending?.some((entry) => entry.name === lockName)) {
        return true;
      }
      return false;
    } catch {
      // Fall through to lease check.
    }
  }
  const lease = readLease(lockName);
  return Boolean(lease && lease.expiresAt > Date.now());
}
