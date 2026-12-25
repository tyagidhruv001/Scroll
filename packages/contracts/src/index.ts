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
  maxPdfBytes: 200 * 1024 * 1024,
} as const;

export const Sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, 'Expected lowercase 64-character SHA-256 hex digest');

export const DocumentIdSchema = z.string().min(1).max(128);
export const SlideIdSchema = z.string().min(1).max(160);

export const SlideKindSchema = z.enum(['text', 'image', 'mixed']);
export const SlideVariantSchema = z.enum([
  'standard',
  'chapter',
  'quote',
  'keypoint',
]);

export const SlideAnchorSchema = z.object({
  documentId: DocumentIdSchema,
  sourcePageIndex: z.number().int().nonnegative(),
  blockOffset: z.number().int().nonnegative().default(0),
});

export const SlideSchema = z.object({
  id: SlideIdSchema,
  kind: SlideKindSchema,
  variant: SlideVariantSchema.optional(),
  label: z.string().max(48).optional(),
  chapterLabel: z.string().max(80).optional(),
  heading: z.string().max(240).optional(),
  /** Concise summary shown when reading in Key Points mode. */
  summary: z.string().max(1000).optional(),
  body: z.string().max(4000).optional(),
  /** Distilled single-line takeaway rendered inside the quote callout box. */
  takeaway: z.string().max(400).optional(),
  /** Local file URI only (never base64 data URIs across the JS bridge). */
  imageUri: z
    .string()
    .refine(
      (uri) => !uri.startsWith('data:'),
      'Base64 data URIs are disallowed; pass a local file URI',
    )
    .optional(),
  anchor: SlideAnchorSchema,
});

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
  sourceUri: z
    .string()
    .refine(
      (uri) => !uri.startsWith('data:'),
      'Base64 data URIs are disallowed; store a local file URI',
    )
    .optional(),
  errorMessage: z.string().max(500).optional(),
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
 * Metadata-only outbox sync operation (Stage 2).
 * PDF binaries are strictly excluded from sync payloads and PostgreSQL.
 */
export const OutboxOpSchema = z.object({
  opId: z.string().uuid(),
  entityType: z.enum(['document_meta', 'reading_progress', 'bookmark', 'note']),
  entityId: z.string().min(1).max(160),
  opType: z.enum(['upsert', 'delete']),
  clientUpdatedAt: z.string().datetime(),
  tombstone: z.boolean().default(false),
  payload: z.record(z.string(), z.unknown()).refine(
    (value) => !('pdfBytes' in value) && !('blob' in value) && !('base64' in value),
    'Binary payloads are forbidden in metadata outbox operations',
  ),
});

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal('scroll-api'),
  stage: z.literal('t0-scaffold'),
});

export type SlideKind = z.infer<typeof SlideKindSchema>;
export type SlideVariant = z.infer<typeof SlideVariantSchema>;
export type SlideAnchor = z.infer<typeof SlideAnchorSchema>;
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
