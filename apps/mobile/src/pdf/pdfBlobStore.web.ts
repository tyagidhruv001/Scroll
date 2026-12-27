import { WEB_PDF_BUDGET } from './webMemoryBudget';

const BLOB_DB_NAME = 'scroll-pdf-blobs';
const BLOB_DB_VERSION = 1;
const BLOB_STORE = 'pdf_blobs';

interface PdfBlobRow {
  documentId: string;
  /** Stored directly as Blob (no heap ArrayBuffer copy). */
  blob?: Blob;
  /** Legacy pre-memory-fix fallback for reading older entries. */
  bytes?: ArrayBuffer;
  byteSize: number;
  savedAt: string;
}

export type BlobSaveFailureReason =
  | 'quota_exceeded'
  | 'too_large'
  | 'storage_unavailable'
  | 'transaction_failed';

export type BlobSaveResult =
  | { ok: true }
  | { ok: false; reason: BlobSaveFailureReason; message: string };

export type BlobReadResult =
  | { ok: true; blob: Blob | null; byteSize?: number }
  | { ok: false; reason: 'storage_unavailable' | 'transaction_failed'; message: string };

export type BlobListResult =
  | { ok: true; ids: string[] }
  | { ok: false; reason: 'storage_unavailable' | 'transaction_failed'; message: string };

export type BlobDeleteResult =
  | { ok: true }
  | { ok: false; reason: 'storage_unavailable' | 'transaction_failed'; message: string };

export interface StorageQuotaEstimate {
  supported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  persisted: boolean | null;
}

export interface BlobStoreDiagnostics {
  ok: boolean;
  blobCount: number;
  totalBytes: number;
  inconsistentIds: string[];
  estimate: StorageQuotaEstimate;
  errorMessage?: string;
}

let blobDbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function classifyBlobError(err: unknown): 'quota_exceeded' | 'storage_unavailable' | 'transaction_failed' {
  if (!isIndexedDbAvailable()) {
    return 'storage_unavailable';
  }
  const name = err instanceof Error ? err.name : (err as { name?: string } | null)?.name ?? '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'QuotaExceededError' || /quota/i.test(message)) {
    return 'quota_exceeded';
  }
  if (name === 'SecurityError' || /storage.*unavailable|not allowed|blocked/i.test(message)) {
    return 'storage_unavailable';
  }
  return 'transaction_failed';
}

export function openBlobDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB storage is unavailable.'));
  }
  if (blobDbPromise) {
    return blobDbPromise;
  }
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(BLOB_DB_NAME, BLOB_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'documentId' });
      }
    };
    req.onblocked = () => {
      reject(new Error('PDF blob store upgrade blocked by another open tab.'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (blobDbPromise === pending) {
          blobDbPromise = null;
        }
      };
      db.onclose = () => {
        if (blobDbPromise === pending) {
          blobDbPromise = null;
        }
      };
      resolve(db);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('PDF blob store failed to open.'));
    };
  }).catch((err: unknown) => {
    if (blobDbPromise === pending) {
      blobDbPromise = null;
    }
    throw err;
  });

  blobDbPromise = pending;
  return pending;
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('PDF blob transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('PDF blob transaction aborted.'));
  });
}

export async function savePdfBlobDetailed(
  documentId: string,
  blob: Blob,
): Promise<BlobSaveResult> {
  if (blob.size > WEB_PDF_BUDGET.maxBlobCacheBytes) {
    const limitMb = Math.round(WEB_PDF_BUDGET.maxBlobCacheBytes / (1024 * 1024));
    return {
      ok: false,
      reason: 'too_large',
      message: `Original PDF exceeds the ${limitMb} MB local page-viewer cache limit.`,
    };
  }
  if (!isIndexedDbAvailable()) {
    return {
      ok: false,
      reason: 'storage_unavailable',
      message: 'Browser IndexedDB storage is unavailable for caching the original PDF.',
    };
  }
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    const row: PdfBlobRow = {
      documentId,
      blob,
      byteSize: blob.size,
      savedAt: new Date().toISOString(),
    };
    tx.objectStore(BLOB_STORE).put(row);
    await txComplete(tx);
    return { ok: true };
  } catch (err: unknown) {
    const reason = classifyBlobError(err);
    return {
      ok: false,
      reason,
      message:
        reason === 'quota_exceeded'
          ? 'Browser storage quota exceeded while caching the original PDF.'
          : err instanceof Error
            ? err.message
            : 'Failed to save original PDF blob.',
    };
  }
}

export async function getPdfBlobDetailed(documentId: string): Promise<BlobReadResult> {
  if (!isIndexedDbAvailable()) {
    return {
      ok: false,
      reason: 'storage_unavailable',
      message: 'Browser IndexedDB storage is unavailable.',
    };
  }
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const row = await new Promise<PdfBlobRow | undefined>((resolve, reject) => {
      const req = tx.objectStore(BLOB_STORE).get(documentId);
      req.onsuccess = () => resolve(req.result as PdfBlobRow | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to read cached PDF blob.'));
    });
    if (!row) return { ok: true, blob: null };
    if (row.blob) {
      return { ok: true, blob: row.blob, byteSize: row.blob.size };
    }
    if (row.bytes) {
      const blob = new Blob([row.bytes], { type: 'application/pdf' });
      return { ok: true, blob, byteSize: blob.size };
    }
    return { ok: true, blob: null };
  } catch (err: unknown) {
    const classified = classifyBlobError(err);
    return {
      ok: false,
      reason: classified === 'storage_unavailable' ? 'storage_unavailable' : 'transaction_failed',
      message: err instanceof Error ? err.message : 'Failed to read cached PDF blob.',
    };
  }
}

export async function listPdfBlobIdsDetailed(): Promise<BlobListResult> {
  if (!isIndexedDbAvailable()) {
    return {
      ok: false,
      reason: 'storage_unavailable',
      message: 'Browser IndexedDB storage is unavailable.',
    };
  }
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = tx.objectStore(BLOB_STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to list PDF blob keys.'));
    });
    return { ok: true, ids: keys.map((k) => String(k)) };
  } catch (err: unknown) {
    const classified = classifyBlobError(err);
    return {
      ok: false,
      reason: classified === 'storage_unavailable' ? 'storage_unavailable' : 'transaction_failed',
      message: err instanceof Error ? err.message : 'Failed to list cached PDF blobs.',
    };
  }
}

export async function deletePdfBlobDetailed(documentId: string): Promise<BlobDeleteResult> {
  if (!isIndexedDbAvailable()) {
    return {
      ok: false,
      reason: 'storage_unavailable',
      message: 'Browser IndexedDB storage is unavailable.',
    };
  }
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    tx.objectStore(BLOB_STORE).delete(documentId);
    await txComplete(tx);
    return { ok: true };
  } catch (err: unknown) {
    const classified = classifyBlobError(err);
    return {
      ok: false,
      reason: classified === 'storage_unavailable' ? 'storage_unavailable' : 'transaction_failed',
      message: err instanceof Error ? err.message : 'Failed to delete cached PDF blob.',
    };
  }
}

export async function getStorageEstimate(): Promise<StorageQuotaEstimate> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, usageBytes: null, quotaBytes: null, persisted: null };
  }
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let persisted: boolean | null = null;
  if (typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    } catch {
      // Leave null when unsupported/restricted.
    }
  }
  if (typeof navigator.storage.persisted === 'function') {
    try {
      persisted = await navigator.storage.persisted();
    } catch {
      // Leave null.
    }
  }
  return {
    supported: typeof navigator.storage.estimate === 'function',
    usageBytes,
    quotaBytes,
    persisted,
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getBlobStoreDiagnostics(): Promise<BlobStoreDiagnostics> {
  const estimate = await getStorageEstimate();
  if (!isIndexedDbAvailable()) {
    return {
      ok: false,
      blobCount: 0,
      totalBytes: 0,
      inconsistentIds: [],
      estimate,
      errorMessage: 'IndexedDB storage is unavailable.',
    };
  }
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const rows = await new Promise<PdfBlobRow[]>((resolve, reject) => {
      const req = tx.objectStore(BLOB_STORE).getAll();
      req.onsuccess = () => resolve(req.result as PdfBlobRow[]);
      req.onerror = () => reject(req.error ?? new Error('Failed to inspect PDF blobs.'));
    });
    let totalBytes = 0;
    const inconsistentIds: string[] = [];
    for (const row of rows) {
      const actualSize = row.blob?.size ?? row.bytes?.byteLength ?? -1;
      if (actualSize < 0 || actualSize !== row.byteSize) {
        inconsistentIds.push(row.documentId);
      }
      if (actualSize > 0) {
        totalBytes += actualSize;
      }
    }
    return {
      ok: true,
      blobCount: rows.length,
      totalBytes,
      inconsistentIds,
      estimate,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      blobCount: 0,
      totalBytes: 0,
      inconsistentIds: [],
      estimate,
      errorMessage: err instanceof Error ? err.message : 'Failed to inspect PDF blob store.',
    };
  }
}

// Backwards-compatible wrappers used by existing cross-platform callers & tests.
export async function savePdfBlob(documentId: string, blob: Blob): Promise<boolean> {
  return (await savePdfBlobDetailed(documentId, blob)).ok;
}

export async function getPdfBlob(documentId: string): Promise<Blob | null> {
  const res = await getPdfBlobDetailed(documentId);
  return res.ok ? res.blob : null;
}

export async function listPdfBlobIds(): Promise<string[]> {
  const res = await listPdfBlobIdsDetailed();
  return res.ok ? res.ids : [];
}

export async function deletePdfBlob(documentId: string): Promise<void> {
  await deletePdfBlobDetailed(documentId);
}
