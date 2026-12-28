import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import { retryWebDocumentImport, type ImportPdfResult } from './importPdf.web';

export type RetryImportResult = ImportPdfResult | { status: 'missing_blob' };

export function retryDocumentImport(
  doc: DocumentMeta,
  onProgress?: (progress: ExtractPdfProgress) => void,
  signal?: AbortSignal,
): Promise<RetryImportResult> {
  return retryWebDocumentImport(doc, onProgress, signal);
}
