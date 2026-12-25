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
});
