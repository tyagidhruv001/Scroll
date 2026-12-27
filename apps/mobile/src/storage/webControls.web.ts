import { requestPersistentStorage } from '../pdf/pdfBlobStore.web';
import {
  getStorageDiagnostics,
  removeCachedOriginalPdf,
} from './repository.web';

export interface WebStorageDiagnosticsSummary {
  supported: boolean;
  blobCount: number;
  blobTotalBytes: number;
  usageBytes: number | null;
  quotaBytes: number | null;
  persisted: boolean | null;
  pendingDeletions: number;
  cleanupErrors: string[];
  prefsCorrupt: boolean;
  statsCorrupt: boolean;
}

export async function getWebStorageDiagnostics(): Promise<WebStorageDiagnosticsSummary> {
  const diag = await getStorageDiagnostics();
  return {
    supported: true,
    blobCount: diag.blobStore.blobCount,
    blobTotalBytes: diag.blobStore.totalBytes,
    usageBytes: diag.blobStore.estimate.usageBytes,
    quotaBytes: diag.blobStore.estimate.quotaBytes,
    persisted: diag.blobStore.estimate.persisted,
    pendingDeletions: diag.pendingDeletions,
    cleanupErrors: diag.cleanupErrors,
    prefsCorrupt: diag.prefsCorrupt,
    statsCorrupt: diag.statsCorrupt,
  };
}

export function requestWebPersistentStorage(): Promise<boolean> {
  return requestPersistentStorage();
}

export function clearCachedOriginalPdf(documentId: string): Promise<{
  ok: boolean;
  message?: string;
}> {
  return removeCachedOriginalPdf(documentId);
}
