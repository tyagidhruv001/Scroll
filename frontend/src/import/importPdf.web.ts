import * as DocumentPicker from 'expo-document-picker';
import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import { extractPdfToSlides } from '../pdf/extractPdf';
import {
  getPdfBlobDetailed,
  savePdfBlobDetailed,
  type BlobSaveResult,
} from '../pdf/pdfBlobStore.web';
import { hashBlobStreaming } from '../pdf/sha256Stream';
import { WEB_PDF_BUDGET } from '../pdf/webMemoryBudget';
import {
  scrollRepository,
  stageAndPublishSlides,
  updateImportJobIfActive,
} from '../storage/repository.web';
import {
  createGenerationId,
  deriveImportJobId,
  type ImportJob,
} from '../storage/types';
import { tryWithDocumentImportLock, type ImportLockLease } from './importLock.web';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from './pdfGuards';

export type ImportPdfResult =
  | { status: 'canceled' }
  | { status: 'error'; message: string }
  | { status: 'imported'; document: DocumentMeta; truncated?: boolean; note?: string };

function formatBlobCacheNote(res: BlobSaveResult): string | undefined {
  if (res.ok) return undefined;
  switch (res.reason) {
    case 'too_large':
      return 'Converted via streaming range load (too large to cache original pages locally).';
    case 'quota_exceeded':
      return 'Converted slides saved, but browser storage quota prevented caching original PDF pages.';
    case 'storage_unavailable':
      return 'Converted slides saved, but local PDF blob storage is unavailable.';
    case 'transaction_failed':
      return 'Converted slides saved, but caching original PDF pages failed.';
  }
}

async function runLockedImport(params: {
  docBase: DocumentMeta;
  existing: DocumentMeta | null;
  file: Blob;
  lease: ImportLockLease;
  onProgress?: (progress: ExtractPdfProgress) => void;
  signal?: AbortSignal;
}): Promise<ImportPdfResult> {
  const { docBase, existing, file, lease, onProgress, signal } = params;
  const startedAt = Date.now();
  const nowIso = new Date(startedAt).toISOString();
  const generationId = createGenerationId();
  const hasPreviousReady = Boolean(
    existing && existing.status === 'ready' && existing.slideCount > 0,
  );
  const expectedPreviousGenerationId = existing?.activeGenerationId;

  const job: ImportJob = {
    id: deriveImportJobId(docBase.id, generationId),
    documentId: docBase.id,
    status: 'extracting',
    processedPages: 0,
    currentPage: 0,
    totalPages: 0,
    progress: 0,
    startedAt,
    generationId,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // Preserve reading history/createdAt when re-importing an existing document.
  const parsingDoc: DocumentMeta = {
    ...docBase,
    createdAt: existing?.createdAt ?? docBase.createdAt,
    lastSlideIndex: existing?.lastSlideIndex ?? 0,
    lastSourcePageIndex: existing?.lastSourcePageIndex ?? 0,
    status: 'parsing',
    slideCount: hasPreviousReady ? existing!.slideCount : 0,
    errorMessage: undefined,
    updatedAt: nowIso,
  };

  await scrollRepository.upsertDocument(parsingDoc);
  await scrollRepository.upsertImportJob(job);

  // Serialize progress writes so no stale update can land after terminal job status.
  let progressChain: Promise<unknown> = Promise.resolve();
  let lastJobPersistPage = 0;
  let terminalReached = false;

  const enqueueProgressWrite = (snapshot: ImportJob) => {
    if (terminalReached) return;
    progressChain = progressChain
      .then(() => {
        if (terminalReached) return false;
        return updateImportJobIfActive(snapshot);
      })
      .catch(() => undefined);
  };

  const extracted = await extractPdfToSlides({
    documentId: docBase.id,
    file,
    onProgress: (prog) => {
      onProgress?.(prog);
      if (
        prog.phase === 'converting' &&
        (prog.currentPage - lastJobPersistPage >= 5 || prog.currentPage === prog.totalPages)
      ) {
        lastJobPersistPage = prog.currentPage;
        const pct =
          prog.totalPages > 0
            ? Math.min(99, Math.round((prog.currentPage / prog.totalPages) * 100))
            : 0;
        job.currentPage = prog.currentPage;
        job.processedPages = prog.currentPage;
        job.totalPages = prog.totalPages;
        job.progress = pct;
        job.updatedAt = new Date().toISOString();
        enqueueProgressWrite({ ...job });
      }
    },
    signal,
  });

  const finalizeCanceled = async (cancelReason: string): Promise<ImportPdfResult> => {
    terminalReached = true;
    await progressChain;
    const endIso = new Date().toISOString();
    await scrollRepository.upsertImportJob({
      ...job,
      status: 'cancelled',
      errorMessage: cancelReason,
      error: { code: 'CANCELED', message: cancelReason },
      updatedAt: endIso,
    });
    if (!existing) {
      await scrollRepository.permanentlyDeleteDocument(docBase.id);
    } else if (hasPreviousReady) {
      await scrollRepository.upsertDocument({ ...existing, updatedAt: endIso });
    } else {
      await scrollRepository.upsertDocument({
        ...parsingDoc,
        status: 'error',
        errorMessage: 'Import canceled — tap Retry to re-convert.',
        updatedAt: endIso,
      });
    }
    return { status: 'canceled' };
  };

  if (!extracted.ok) {
    terminalReached = true;
    await progressChain;
    const endIso = new Date().toISOString();
    if (extracted.canceled) {
      return finalizeCanceled(extracted.reason);
    }

    const reason = extracted.reason.slice(0, 500);
    await scrollRepository.upsertImportJob({
      ...job,
      status: 'failed',
      errorMessage: reason,
      error: { code: 'EXTRACTION_FAILED', message: reason },
      updatedAt: endIso,
    });
    if (hasPreviousReady) {
      await scrollRepository.upsertDocument({ ...existing!, updatedAt: endIso });
    } else {
      await scrollRepository.upsertDocument({
        ...parsingDoc,
        status: 'error',
        errorMessage: reason,
        updatedAt: endIso,
      });
    }
    return { status: 'error', message: extracted.reason };
  }

  if (signal?.aborted) {
    return finalizeCanceled('Conversion canceled before caching PDF.');
  }

  // Persist PDF blob best-effort (separate DB) with explicit typed failure reasons.
  const blobSave = await savePdfBlobDetailed(docBase.id, file);

  if (signal?.aborted) {
    return finalizeCanceled('Conversion canceled before publishing slides.');
  }
  const blobNote = formatBlobCacheNote(blobSave);

  const persistingJob: ImportJob = {
    ...job,
    status: 'persisting',
    processedPages: extracted.pageCount,
    currentPage: extracted.pageCount,
    totalPages: extracted.pageCount,
    progress: 99,
    updatedAt: new Date().toISOString(),
  };
  await progressChain;
  await updateImportJobIfActive(persistingJob);

  try {
    const published = await stageAndPublishSlides({
      documentId: docBase.id,
      slides: extracted.slides,
      generationId,
      pageCount: extracted.pageCount,
      truncated: extracted.truncated,
      truncationReason: extracted.truncationReason,
      originalPdfAvailable: blobSave.ok,
      expectedPreviousGenerationId,
      lockFencingToken: lease.fencingToken,
      verifyLockOwnership: lease.verifyStillHeld,
      job: persistingJob,
    });
    terminalReached = true;
    await progressChain;
    const note = extracted.truncationReason ?? blobNote;
    return {
      status: 'imported',
      document: published.document,
      truncated: extracted.truncated,
      note,
    };
  } catch (err: unknown) {
    terminalReached = true;
    await progressChain;
    const msg = (err instanceof Error ? err.message : 'Failed to save converted slides.').slice(
      0,
      500,
    );
    const errIso = new Date().toISOString();
    await scrollRepository.upsertImportJob({
      ...persistingJob,
      status: 'failed',
      errorMessage: msg,
      error: { code: 'PERSIST_FAILED', message: msg },
      updatedAt: errIso,
    });
    if (hasPreviousReady) {
      await scrollRepository.upsertDocument({ ...existing!, updatedAt: errIso });
    } else {
      await scrollRepository.upsertDocument({
        ...parsingDoc,
        status: 'error',
        errorMessage: msg,
        updatedAt: errIso,
      });
    }
    return { status: 'error', message: msg };
  }
}

export async function importPdfFile(
  file: File,
  onProgress?: (progress: ExtractPdfProgress) => void,
  signal?: AbortSignal,
  displayName?: string,
): Promise<ImportPdfResult> {
  if (signal?.aborted) {
    return { status: 'canceled' };
  }

  if (file.size > WEB_PDF_BUDGET.maxPdfBytes) {
    const limitMb = Math.round(WEB_PDF_BUDGET.maxPdfBytes / (1024 * 1024));
    return {
      status: 'error',
      message: `PDF exceeds the ${limitMb} MB browser limit. Larger files are reserved for the native mobile engine.`,
    };
  }

  const headerBuffer = await file.slice(0, 5).arrayBuffer();
  const check = validateUntrustedPdfHeader({
    fileName: displayName ?? file.name,
    byteSize: file.size,
    headerBytes: new Uint8Array(headerBuffer),
  });
  if (!check.ok) {
    return { status: 'error', message: check.reason };
  }

  let sha256: string;
  try {
    sha256 = await hashBlobStreaming(file, {
      chunkBytes: WEB_PDF_BUDGET.hashChunkBytes,
      signal,
      onProgress: (hashed, total) => {
        onProgress?.({
          currentPage: Math.max(1, Math.round(hashed / (1024 * 1024))),
          totalPages: Math.max(1, Math.ceil(total / (1024 * 1024))),
          phase: 'hashing',
        });
      },
    });
  } catch (err: unknown) {
    if (signal?.aborted) {
      return { status: 'canceled' };
    }
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Failed to hash PDF file.',
    };
  }

  if (signal?.aborted) {
    return { status: 'canceled' };
  }

  const { doc } = buildImportedDocumentRecord({
    safeFileName: check.safeFileName,
    title: check.title,
    sha256,
    byteSize: file.size,
  });

  const lockResult = await tryWithDocumentImportLock(doc.id, async (lease) => {
    const existing = await scrollRepository.getDocument(doc.id);
    if (existing && existing.status === 'ready' && existing.slideCount > 0) {
      const existingBlob = await getPdfBlobDetailed(existing.id);
      if (existingBlob.ok && !existingBlob.blob) {
        const cached = await savePdfBlobDetailed(existing.id, file);
        if (cached.ok) {
          await scrollRepository.upsertDocument({
            ...existing,
            originalPdfAvailable: true,
            updatedAt: new Date().toISOString(),
          });
        }
        return {
          status: 'imported' as const,
          document: existing,
          note: formatBlobCacheNote(cached),
        };
      }
      return { status: 'imported' as const, document: existing };
    }

    return runLockedImport({
      docBase: doc,
      existing,
      file,
      lease,
      onProgress,
      signal,
    });
  });

  if (!lockResult.acquired) {
    return {
      status: 'error',
      message: 'This PDF is already being imported in another tab or session.',
    };
  }
  return lockResult.value;
}

export async function retryWebDocumentImport(
  doc: DocumentMeta,
  onProgress?: (progress: ExtractPdfProgress) => void,
  signal?: AbortSignal,
): Promise<ImportPdfResult | { status: 'missing_blob' }> {
  const lockResult = await tryWithDocumentImportLock(doc.id, async (lease) => {
    const blobRead = await getPdfBlobDetailed(doc.id);
    if (!blobRead.ok) {
      return { status: 'error' as const, message: blobRead.message };
    }
    if (!blobRead.blob) {
      return { status: 'missing_blob' as const };
    }
    const existing = await scrollRepository.getDocument(doc.id);
    if (!existing) {
      return { status: 'error' as const, message: 'Document no longer exists.' };
    }
    if (existing.status === 'ready' && existing.slideCount > 0) {
      return { status: 'imported' as const, document: existing };
    }
    return runLockedImport({
      docBase: existing,
      existing,
      file: blobRead.blob,
      lease,
      onProgress,
      signal,
    });
  });

  if (!lockResult.acquired) {
    return {
      status: 'error',
      message: 'This PDF is already being converted in another tab.',
    };
  }
  return lockResult.value;
}

export async function pickAndImportPdf(
  onProgress?: (progress: ExtractPdfProgress) => void,
  signal?: AbortSignal,
): Promise<ImportPdfResult> {
  const result = await DocumentPicker.getDocumentAsync({
    type: 'application/pdf',
    copyToCacheDirectory: false,
    multiple: false,
    base64: false,
  });

  if (result.canceled || !result.assets[0]) {
    return { status: 'canceled' };
  }

  const asset = result.assets[0];
  if (!asset.file) {
    return {
      status: 'error',
      message: 'Browser did not expose a readable File object.',
    };
  }

  return importPdfFile(asset.file, onProgress, signal, asset.name);
}
