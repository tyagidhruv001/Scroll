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
  return {
    supported: false,
    blobCount: 0,
    blobTotalBytes: 0,
    usageBytes: null,
    quotaBytes: null,
    persisted: null,
    pendingDeletions: 0,
    cleanupErrors: [],
    prefsCorrupt: false,
    statsCorrupt: false,
  };
}

export async function requestWebPersistentStorage(): Promise<boolean> {
  return false;
}

export async function clearCachedOriginalPdf(_documentId: string): Promise<{
  ok: boolean;
  message?: string;
}> {
  return { ok: false, message: 'Original PDF cache clearing is available on Web only.' };
}
