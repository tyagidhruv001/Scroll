import { describe, expect, it } from 'vitest';
import {
  DocumentMetaSchema,
  PDF_SECURITY_LIMITS,
  SlideSchema,
} from '@scroll/contracts';
import { reflowPagesToSlides } from '@scroll/reel-core';
import { buildSampleDeck, buildSampleLibrary } from '../../content/sampleDeck';
import {
  createEmptyStats,
  getGoalProgressRatio,
  normalizeStatsForDate,
  recordSlideReadStats,
} from '../../stats/statsLogic';
import {
  deriveBookmarkId,
  deriveDocumentId,
  deriveHighlightId,
  deriveNoteId,
  formatDocumentTitle,
  sanitizeFileName,
} from '../../storage/types';
import {
  buildImportedDocumentRecord,
  validateUntrustedPdfHeader,
} from '../pdfGuards';

const VALID_HEADER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const FAKE_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]);

describe('PDF import guards, storage helpers, sample library, and stats logic', () => {
  it('accepts valid %PDF- header and strips path traversal in filename', () => {
    const result = validateUntrustedPdfHeader({
      fileName: '../../evil\\my_paper?.pdf',
      byteSize: 2048,
      headerBytes: VALID_HEADER,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.safeFileName).toBe('my_paper_.pdf');
      expect(result.title).toBe('my paper');
    }
  });

  it('rejects empty, oversized, and non-PDF files', () => {
    expect(
      validateUntrustedPdfHeader({
        fileName: 'a.pdf',
        byteSize: 0,
        headerBytes: VALID_HEADER,
      }).ok,
    ).toBe(false);
    expect(
      validateUntrustedPdfHeader({
        fileName: 'huge.pdf',
        byteSize: PDF_SECURITY_LIMITS.maxPdfBytes + 1,
        headerBytes: VALID_HEADER,
      }).ok,
    ).toBe(false);
    expect(
      validateUntrustedPdfHeader({
        fileName: 'spoofed.pdf',
        byteSize: 1024,
        headerBytes: FAKE_HEADER,
      }).ok,
    ).toBe(false);
  });

  it('builds contract-valid imported records without base64 URIs', () => {
    const sha = 'b'.repeat(64);
    const { doc, placeholderSlides } = buildImportedDocumentRecord({
      safeFileName: 'notes.pdf',
      title: 'notes',
      sha256: sha,
      byteSize: 4096,
      sourceUri: `file:///docs/pdfs/${sha}.pdf`,
    });
    expect(DocumentMetaSchema.safeParse(doc).success).toBe(true);
    expect(doc.id).toBe(deriveDocumentId(sha));
    expect(deriveBookmarkId(doc.id, placeholderSlides[0]!.id)).toContain(doc.id);
    expect(deriveHighlightId(doc.id, placeholderSlides[0]!.id)).toContain(doc.id);
    expect(deriveNoteId(doc.id, placeholderSlides[0]!.id)).toContain(doc.id);
    expect(SlideSchema.safeParse(placeholderSlides[0]).success).toBe(true);
  });

  it('produces 3 valid editorial starter decks with summary, takeaway, and chapters', () => {
    const decks = buildSampleLibrary('2026-12-25T15:00:00.000Z');
    expect(decks).toHaveLength(3);
    const allSlides = decks.flatMap((d) => d.slides);
    expect(allSlides.some((s) => s.variant === 'chapter')).toBe(true);
    expect(allSlides.every((s) => Boolean(s.summary && s.takeaway && s.chapterLabel))).toBe(true);
    for (const { doc, slides } of decks) {
      expect(DocumentMetaSchema.safeParse(doc).success).toBe(true);
      for (const slide of slides) {
        expect(SlideSchema.safeParse(slide).success).toBe(true);
      }
    }
    expect(buildSampleDeck('2026-12-25T15:00:00.000Z').doc.id).toBe(decks[0]!.doc.id);
  });

  it('tracks consecutive-day streaks and resets stale daily counts', () => {
    const day1 = recordSlideReadStats(createEmptyStats('2026-12-23'), '2026-12-23');
    expect(day1).toEqual({
      todayDate: '2026-12-23',
      slidesReadToday: 1,
      totalSlidesRead: 1,
      streakDays: 1,
      lastActiveDate: '2026-12-23',
    });
    const day1Again = recordSlideReadStats(day1, '2026-12-23');
    expect(day1Again.streakDays).toBe(1);
    expect(day1Again.slidesReadToday).toBe(2);

    const day2 = recordSlideReadStats(day1Again, '2026-12-24');
    expect(day2.streakDays).toBe(2);
    expect(day2.slidesReadToday).toBe(1);
    expect(day2.totalSlidesRead).toBe(3);

    const missed = normalizeStatsForDate(day2, '2026-12-27');
    expect(missed.streakDays).toBe(0);
    expect(missed.slidesReadToday).toBe(0);

    const restarted = recordSlideReadStats(day2, '2026-12-27');
    expect(restarted.streakDays).toBe(1);
    expect(getGoalProgressRatio(5, 10)).toBe(0.5);
    expect(getGoalProgressRatio(50, 10)).toBe(1);
  });

  it('sanitizes blank or weird filenames safely', () => {
    expect(sanitizeFileName('///')).toBe('document.pdf');
    expect(formatDocumentTitle('___.pdf')).toBe('Untitled PDF');
  });

  it('produces SlideSchema-compatible output from @scroll/reel-core reflowPagesToSlides', () => {
    const slides = reflowPagesToSlides(
      [
        {
          pageIndex: 0,
          width: 600,
          height: 800,
          imageUris: ['data:image/png;base64,abc', 'file:///cache/fig1.jpg'],
          blocks: [
            {
              text: 'Chapter 1: Very Long Chapter Heading That Exercises The Contract Max Length Cap Safely',
              x: 40,
              y: 60,
              width: 520,
              height: 28,
              fontSize: 20,
              isBold: true,
            },
            {
              text: 'Clean reflowed copy keeps readers focused on one clear idea per vertical swipe.',
              x: 40,
              y: 120,
              width: 520,
              height: 40,
              fontSize: 12,
            },
          ],
        },
      ],
      { documentId: 'doc_reflow_compat' },
    );
    expect(slides.length).toBeGreaterThan(0);
    for (const slide of slides) {
      const parsed = SlideSchema.safeParse(slide);
      expect(parsed.success).toBe(true);
    }
  });
});
