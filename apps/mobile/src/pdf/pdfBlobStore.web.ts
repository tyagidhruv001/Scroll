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

let blobDbPromise: Promise<IDBDatabase> | null = null;

export function openBlobDb(): Promise<IDBDatabase> {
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
    // Reset cached promise on EVERY failure path so retries can recover cleanly (F10).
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

/**
 * Local-only IndexedDB cache for uploaded PDF `Blob`s on Web.
 * - Stores `Blob` directly (zero `ArrayBuffer` heap duplication).
 * - Enforces `WEB_PDF_BUDGET.maxBlobCacheBytes` (25 MB) to protect mobile quotas.
 * - Never synced to backend or outbox. Returns `false` cleanly on limit/quota failure.
 */
export async function savePdfBlob(
  documentId: string,
  blob: Blob,
): Promise<boolean> {
  if (blob.size > WEB_PDF_BUDGET.maxBlobCacheBytes) {
    return false;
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
    return true;
  } catch {
    return false;
  }
}

export async function getPdfBlob(documentId: string): Promise<Blob | null> {
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const row = await new Promise<PdfBlobRow | undefined>((resolve, reject) => {
      const req = tx.objectStore(BLOB_STORE).get(documentId);
      req.onsuccess = () => resolve(req.result as PdfBlobRow | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to read cached PDF blob.'));
    });
    if (!row) return null;
    if (row.blob) return row.blob;
    if (row.bytes) return new Blob([row.bytes], { type: 'application/pdf' });
    return null;
  } catch {
    return null;
  }
}

export async function listPdfBlobIds(): Promise<string[]> {
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = tx.objectStore(BLOB_STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to list PDF blob keys.'));
    });
    return keys.map((k) => String(k));
  } catch {
    return [];
  }
}

export async function deletePdfBlob(documentId: string): Promise<void> {
  try {
    const db = await openBlobDb();
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    tx.objectStore(BLOB_STORE).delete(documentId);
    await txComplete(tx);
  } catch {
    // Best-effort cleanup.
  }
}
