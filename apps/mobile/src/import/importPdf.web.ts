import * as DocumentPicker from 'expo-document-picker';
import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import { extractPdfToSlides } from '../pdf/extractPdf';
import { getPdfBlob, savePdfBlob } from '../pdf/pdfBlobStore';
import { scrollRepository } from '../storage/repository';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from './pdfGuards';

export type ImportPdfResult =
  | { status: 'canceled' }
  | { status: 'error'; message: string }
  | { status: 'imported'; document: DocumentMeta; truncated?: boolean };

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Validates, hashes, extracts, and caches a browser `File` object.
 * Shared by both the file picker and the drag-and-drop zone on `/convert`.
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

  const headerBuffer = await file.slice(0, 5).arrayBuffer();
  const check = validateUntrustedPdfHeader({
    fileName: displayName ?? file.name,
    byteSize: file.size,
    headerBytes: new Uint8Array(headerBuffer),
  });
  if (!check.ok) {
    return { status: 'error', message: check.reason };
  }

  const fullBytes = await file.arrayBuffer();
  if (signal?.aborted) {
    return { status: 'canceled' };
  }

  const hashBuffer = await crypto.subtle.digest('SHA-256', fullBytes);
  const sha256 = bufferToHex(hashBuffer);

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
      await savePdfBlob(existing.id, fullBytes);
    }
    return { status: 'imported', document: existing };
  }

  const parsingDoc: DocumentMeta = {
    ...doc,
    status: 'parsing',
    slideCount: 0,
    errorMessage: undefined,
    updatedAt: new Date().toISOString(),
  };
  await scrollRepository.upsertDocument(parsingDoc);

  const extracted = await extractPdfToSlides({
    documentId: doc.id,
    bytes: fullBytes,
    onProgress,
    signal,
  });

  if (!extracted.ok) {
    if (extracted.canceled) {
      if (!existing) {
        await scrollRepository.softDeleteDocument(doc.id);
      }
      return { status: 'canceled' };
    }
    await scrollRepository.upsertDocument({
      ...parsingDoc,
      status: 'error',
      errorMessage: extracted.reason.slice(0, 500),
      updatedAt: new Date().toISOString(),
    });
    return { status: 'error', message: extracted.reason };
  }

  await scrollRepository.replaceSlides(doc.id, extracted.slides);
  const readyDoc: DocumentMeta = {
    ...parsingDoc,
    status: 'ready',
    pageCount: extracted.pageCount,
    slideCount: extracted.slides.length,
    errorMessage: undefined,
    updatedAt: new Date().toISOString(),
  };
  await scrollRepository.upsertDocument(readyDoc);
  // Best-effort local-only cache so the Original PDF Page Viewer works offline.
  await savePdfBlob(doc.id, fullBytes);

  return {
    status: 'imported',
    document: readyDoc,
    truncated: extracted.truncated,
  };
}

/**
 * Web PDF import flow (strictly `.web.ts`, zero base64 allocation).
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
