import type { DocumentMeta } from '@scroll/contracts';
import type { ExtractPdfProgress } from '../pdf/extractPdf';
import type { ImportPdfResult } from './importPdf';

export type RetryImportResult = ImportPdfResult | { status: 'missing_blob' };

/**
 * Native stub — keeps native import pipeline unchanged while Web routes Retry
 * through the cross-tab-locked orchestrator with atomic publication.
 */
export async function retryDocumentImport(
  _doc: DocumentMeta,
  _onProgress?: (progress: ExtractPdfProgress) => void,
  _signal?: AbortSignal,
): Promise<RetryImportResult> {
  return {
    status: 'error',
    message: 'PDF re-conversion retry is available on Web only.',
  };
}
