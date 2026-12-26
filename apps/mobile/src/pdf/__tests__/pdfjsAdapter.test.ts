import { describe, expect, it } from 'vitest';
import { SlideSchema } from '@scroll/contracts';
import { reflowPagesToSlides } from '@scroll/reel-core';
import { convertPdfJsTextContentToPage } from '../pdfjsAdapter';

function pdfItem(
  str: string,
  x: number,
  pdfY: number,
  width: number,
  fontSize = 12,
  fontName = 'g_d0_f1',
) {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, pdfY],
    width,
    height: fontSize,
    fontName,
    hasEOL: false,
  };
}

describe('pdfjsAdapter', () => {
  it('converts bottom-left PDF items into top-left blocks, coalesces 2-column paragraphs, and strips page numbers', () => {
    const pageHeight = 800;
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight,
      textContent: {
        styles: {
          g_d0_f1: { fontFamily: 'sans-serif' },
          g_d0_f2: { fontFamily: 'Inter-Bold' },
        },
        items: [
          pdfItem('Chapter', 40, 720, 76, 20, 'g_d0_f2'),
          pdfItem('1', 124, 720, 12, 20, 'g_d0_f2'),
          // Interleaved 2-column wrapped lines (including hyphenated word break in left column)
          pdfItem('The archi-', 40, 640, 60, 12),
          pdfItem('Right column', 320, 640, 90, 12),
          pdfItem('tecture stays fast.', 40, 624, 110, 12),
          pdfItem('continues smoothly.', 320, 624, 110, 12),
          // Footer page marker in bottom 12% band
          pdfItem('Page 1 of 12', 260, 24, 80, 10),
          // Marked content non-text object should be ignored safely
          { type: 'beginMarkedContentProps', tag: 'P' },
        ],
      },
    });

    expect(page.blocks).toHaveLength(3);
    expect(page.blocks[0]?.text).toBe('Chapter 1');
    expect(page.blocks[0]?.isBold).toBe(true);
    expect(page.blocks[0]!.y).toBeLessThan(page.blocks[1]!.y);
    expect(page.blocks.some((b) => b.text.includes('Page 1 of 12'))).toBe(false);

    const slides = reflowPagesToSlides([page], { documentId: 'doc_pdfjs' });
    expect(slides.length).toBeGreaterThanOrEqual(1);
    const joined = slides.map((s) => `${s.heading ?? ''} ${s.body}`).join(' ');
    expect(joined).toContain('architecture stays fast.');
    expect(joined.indexOf('architecture stays fast.')).toBeLessThan(
      joined.indexOf('Right column continues smoothly.'),
    );
    for (const slide of slides) {
      expect(SlideSchema.safeParse(slide).success).toBe(true);
    }
  });

  it('keeps paragraph gaps and bullet list items as separate blocks', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          pdfItem('AI is transforming education.', 40, 700, 180, 12),
          // 24pt baseline jump (12pt vertical gap) -> distinct paragraph
          pdfItem('It is also changing healthcare.', 40, 676, 190, 12),
          // Bullet right below prose must NOT merge into preceding paragraph
          pdfItem('• Diagnostic imaging', 40, 658, 150, 12),
          pdfItem('• Clinical triage', 40, 642, 130, 12),
        ],
      },
    });

    expect(page.blocks.map((b) => b.text)).toEqual([
      'AI is transforming education.',
      'It is also changing healthcare.',
      '• Diagnostic imaging',
      '• Clinical triage',
    ]);
  });

  it('caps text items per page against glyph-flood PDFs', () => {
    const manyItems = Array.from({ length: 50 }, (_, i) =>
      pdfItem(`word${i}`, (i % 5) * 80, 700 - Math.floor(i / 5) * 16, 40, 12),
    );
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: { items: manyItems },
      maxTextItems: 5,
    });
    const combined = page.blocks.map((b) => b.text).join(' ');
    expect(combined).toContain('word0');
    expect(combined).toContain('word4');
    expect(combined).not.toContain('word5');
  });

  it('bridges dot-leader TOC labels with right-aligned page numbers on the same baseline', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 2,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          pdfItem('Chapter 1 . . . . . . . . . .', 50, 680, 180, 12),
          pdfItem('14', 520, 680, 18, 12),
          pdfItem('Introduction', 50, 660, 80, 12),
          pdfItem('iv', 520, 660, 16, 12),
        ],
      },
    });
    const combined = page.blocks.map((b) => b.text).join('\n');
    expect(combined).toContain('Chapter 1 · 14');
    expect(combined).toContain('Introduction · iv');
  });
});
