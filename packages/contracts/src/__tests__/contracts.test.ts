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
  SLIDE_EXTRACTION_VERSION,
  SLIDE_LAYOUT_VERSION,
  SlideNoteSchema,
  SlideSchema,
} from '../index';

describe('@scroll/contracts', () => {
  it('accepts a valid slide referencing a local file URI, editorial variant, and typed blocks', () => {
    const blocks = [
      { type: 'heading' as const, text: 'Section A', level: 2 as const, isChapter: false, fontSize: 18, blockIndex: 0 },
      { type: 'paragraph' as const, text: 'Paragraph text.', blockIndex: 1, sourcePage: 0, sourceBlockIndex: 1 },
      { type: 'list' as const, ordered: true, items: ['One', 'Two'], blockIndex: 2 },
      { type: 'quote' as const, text: 'Quoted insight.', blockIndex: 3 },
      {
        type: 'table' as const,
        rows: ['Metric | Value', 'Latency | 12ms'],
        tableRows: [{ cells: ['Metric', 'Value'] }, { cells: ['Latency', '12ms'] }],
        tableConfidence: 'low' as const,
        uncertain: true,
        blockIndex: 4,
      },
      { type: 'toc' as const, entries: ['Intro · 1', 'Methods · 5'], blockIndex: 5 },
      { type: 'image' as const, uri: 'file:///cache/figures/fig-1.jpg', caption: 'Fig. 1', blockIndex: 6 },
      { type: 'equation' as const, text: 'E = mc^2', blockIndex: 7 },
    ];
    const parsed = SlideSchema.safeParse({
      id: 'doc-1:0',
      kind: 'mixed',
      variant: 'chapter',
      label: '01',
      heading: 'Chapter 1',
      body: 'Reflowed slide content.',
      blocks,
      extractionVersion: SLIDE_EXTRACTION_VERSION,
      layoutVersion: SLIDE_LAYOUT_VERSION,
      imageUri: 'file:///cache/figures/slide-0.jpg',
      anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 0 },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.blocks).toHaveLength(8);
      expect(parsed.data.blocks?.[4]).toMatchObject({
        type: 'table',
        tableConfidence: 'low',
        uncertain: true,
      });
      expect(parsed.data.extractionVersion).toBe(SLIDE_EXTRACTION_VERSION);
      expect(parsed.data.layoutVersion).toBe(SLIDE_LAYOUT_VERSION);
    }
  });

  it('rejects unsafe image URIs and unexpected binary fields inside ContentBlock', () => {
    expect(
      SlideSchema.safeParse({
        id: 'doc-1:b1',
        kind: 'mixed',
        blocks: [{ type: 'image', uri: 'data:image/png;base64,AAAA', blockIndex: 0 }],
        anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 0 },
      }).success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({
        id: 'doc-1:b2',
        kind: 'mixed',
        blocks: [{ type: 'image', uri: 'https://evil.example/x.png', blockIndex: 0 }],
        anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 0 },
      }).success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({
        id: 'doc-1:b3',
        kind: 'text',
        blocks: [{ type: 'paragraph', text: 'Hi', blockIndex: 0, pdfBytes: 'AAAA' }],
        anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 0 },
      }).success,
    ).toBe(false);
  });

  it('rejects base64 data URIs, remote URLs, and unknown schemes on slides', () => {
    for (const badUri of [
      'data:image/jpeg;base64,/9j/4AAQ',
      'https://evil.example/tracker.png',
      'http://evil.example/img.jpg',
      'javascript:alert(1)',
      '//evil.example/img.png',
      'blob:https://app.scroll/123',
    ]) {
      const parsed = SlideSchema.safeParse({
        id: 'doc-1:1',
        kind: 'image',
        imageUri: badUri,
        anchor: { documentId: 'doc-1', sourcePageIndex: 0, blockOffset: 1 },
      });
      expect(parsed.success).toBe(false);
    }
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

  it('enforces strict per-entity metadata-only outbox payloads', () => {
    const baseOp = {
      opId: '550e8400-e29b-41d4-a716-446655440000',
      entityId: 'doc-1',
      opType: 'upsert' as const,
      clientUpdatedAt: '2026-12-23T10:00:00.000Z',
    };

    // Valid reading_progress metadata op passes
    expect(
      OutboxOpSchema.safeParse({
        ...baseOp,
        entityType: 'reading_progress',
        payload: {
          documentId: 'doc-1',
          lastSlideIndex: 4,
          lastSourcePageIndex: 2,
          updatedAt: '2026-12-23T10:00:00.000Z',
        },
      }).success,
    ).toBe(true);

    // Rejects top-level binary fields
    expect(
      OutboxOpSchema.safeParse({
        ...baseOp,
        entityType: 'document_meta',
        payload: { base64: 'AAAA' },
      }).success,
    ).toBe(false);

    // Rejects nested binary payloads or unknown fields
    expect(
      OutboxOpSchema.safeParse({
        ...baseOp,
        entityType: 'reading_progress',
        payload: {
          documentId: 'doc-1',
          lastSlideIndex: 4,
          lastSourcePageIndex: 2,
          updatedAt: '2026-12-23T10:00:00.000Z',
          nested: { pdfBytes: 'AAAA' },
        },
      }).success,
    ).toBe(false);

    // Rejects local sourceUri inside document_meta outbox payload
    expect(
      OutboxOpSchema.safeParse({
        ...baseOp,
        entityType: 'document_meta',
        payload: {
          id: 'doc-1',
          title: 'Notes',
          fileName: 'notes.pdf',
          sha256: 'a'.repeat(64),
          byteSize: 1024,
          pageCount: 2,
          slideCount: 4,
          status: 'ready',
          lastSlideIndex: 0,
          lastSourcePageIndex: 0,
          sourceUri: 'file:///docs/secret.pdf',
          createdAt: '2026-12-23T10:00:00.000Z',
          updatedAt: '2026-12-23T10:00:00.000Z',
        },
      }).success,
    ).toBe(false);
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
