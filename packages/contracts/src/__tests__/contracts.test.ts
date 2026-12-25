import { describe, expect, it } from 'vitest';
import {
  BookmarkSchema,
  DEFAULT_READER_PREFS,
  DocumentMetaSchema,
  HealthResponseSchema,
  HighlightSchema,
  OutboxOpSchema,
  PDF_SECURITY_LIMITS,
  ReaderPrefsSchema,
  ReadingStatsSchema,
  SlideNoteSchema,
  SlideSchema,
} from '../index';

describe('@scroll/contracts', () => {
  it('accepts a valid slide referencing a local file URI and editorial variant', () => {
    const parsed = SlideSchema.safeParse({
      id: 'doc-1:0',
      kind: 'mixed',
      variant: 'chapter',
      label: '01',
      heading: 'Chapter 1',
      body: 'Reflowed slide content.',
      imageUri: 'file:///cache/figures/slide-0.jpg',
      anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 0 },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects base64 data URIs on slides', () => {
    const parsed = SlideSchema.safeParse({
      id: 'doc-1:1',
      kind: 'image',
      imageUri: 'data:image/jpeg;base64,/9j/4AAQ',
      anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 1 },
    });
    expect(parsed.success).toBe(false);
  });

  it('validates DocumentMeta and rejects oversized files or bad sha256', () => {
    const base = {
      id: 'doc-1',
      title: 'Attention Notes',
      fileName: 'attention.pdf',
      sha256: 'a'.repeat(64),
      byteSize: 1024,
      pageCount: 12,
      slideCount: 30,
      status: 'ready' as const,
      lastSlideIndex: 0,
      lastSourcePageIndex: 0,
      createdAt: '2026-12-25T15:00:00.000Z',
      updatedAt: '2026-12-25T15:00:00.000Z',
    };
    expect(DocumentMetaSchema.safeParse(base).success).toBe(true);
    expect(
      DocumentMetaSchema.safeParse({ ...base, sha256: 'NOT-HEX' }).success,
    ).toBe(false);
    expect(
      DocumentMetaSchema.safeParse({
        ...base,
        byteSize: PDF_SECURITY_LIMITS.maxPdfBytes + 1,
      }).success,
    ).toBe(false);
    expect(
      DocumentMetaSchema.safeParse({
        ...base,
        sourceUri: 'data:application/pdf;base64,AAAA',
      }).success,
    ).toBe(false);
  });

  it('validates Bookmark, Highlight, SlideNote, ReadingStats, and ReaderPrefs', () => {
    expect(
      BookmarkSchema.safeParse({
        id: 'bm-1',
        documentId: 'doc-1',
        slideId: 'doc-1:2',
        slideIndex: 2,
        sourcePageIndex: 1,
        createdAt: '2026-12-25T15:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      HighlightSchema.safeParse({
        id: 'hl-1',
        documentId: 'doc-1',
        slideId: 'doc-1:2',
        slideIndex: 2,
        sourcePageIndex: 1,
        createdAt: '2026-12-25T15:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      SlideNoteSchema.safeParse({
        id: 'nt-1',
        documentId: 'doc-1',
        slideId: 'doc-1:2',
        slideIndex: 2,
        sourcePageIndex: 1,
        body: '   ',
        createdAt: '2026-12-25T15:00:00.000Z',
        updatedAt: '2026-12-25T15:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(
      ReadingStatsSchema.safeParse({
        todayDate: '2026-12-25',
        slidesReadToday: 5,
        totalSlidesRead: 42,
        streakDays: 3,
        lastActiveDate: '2026-12-25',
      }).success,
    ).toBe(true);
    // Old partial prefs cleanly fill new defaults
    expect(ReaderPrefsSchema.parse({ themeMode: 'dark', fontScale: 1.15 })).toEqual({
      ...DEFAULT_READER_PREFS,
      themeMode: 'dark',
      fontScale: 1.15,
    });
    expect(
      ReaderPrefsSchema.safeParse({ themeMode: 'dark', fontScale: 3 }).success,
    ).toBe(false);
  });

  it('rejects binary fields inside outbox metadata payloads', () => {
    const parsed = OutboxOpSchema.safeParse({
      opId: '550e8400-e29b-41d4-a716-446655440000',
      entityType: 'document_meta',
      entityId: 'doc-1',
      opType: 'upsert',
      clientUpdatedAt: '2026-12-23T10:00:00.000Z',
      payload: { base64: 'AAAA' },
    });
    expect(parsed.success).toBe(false);
  });

  it('validates the API health response contract', () => {
    expect(
      HealthResponseSchema.parse({
        ok: true,
        service: 'scroll-api',
        stage: 't0-scaffold',
      }),
    ).toEqual({ ok: true, service: 'scroll-api', stage: 't0-scaffold' });
  });
});
