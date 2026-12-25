import * as DocumentPicker from 'expo-document-picker';
import type { DocumentMeta } from '@scroll/contracts';
import { scrollRepository } from '../storage/repository';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from './pdfGuards';

export type ImportPdfResult =
  | { status: 'canceled' }
  | { status: 'error'; message: string }
  | { status: 'imported'; document: DocumentMeta };

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Web PDF import flow (strictly `.web.ts`, zero base64 allocation).
 */
export async function pickAndImportPdf(): Promise<ImportPdfResult> {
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
  const file = asset.file;
  if (!file) {
    return {
      status: 'error',
      message: 'Browser did not expose a readable File object.',
    };
  }

  const headerBuffer = await file.slice(0, 5).arrayBuffer();
  const check = validateUntrustedPdfHeader({
    fileName: asset.name,
    byteSize: file.size,
    headerBytes: new Uint8Array(headerBuffer),
  });
  if (!check.ok) {
    return { status: 'error', message: check.reason };
  }

  const fullBytes = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', fullBytes);
  const sha256 = bufferToHex(hashBuffer);

  const { doc, placeholderSlides } = buildImportedDocumentRecord({
    safeFileName: check.safeFileName,
    title: check.title,
    sha256,
    byteSize: file.size,
  });

  const existing = await scrollRepository.getDocument(doc.id);
  if (existing) {
    return { status: 'imported', document: existing };
  }

  await scrollRepository.upsertDocument(doc);
  await scrollRepository.replaceSlides(doc.id, placeholderSlides);
  return { status: 'imported', document: doc };
}
