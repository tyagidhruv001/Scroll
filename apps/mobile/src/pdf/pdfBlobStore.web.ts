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

function openBlobDb(): Promise<IDBDatabase> {
  if (blobDbPromise) {
    return blobDbPromise;
  }
  blobDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(BLOB_DB_NAME, BLOB_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'documentId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('PDF blob store failed to open.'));
  });
  return blobDbPromise;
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
