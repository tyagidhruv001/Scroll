import type { Slide } from '@scroll/contracts';

export type PdfWorkerRequest =
  | {
      type: 'START';
      jobId: string;
      documentId: string;
      /** Passed as a Blob handle (structured clone, zero full-file ArrayBuffer copy). */
      file: Blob;
      maxPages: number;
      maxTextItemsPerPage: number;
      maxExtractedChars: number;
      maxSlides: number;
      renderTimeoutMs: number;
      totalProcessingTimeoutMs: number;
    }
  | {
      type: 'CANCEL';
      jobId: string;
    };

export type PdfWorkerMessage =
  | {
      type: 'PROGRESS';
      jobId: string;
      page: number;
      total: number;
      phase: 'converting';
    }
  | {
      type: 'COMPLETE';
      jobId: string;
      pageCount: number;
      truncated: boolean;
      truncationReason?: string;
      slides: Slide[];
    }
  | {
      type: 'ERROR';
      jobId: string;
      message: string;
    }
  | {
      type: 'CANCELED';
      jobId: string;
      reason: string;
    };
