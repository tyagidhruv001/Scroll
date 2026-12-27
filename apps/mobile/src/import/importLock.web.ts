import { createGenerationId } from '../storage/types';

const LOCK_PREFIX = 'scroll:import-lock:';
const RECOVERY_LOCK_NAME = 'scroll:import-recovery';
const LOCK_DB_NAME = 'scroll-locks';
const LOCK_DB_VERSION = 1;
const LOCK_STORE = 'locks';
const FALLBACK_LEASE_TTL_MS = 90_000;
const FALLBACK_HEARTBEAT_MS = 20_000;

interface IdbLeaseRecord {
  name: string;
  owner: string;
  fencingToken: number;
  expiresAt: number;
}

export type LockMechanism = 'web-locks' | 'idb-lease' | 'in-tab-only';

export interface ImportLockLease {
  lockName: string;
  owner: string;
  mechanism: LockMechanism;
  crossTabSafe: boolean;
  fencingToken?: number;
  /** Checks whether this tab still owns the lock (always true for active Web Lock callbacks). */
  verifyStillHeld: () => Promise<boolean>;
}

const localHeldLocks = new Set<string>();
let lockDbPromise: Promise<IDBDatabase> | null = null;
let warnedInTabFallback = false;

function getWebLocks(): LockManager | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openLockDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB unavailable for import lock leases.'));
  }
  if (lockDbPromise) {
    return lockDbPromise;
  }
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(LOCK_DB_NAME, LOCK_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOCK_STORE)) {
        db.createObjectStore(LOCK_STORE, { keyPath: 'name' });
      }
    };
    req.onblocked = () => {
      reject(new Error('Import lock store upgrade blocked.'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (lockDbPromise === pending) lockDbPromise = null;
      };
      db.onclose = () => {
        if (lockDbPromise === pending) lockDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to open import lock store.'));
  }).catch((err: unknown) => {
    if (lockDbPromise === pending) lockDbPromise = null;
    throw err;
  });
  lockDbPromise = pending;
  return pending;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB lock request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IDB lock transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IDB lock transaction aborted.'));
  });
}

async function tryAcquireIdbLease(
  lockName: string,
  owner: string,
  ttlMs: number,
): Promise<{ acquired: boolean; fencingToken?: number }> {
  const db = await openLockDb();
  const tx = db.transaction(LOCK_STORE, 'readwrite');
  const store = tx.objectStore(LOCK_STORE);
  const existing = await reqToPromise<IdbLeaseRecord | undefined>(store.get(lockName));
  const now = Date.now();
  if (existing && existing.owner !== owner && existing.expiresAt > now) {
    await txDone(tx);
    return { acquired: false };
  }
  const fencingToken = (existing?.fencingToken ?? 0) + 1;
  store.put({
    name: lockName,
    owner,
    fencingToken,
    expiresAt: now + ttlMs,
  } satisfies IdbLeaseRecord);
  await txDone(tx);
  return { acquired: true, fencingToken };
}

async function verifyIdbLease(
  lockName: string,
  owner: string,
  fencingToken: number,
): Promise<boolean> {
  try {
    const db = await openLockDb();
    const tx = db.transaction(LOCK_STORE, 'readonly');
    const row = await reqToPromise<IdbLeaseRecord | undefined>(
      tx.objectStore(LOCK_STORE).get(lockName),
    );
    await txDone(tx);
    return Boolean(
      row &&
        row.owner === owner &&
        row.fencingToken === fencingToken &&
        row.expiresAt > Date.now(),
    );
  } catch {
    return false;
  }
}

async function renewIdbLease(
  lockName: string,
  owner: string,
  fencingToken: number,
  ttlMs: number,
): Promise<boolean> {
  try {
    const db = await openLockDb();
    const tx = db.transaction(LOCK_STORE, 'readwrite');
    const store = tx.objectStore(LOCK_STORE);
    const existing = await reqToPromise<IdbLeaseRecord | undefined>(store.get(lockName));
    if (!existing || existing.owner !== owner || existing.fencingToken !== fencingToken) {
      await txDone(tx);
      return false;
    }
    store.put({
      ...existing,
      expiresAt: Date.now() + ttlMs,
    } satisfies IdbLeaseRecord);
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

async function releaseIdbLease(
  lockName: string,
  owner: string,
  fencingToken: number,
): Promise<void> {
  try {
    const db = await openLockDb();
    const tx = db.transaction(LOCK_STORE, 'readwrite');
    const store = tx.objectStore(LOCK_STORE);
    const existing = await reqToPromise<IdbLeaseRecord | undefined>(store.get(lockName));
    if (existing && existing.owner === owner && existing.fencingToken === fencingToken) {
      store.delete(lockName);
    }
    await txDone(tx);
  } catch {
    // Best-effort release; TTL expiry handles crash/storage errors.
  }
}

async function isIdbLeaseHeld(lockName: string): Promise<boolean> {
  if (!isIndexedDbAvailable()) {
    return false;
  }
  try {
    const db = await openLockDb();
    const tx = db.transaction(LOCK_STORE, 'readonly');
    const row = await reqToPromise<IdbLeaseRecord | undefined>(
      tx.objectStore(LOCK_STORE).get(lockName),
    );
    await txDone(tx);
    return Boolean(row && row.expiresAt > Date.now());
  } catch {
    return false;
  }
}

export type LockAttemptResult<T> =
  | { acquired: true; value: T; lease: ImportLockLease }
  | { acquired: false };

async function withNamedExclusiveLock<T>(
  lockName: string,
  fn: (lease: ImportLockLease) => Promise<T>,
  options?: { ifAvailable?: boolean; leaseTtlMs?: number },
): Promise<LockAttemptResult<T>> {
  const owner = createGenerationId();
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
        const lease: ImportLockLease = {
          lockName,
          owner,
          mechanism: 'web-locks',
          crossTabSafe: true,
          verifyStillHeld: async () => true,
        };
        const value = await fn(lease);
        return { acquired: true, value, lease } as const;
      },
    );
  }

  // Fallback 1: Atomic IndexedDB readwrite transactional lease with monotonic fencing token.
  // Unlike localStorage setItem + re-read, IndexedDB serializes concurrent readwrite transactions
  // across browser tabs cleanly and remains functional even when localStorage is unavailable.
  if (localHeldLocks.has(lockName)) {
    return { acquired: false };
  }
  const ttlMs = options?.leaseTtlMs ?? FALLBACK_LEASE_TTL_MS;
  if (isIndexedDbAvailable()) {
    let attempt: { acquired: boolean; fencingToken?: number };
    try {
      attempt = await tryAcquireIdbLease(lockName, owner, ttlMs);
    } catch {
      attempt = { acquired: false };
      // If IDB itself failed to open, fall through honestly to in-tab-only guard below.
      if (!localHeldLocks.has(lockName)) {
        if (!warnedInTabFallback) {
          warnedInTabFallback = true;
          console.warn('Scroll: Web Locks and IndexedDB lock store unavailable; falling back to in-tab lock only (not cross-tab safe).');
        }
        localHeldLocks.add(lockName);
        const lease: ImportLockLease = {
          lockName,
          owner,
          mechanism: 'in-tab-only',
          crossTabSafe: false,
          verifyStillHeld: async () => localHeldLocks.has(lockName),
        };
        try {
          const value = await fn(lease);
          return { acquired: true, value, lease };
        } finally {
          localHeldLocks.delete(lockName);
        }
      }
    }
    if (!attempt.acquired || attempt.fencingToken === undefined) {
      return { acquired: false };
    }
    const token = attempt.fencingToken;
    localHeldLocks.add(lockName);
    let lost = false;
    const heartbeat = setInterval(() => {
      void renewIdbLease(lockName, owner, token, ttlMs).then((ok) => {
        if (!ok) lost = true;
      });
    }, Math.min(FALLBACK_HEARTBEAT_MS, Math.max(5_000, Math.floor(ttlMs / 3))));

    const lease: ImportLockLease = {
      lockName,
      owner,
      mechanism: 'idb-lease',
      crossTabSafe: true,
      fencingToken: token,
      verifyStillHeld: async () => !lost && (await verifyIdbLease(lockName, owner, token)),
    };
    try {
      const value = await fn(lease);
      return { acquired: true, value, lease };
    } finally {
      clearInterval(heartbeat);
      localHeldLocks.delete(lockName);
      await releaseIdbLease(lockName, owner, token);
    }
  }

  // Fallback 2: In-tab mutual exclusion only (explicitly flagged crossTabSafe: false).
  if (!warnedInTabFallback) {
    warnedInTabFallback = true;
    console.warn('Scroll: Web Locks and IndexedDB unavailable; falling back to in-tab lock only (not cross-tab safe).');
  }
  localHeldLocks.add(lockName);
  const lease: ImportLockLease = {
    lockName,
    owner,
    mechanism: 'in-tab-only',
    crossTabSafe: false,
    verifyStillHeld: async () => localHeldLocks.has(lockName),
  };
  try {
    const value = await fn(lease);
    return { acquired: true, value, lease };
  } finally {
    localHeldLocks.delete(lockName);
  }
}

export function getDocumentImportLockName(documentId: string): string {
  return `${LOCK_PREFIX}${documentId}`;
}

export async function tryWithDocumentImportLock<T>(
  documentId: string,
  fn: (lease: ImportLockLease) => Promise<T>,
  options?: { leaseTtlMs?: number },
): Promise<LockAttemptResult<T>> {
  return withNamedExclusiveLock(getDocumentImportLockName(documentId), fn, {
    ifAvailable: true,
    leaseTtlMs: options?.leaseTtlMs,
  });
}

export async function tryWithRecoveryLock<T>(
  fn: (lease: ImportLockLease) => Promise<T>,
): Promise<LockAttemptResult<T>> {
  return withNamedExclusiveLock(RECOVERY_LOCK_NAME, fn, { ifAvailable: true });
}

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
      // Fall through to IDB lease check.
    }
  }
  return isIdbLeaseHeld(lockName);
}
