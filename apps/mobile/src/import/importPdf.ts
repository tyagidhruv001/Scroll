import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import { scrollRepository } from '../storage/repository';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from './pdfGuards';

export type ImportPdfResult =
  | { status: 'canceled' }
  | { status: 'error'; message: string }
  | { status: 'imported'; document: DocumentMeta; truncated?: boolean; note?: string };

/**
 * Native PDF import flow:
 * - Picks PDF via system picker (`base64: false`)
 * - Reads only the first 5 bytes via FileHandle for `%PDF-` check
 * - Computes native SHA-256 digest without loading PDF bytes into JS heap
 * - Copies verified file to app-private `pdfs/<sha256>.pdf` (no original filename on disk)
 */
export async function importPdfFile(
  _file: unknown,
  _onProgress?: (progress: ExtractPdfProgress) => void,
  _signal?: AbortSignal,
  _displayName?: string,
): Promise<ImportPdfResult> {
  return {
    status: 'error',
    message: 'Drag-and-drop file import is available on Web only.',
  };
}

export async function pickAndImportPdf(
  _onProgress?: (progress: ExtractPdfProgress) => void,
  _signal?: AbortSignal,
): Promise<ImportPdfResult> {
  const result = await DocumentPicker.getDocumentAsync({
    type: 'application/pdf',
    copyToCacheDirectory: true,
    multiple: false,
    base64: false,
  });

  if (result.canceled || !result.assets[0]) {
    return { status: 'canceled' };
  }

  const asset = result.assets[0];
  const sourceFile = new File(asset.uri);
  const byteSize = asset.size ?? sourceFile.info().size ?? 0;

  let headerBytes: Uint8Array;
  const handle = sourceFile.open(FileMode.ReadOnly);
  try {
    headerBytes = handle.readBytesSync(5);
  } finally {
    handle.close();
  }

  const check = validateUntrustedPdfHeader({
    fileName: asset.name,
    byteSize,
    headerBytes,
  });
  if (!check.ok) {
    return { status: 'error', message: check.reason };
  }

  const sha256 = (await sourceFile.digest('SHA-256')).toLowerCase();
  const pdfDir = new Directory(Paths.document, 'pdfs');
  if (!pdfDir.exists) {
    pdfDir.create({ intermediates: true, idempotent: true });
  }

  const destFile = new File(pdfDir, `${sha256}.pdf`);
  if (!destFile.exists) {
    await sourceFile.copy(destFile, { overwrite: true });
  }

  const { doc, placeholderSlides } = buildImportedDocumentRecord({
    safeFileName: check.safeFileName,
    title: check.title,
    sha256,
    byteSize,
    sourceUri: destFile.uri,
  });

  const existing = await scrollRepository.getDocument(doc.id);
  if (existing) {
    return { status: 'imported', document: existing };
  }

  await scrollRepository.upsertDocument(doc);
  await scrollRepository.replaceSlides(doc.id, placeholderSlides);
  return { status: 'imported', document: doc };
}
