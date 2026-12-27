import { z } from 'zod';
import { PDF_SECURITY_LIMITS, SlideSchema } from '@scroll/contracts';

export const PDF_WORKER_PROTOCOL_VERSION = 1 as const;

export const TruncationKindSchema = z.enum([
  'pages',
  'text-items',
  'total-text-items',
  'page-chars',
  'char-budget',
  'slides',
  'slides-bytes',
  'timeout',
]);

export type TruncationReasonKind = z.infer<typeof TruncationKindSchema>;

const BlobPayloadSchema = z.custom<Blob>(
  (val): val is Blob =>
    typeof Blob !== 'undefined' &&
    val instanceof Blob &&
    Number.isFinite(val.size) &&
    val.size > 0 &&
    val.size <= PDF_SECURITY_LIMITS.maxWebPdfBytes,
  'Expected a non-empty PDF Blob within the browser size limit.',
);

export const PdfWorkerStartRequestSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('START'),
    jobId: z.string().min(1).max(160),
    documentId: z.string().min(1).max(128),
    /** Passed as a Blob handle (structured clone, zero full-file ArrayBuffer copy). */
    file: BlobPayloadSchema,
    maxPages: z.number().int().min(1).max(PDF_SECURITY_LIMITS.maxPages),
    maxTextItemsPerPage: z
      .number()
      .int()
      .min(1)
      .max(PDF_SECURITY_LIMITS.maxTextItemsPerPage),
    maxTotalTextItems: z
      .number()
      .int()
      .min(1)
      .max(PDF_SECURITY_LIMITS.maxTotalTextItems)
      .default(PDF_SECURITY_LIMITS.maxTotalTextItems),
    maxCharsPerPage: z
      .number()
      .int()
      .min(1)
      .max(PDF_SECURITY_LIMITS.maxCharsPerPage)
      .default(PDF_SECURITY_LIMITS.maxCharsPerPage),
    maxExtractedChars: z
      .number()
      .int()
      .min(1000)
      .max(PDF_SECURITY_LIMITS.maxExtractedChars),
    maxSlides: z.number().int().min(1).max(PDF_SECURITY_LIMITS.maxSlides),
    maxAggregateSlidesBytes: z
      .number()
      .int()
      .min(1024)
      .max(PDF_SECURITY_LIMITS.maxAggregateSlidesBytes)
      .default(PDF_SECURITY_LIMITS.maxAggregateSlidesBytes),
    renderTimeoutMs: z
      .number()
      .int()
      .min(100)
      .max(PDF_SECURITY_LIMITS.totalProcessingTimeoutMs),
    totalProcessingTimeoutMs: z
      .number()
      .int()
      .min(100)
      .max(PDF_SECURITY_LIMITS.totalProcessingTimeoutMs * 2),
  })
  .strict();

export const PdfWorkerCancelRequestSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('CANCEL'),
    jobId: z.string().min(1).max(160),
  })
  .strict();

export const PdfWorkerRequestSchema = z.discriminatedUnion('type', [
  PdfWorkerStartRequestSchema,
  PdfWorkerCancelRequestSchema,
]);

export const PdfWorkerProgressResponseSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('PROGRESS'),
    jobId: z.string().min(1).max(160),
    page: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    phase: z.literal('converting'),
  })
  .strict();

export const PdfWorkerCompleteResponseSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('COMPLETE'),
    jobId: z.string().min(1).max(160),
    pageCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    truncationKind: TruncationKindSchema.optional(),
    truncationReason: z.string().max(500).optional(),
    slides: z.array(SlideSchema).min(1).max(PDF_SECURITY_LIMITS.maxSlides),
  })
  .strict();

export const PdfWorkerErrorResponseSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('ERROR'),
    jobId: z.string().min(1).max(160),
    code: z.string().min(1).max(64).default('WORKER_ERROR'),
    message: z.string().min(1).max(1000),
  })
  .strict();

export const PdfWorkerCanceledResponseSchema = z
  .object({
    protocolVersion: z.literal(PDF_WORKER_PROTOCOL_VERSION),
    type: z.literal('CANCELED'),
    jobId: z.string().min(1).max(160),
    reason: z.string().min(1).max(500),
  })
  .strict();

export const PdfWorkerResponseSchema = z.discriminatedUnion('type', [
  PdfWorkerProgressResponseSchema,
  PdfWorkerCompleteResponseSchema,
  PdfWorkerErrorResponseSchema,
  PdfWorkerCanceledResponseSchema,
]);

export type PdfWorkerRequest = z.infer<typeof PdfWorkerRequestSchema>;
export type PdfWorkerMessage = z.infer<typeof PdfWorkerResponseSchema>;

export function parsePdfWorkerRequest(
  raw: unknown,
): { ok: true; data: PdfWorkerRequest } | { ok: false; error: string } {
  const parsed = PdfWorkerRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue ? `Invalid worker request (${issue.path.join('.')}): ${issue.message}` : 'Invalid worker request.',
    };
  }
  return { ok: true, data: parsed.data };
}

export function parsePdfWorkerResponse(
  raw: unknown,
): { ok: true; data: PdfWorkerMessage } | { ok: false; error: string } {
  const parsed = PdfWorkerResponseSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue ? `Invalid worker response (${issue.path.join('.')}): ${issue.message}` : 'Invalid worker response.',
    };
  }
  return { ok: true, data: parsed.data };
}
