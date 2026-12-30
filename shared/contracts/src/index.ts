import { z } from 'zod';

/**
 * Untrusted PDF safety ceilings (enforced during import & T3 native/worker parsing).
 */
export const PDF_SECURITY_LIMITS = {
  magicBytes: '%PDF-',
  maxBitmapWidthPx: 2048,
  maxBitmapHeightPx: 2048,
  maxBitmapPixels: 4_194_304,
  renderTimeoutMs: 10_000,
  totalProcessingTimeoutMs: 60_000,
  maxPdfBytes: 200 * 1024 * 1024,
  maxWebPdfBytes: 50 * 1024 * 1024,
  maxPages: 200,
  maxTextItemsPerPage: 12_000,
  maxTotalTextItems: 120_000,
  maxCharsPerPage: 250_000,
  maxExtractedChars: 2_000_000,
  maxSlides: 1_200,
  maxImages: 200,
  maxSlideBytes: 64 * 1024,
  maxAggregateSlidesBytes: 12 * 1024 * 1024,
  maxConcurrentWorkers: 1,
  maxWorkerQueueSize: 4,
} as const;

export function estimateUtf8Bytes(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

const LOCAL_URI_PREFIXES = ['file://', 'content://', 'asset://'] as const;

/**
 * Explicit local-first URI policy: allows only local app-sandboxed schemes.
 * Rejects `data:`, `javascript:`, `http://`, `https://`, `blob:`, `//`, and unknown schemes.
 */
export function isAllowedLocalUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed || trimmed.startsWith('//')) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  return LOCAL_URI_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export const LocalUriSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    isAllowedLocalUri,
    'Only local file URIs (file://, content://, asset://) are allowed',
  );

export const Sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, 'Expected lowercase 64-character SHA-256 hex digest');

export const DocumentIdSchema = z.string().min(1).max(128);
export const SlideIdSchema = z.string().min(1).max(160);

export const SLIDE_EXTRACTION_VERSION = 2;
export const SLIDE_LAYOUT_VERSION = 2;

export const SlideKindSchema = z.enum(['text', 'image', 'mixed']);
export const SlideVariantSchema = z.enum([
  'standard',
  'chapter',
  'quote',
  'keypoint',
]);

export const SlideAnchorSchema = z
  .object({
    documentId: DocumentIdSchema,
    sourcePageIndex: z.number().int().nonnegative(),
    blockOffset: z.number().int().nonnegative().default(0),
  })
  .strict();

export const BlockBoundsSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().nonnegative(),
    height: z.number().finite().nonnegative(),
  })
  .strict();

const BlockSourceMetaShape = {
  id: z.string().min(1).max(200).optional(),
  sourcePage: z.number().int().nonnegative().optional(),
  sourceBlockIndex: z.number().int().nonnegative().optional(),
  bounds: BlockBoundsSchema.optional(),
  blockIndex: z.number().int().nonnegative().default(0),
};

export const TableRowSchema = z
  .object({
    cells: z.array(z.string().max(1000)).max(64),
  })
  .strict();

/**
 * Typed structured block model persisted alongside `Slide.body` so PDF structure
 * (headings, paragraphs, ordered/unordered lists, quotes, tables with confidence
 * metadata, TOC entries, local images, equations) survives validation and storage.
 */
export const ContentBlockSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('heading'),
      text: z.string().max(600),
      level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      isChapter: z.boolean().default(false),
      fontSize: z.number().nonnegative().max(240).default(16),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('paragraph'),
      text: z.string().max(4000),
      preserveLineBreaks: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('list'),
      ordered: z.boolean(),
      items: z.array(z.string().max(1000)).max(200),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('quote'),
      text: z.string().max(4000),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('table'),
      rows: z.array(z.string().max(1000)).max(200),
      tableRows: z.array(TableRowSchema).max(200).optional(),
      tableConfidence: z.enum(['high', 'low']).optional(),
      uncertain: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('toc'),
      entries: z.array(z.string().max(500)).max(200),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('image'),
      uri: LocalUriSchema,
      caption: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      ...BlockSourceMetaShape,
      type: z.literal('equation'),
      text: z.string().max(1000),
    })
    .strict(),
]);

export const RequiredBlockSourceMetaSchema = z.object({
  id: z.string().min(1).max(200),
  sourcePage: z.number().int().nonnegative(),
  sourceBlockIndex: z.number().int().nonnegative(),
  bounds: BlockBoundsSchema.optional(),
});

/**
 * Validates that every block on a newly extracted slide carries mandatory source
 * traceability fields (id, sourcePage, sourceBlockIndex). Legacy stored slides may
 * omit these fields on SlideSchema for backward compatibility.
 */
export function findBlocksMissingSourceMeta(slide: {
  blocks?: ReadonlyArray<{ id?: string; sourcePage?: number; sourceBlockIndex?: number }>;
}): number[] {
  if (!slide.blocks || slide.blocks.length === 0) {
    return [];
  }
  const missing: number[] = [];
  for (let i = 0; i < slide.blocks.length; i += 1) {
    const b = slide.blocks[i]!;
    if (
      typeof b.id !== 'string' ||
      b.id.length === 0 ||
      typeof b.sourcePage !== 'number' ||
      b.sourcePage < 0 ||
      typeof b.sourceBlockIndex !== 'number' ||
      b.sourceBlockIndex < 0
    ) {
      missing.push(i);
    }
  }
  return missing;
}

export const SlideSchema = z.object({
  id: SlideIdSchema,
  kind: SlideKindSchema,
  variant: SlideVariantSchema.optional(),
  label: z.string().max(48).optional(),
  chapterLabel: z.string().max(80).optional(),
  heading: z.string().max(240).optional(),
  /** @deprecated Legacy optional field retained only for existing stored rows. */
  summary: z.string().max(1000).optional(),
  /** Full lossless restructured PDF content (also kept as legacy fallback). */
  body: z.string().max(4000).optional(),
  /** Preserved typed content blocks so rendering/pagination avoid string re-parsing. */
  blocks: z.array(ContentBlockSchema).max(200).optional(),
  /** Parser schema versions so stale extracted docs can be identified cleanly. */
  extractionVersion: z.number().int().positive().optional(),
  layoutVersion: z.number().int().positive().optional(),
  /** @deprecated Legacy optional field retained only for existing stored rows. */
  takeaway: z.string().max(400).optional(),
  /** Local file URI only (rejects data:, remote URLs, and unknown schemes). */
  imageUri: LocalUriSchema.optional(),
  anchor: SlideAnchorSchema,
}).strict();

export const DocumentStatusSchema = z.enum([
  'imported',
  'parsing',
  'ready',
  'error',
]);

export const DocumentMetaSchema = z.object({
  id: DocumentIdSchema,
  title: z.string().min(1).max(240),
  fileName: z.string().min(1).max(255),
  sha256: Sha256HexSchema,
  byteSize: z.number().int().nonnegative().max(PDF_SECURITY_LIMITS.maxPdfBytes),
  pageCount: z.number().int().nonnegative(),
  slideCount: z.number().int().nonnegative(),
  status: DocumentStatusSchema,
  lastSlideIndex: z.number().int().nonnegative(),
  lastSourcePageIndex: z.number().int().nonnegative(),
  /** Local app-sandboxed URI on native (never uploaded to backend/outbox). */
  sourceUri: LocalUriSchema.optional(),
  errorMessage: z.string().max(500).optional(),
  /** Active published slide generation pointer (collision-resistant ID). */
  activeGenerationId: z.string().min(1).max(128).optional(),
  /** Monotonic content revision for accurate pagination cache invalidation. */
  contentRevision: z.number().int().nonnegative().optional(),
  extractionVersion: z.number().int().positive().optional(),
  layoutVersion: z.number().int().positive().optional(),
  truncated: z.boolean().optional(),
  truncationReason: z.string().max(300).optional(),
  /** Distinguishes converted slide availability from local original PDF blob availability. */
  originalPdfAvailable: z.boolean().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().default(null),
});

export const BookmarkSchema = z.object({
  id: z.string().min(1).max(180),
  documentId: DocumentIdSchema,
  slideId: SlideIdSchema,
  slideIndex: z.number().int().nonnegative(),
  sourcePageIndex: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().default(null),
});

export const HighlightSchema = z.object({
  id: z.string().min(1).max(180),
  documentId: DocumentIdSchema,
  slideId: SlideIdSchema,
  slideIndex: z.number().int().nonnegative(),
  sourcePageIndex: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().default(null),
});

export const SlideNoteSchema = z.object({
  id: z.string().min(1).max(180),
  documentId: DocumentIdSchema,
  slideId: SlideIdSchema,
  slideIndex: z.number().int().nonnegative(),
  sourcePageIndex: z.number().int().nonnegative(),
  body: z.string().trim().min(1).max(1000),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().default(null),
});

export const ReadingStatsSchema = z.object({
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slidesReadToday: z.number().int().nonnegative(),
  totalSlidesRead: z.number().int().nonnegative(),
  streakDays: z.number().int().nonnegative(),
  lastActiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

export const ReaderThemeModeSchema = z.enum(['dark', 'light', 'system']);
export const CardDensitySchema = z.enum(['compact', 'balanced', 'airy']);

export const FONT_SCALE_PRESETS = [0.9, 1, 1.15, 1.3] as const;
export const DAILY_GOAL_PRESETS = [10, 25, 50, 100] as const;
export const AUTO_ADVANCE_PRESETS = [0, 5, 8, 12] as const;

export const FontScaleSchema = z.number().min(0.85).max(1.4);

export const ReaderPrefsSchema = z.object({
  themeMode: ReaderThemeModeSchema.default('light'),
  fontScale: FontScaleSchema.default(1),
  density: CardDensitySchema.default('balanced'),
  showRightRail: z.boolean().default(true),
  doubleTapBookmark: z.boolean().default(true),
  autoAdvanceSeconds: z.number().int().min(0).max(60).default(0),
  dailyGoal: z.number().int().min(5).max(500).default(25),
  starterSeeded: z.boolean().default(false),
});

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  themeMode: 'light',
  fontScale: 1,
  density: 'balanced',
  showRightRail: true,
  doubleTapBookmark: true,
  autoAdvanceSeconds: 0,
  dailyGoal: 25,
  starterSeeded: false,
};

/**
 * Strict metadata-only outbox sync payloads (Stage 2).
 * Every schema uses `.strict()` so nested binary blobs, `sourceUri`, or unknown
 * fields are rejected at the contract boundary.
 */
const OutboxBaseSchema = z.object({
  opId: z.string().uuid(),
  entityId: z.string().min(1).max(160),
  opType: z.enum(['upsert', 'delete']),
  clientUpdatedAt: z.string().datetime(),
  tombstone: z.boolean().default(false),
});

export const OutboxDocumentMetaPayloadSchema = z
  .object({
    id: DocumentIdSchema,
    title: z.string().min(1).max(240),
    fileName: z.string().min(1).max(255),
    sha256: Sha256HexSchema,
    byteSize: z.number().int().nonnegative().max(PDF_SECURITY_LIMITS.maxPdfBytes),
    pageCount: z.number().int().nonnegative(),
    slideCount: z.number().int().nonnegative(),
    status: DocumentStatusSchema,
    lastSlideIndex: z.number().int().nonnegative(),
    lastSourcePageIndex: z.number().int().nonnegative(),
    errorMessage: z.string().max(500).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().default(null),
  })
  .strict();

export const OutboxReadingProgressPayloadSchema = z
  .object({
    documentId: DocumentIdSchema,
    lastSlideIndex: z.number().int().nonnegative(),
    lastSourcePageIndex: z.number().int().nonnegative(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const OutboxBookmarkPayloadSchema = z
  .object({
    id: z.string().min(1).max(180),
    documentId: DocumentIdSchema,
    slideId: SlideIdSchema,
    slideIndex: z.number().int().nonnegative(),
    sourcePageIndex: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().default(null),
  })
  .strict();

export const OutboxNotePayloadSchema = z
  .object({
    id: z.string().min(1).max(180),
    documentId: DocumentIdSchema,
    slideId: SlideIdSchema,
    slideIndex: z.number().int().nonnegative(),
    sourcePageIndex: z.number().int().nonnegative(),
    body: z.string().trim().min(1).max(1000),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable().default(null),
  })
  .strict();

export const OutboxOpSchema = z.discriminatedUnion('entityType', [
  OutboxBaseSchema.extend({
    entityType: z.literal('document_meta'),
    payload: OutboxDocumentMetaPayloadSchema,
  }).strict(),
  OutboxBaseSchema.extend({
    entityType: z.literal('reading_progress'),
    payload: OutboxReadingProgressPayloadSchema,
  }).strict(),
  OutboxBaseSchema.extend({
    entityType: z.literal('bookmark'),
    payload: OutboxBookmarkPayloadSchema,
  }).strict(),
  OutboxBaseSchema.extend({
    entityType: z.literal('note'),
    payload: OutboxNotePayloadSchema,
  }).strict(),
]);

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal('scroll-api'),
  stage: z.literal('t0-scaffold'),
});

export type SlideKind = z.infer<typeof SlideKindSchema>;
export type SlideVariant = z.infer<typeof SlideVariantSchema>;
export type SlideAnchor = z.infer<typeof SlideAnchorSchema>;
export type TableRow = z.infer<typeof TableRowSchema>;
export type ContentBlock = z.infer<typeof ContentBlockSchema>;
export type Slide = z.infer<typeof SlideSchema>;
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;
export type DocumentMeta = z.infer<typeof DocumentMetaSchema>;
export type Bookmark = z.infer<typeof BookmarkSchema>;
export type Highlight = z.infer<typeof HighlightSchema>;
export type SlideNote = z.infer<typeof SlideNoteSchema>;
export type ReadingStats = z.infer<typeof ReadingStatsSchema>;
export type ReaderThemeMode = z.infer<typeof ReaderThemeModeSchema>;
export type CardDensity = z.infer<typeof CardDensitySchema>;
export type ReaderPrefs = z.infer<typeof ReaderPrefsSchema>;
export type OutboxOp = z.infer<typeof OutboxOpSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export function estimateSlideByteSize(slide: Slide): number {
  return estimateUtf8Bytes(JSON.stringify(slide));
}

export function estimateSlidesByteSize(slides: readonly Slide[]): number {
  let total = 2; // []
  for (let i = 0; i < slides.length; i += 1) {
    if (i > 0) total += 1;
    total += estimateSlideByteSize(slides[i]!);
  }
  return total;
}
