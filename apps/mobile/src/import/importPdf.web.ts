import * as DocumentPicker from 'expo-document-picker';
import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import { extractPdfToSlides } from '../pdf/extractPdf';
import { getPdfBlob, savePdfBlob } from '../pdf/pdfBlobStore';
import { hashBlobStreaming } from '../pdf/sha256Stream';
import { WEB_PDF_BUDGET } from '../pdf/webMemoryBudget';
import { scrollRepository } from '../storage/repository';
import { deriveImportJobId, type ImportJob } from '../storage/types';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from './pdfGuards';

export type ImportPdfResult =
  | { status: 'canceled' }
  | { status: 'error'; message: string }
  | { status: 'imported'; document: DocumentMeta; truncated?: boolean; note?: string };

/**
 * Memory-efficient Web PDF import flow (strictly `.web.ts`, zero full-file `ArrayBuffer`):
 * 1. Enforce honest Web size ceiling (`50 MB`) before reading any payload bytes
 * 2. Read only the first 5 bytes for `%PDF-` signature validation
 * 3. Compute incremental SHA-256 in 1 MB slices (`hashBlobStreaming`)
 * 4. Extract page-by-page via PDF.js `PDFDataRangeTransport` (`64 KB` chunks)
 * 5. Cache raw `Blob` (no copy, `<= 25 MB` cap) for Original PDF Page Viewer
 */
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

  const existing = await scrollRepository.getDocument(doc.id);
  if (existing && existing.status === 'ready' && existing.slideCount > 0) {
    const existingBlob = await getPdfBlob(existing.id);
    if (!existingBlob) {
      await savePdfBlob(existing.id, file);
    }
    return { status: 'imported', document: existing };
  }

  const nowIso = new Date().toISOString();
  const generation = Date.now();
  const job: ImportJob = {
    id: deriveImportJobId(doc.id, generation),
    documentId: doc.id,
    status: 'parsing',
    processedPages: 0,
    totalPages: 0,
    generation,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const parsingDoc: DocumentMeta = {
    ...doc,
    status: 'parsing',
    slideCount: 0,
    errorMessage: undefined,
    updatedAt: nowIso,
  };
  await scrollRepository.upsertDocument(parsingDoc);
  await scrollRepository.upsertImportJob(job);

  let lastJobPersistPage = 0;
  const extracted = await extractPdfToSlides({
    documentId: doc.id,
    file,
    onProgress: (prog) => {
      onProgress?.(prog);
      if (
        prog.phase === 'converting' &&
        (prog.currentPage - lastJobPersistPage >= 5 || prog.currentPage === prog.totalPages)
      ) {
        lastJobPersistPage = prog.currentPage;
        job.processedPages = prog.currentPage;
        job.totalPages = prog.totalPages;
        job.updatedAt = new Date().toISOString();
        void scrollRepository.upsertImportJob({ ...job }).catch(() => undefined);
      }
    },
    signal,
  });

  if (!extracted.ok) {
    if (extracted.canceled) {
      await scrollRepository.upsertImportJob({
        ...job,
        status: 'canceled',
        errorMessage: extracted.reason,
        updatedAt: new Date().toISOString(),
      });
      if (!existing) {
        await scrollRepository.permanentlyDeleteDocument(doc.id);
      }
      return { status: 'canceled' };
    }
    const errIso = new Date().toISOString();
    await scrollRepository.upsertImportJob({
      ...job,
      status: 'failed',
      errorMessage: extracted.reason.slice(0, 500),
      updatedAt: errIso,
    });
    await scrollRepository.upsertDocument({
      ...parsingDoc,
      status: 'error',
      errorMessage: extracted.reason.slice(0, 500),
      updatedAt: errIso,
    });
    return { status: 'error', message: extracted.reason };
  }

  // Persisting phase (chunked generation write -> atomic publish -> mark completed).
  await scrollRepository.upsertImportJob({
    ...job,
    status: 'persisting',
    processedPages: extracted.pageCount,
    totalPages: extracted.pageCount,
    updatedAt: new Date().toISOString(),
  });

  try {
    await scrollRepository.replaceSlides(doc.id, extracted.slides, { generation });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to save converted slides.';
    const errIso = new Date().toISOString();
    await scrollRepository.upsertImportJob({
      ...job,
      status: 'failed',
      errorMessage: msg.slice(0, 500),
      updatedAt: errIso,
    });
    await scrollRepository.upsertDocument({
      ...parsingDoc,
      status: 'error',
      errorMessage: msg.slice(0, 500),
      updatedAt: errIso,
    });
    return { status: 'error', message: msg };
  }

  const readyIso = new Date().toISOString();
  const readyDoc: DocumentMeta = {
    ...parsingDoc,
    status: 'ready',
    pageCount: extracted.pageCount,
    slideCount: extracted.slides.length,
    errorMessage: undefined,
    updatedAt: readyIso,
  };
  await scrollRepository.upsertDocument(readyDoc);
  await scrollRepository.upsertImportJob({
    ...job,
    status: 'completed',
    processedPages: extracted.pageCount,
    totalPages: extracted.pageCount,
    updatedAt: readyIso,
  });
  // Best-effort local-only Blob cache (no heap copy, skipped automatically > 25 MB).
  const cached = await savePdfBlob(doc.id, file);
  const note =
    extracted.truncationReason ??
    (!cached ? 'Converted via streaming range load (too large to cache original pages locally).' : undefined);

  return {
    status: 'imported',
    document: readyDoc,
    truncated: extracted.truncated,
    note,
  };
}

/**
 * Web PDF import flow (strictly `.web.ts`, zero base64, zero full-file ArrayBuffer).
 */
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
