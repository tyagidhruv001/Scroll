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

  it('F04: transforms text coordinates accurately across 0/90/180/270 rotations, landscape, and CropBox offsets', () => {
    const cases: Array<{
      name: string;
      pageWidth: number;
      pageHeight: number;
      viewportTransform: number[];
      itemTransform: number[];
      itemWidth: number;
      expectedX: number;
      expectedY: number;
    }> = [
      {
        name: '0deg',
        pageWidth: 600,
        pageHeight: 800,
        viewportTransform: [1, 0, 0, -1, 0, 800],
        itemTransform: [12, 0, 0, 12, 40, 720],
        itemWidth: 100,
        expectedX: 40,
        expectedY: 68,
      },
      {
        name: '90deg landscape',
        pageWidth: 800,
        pageHeight: 600,
        viewportTransform: [0, 1, 1, 0, 0, 0],
        itemTransform: [0, 12, -12, 0, 80, 100],
        itemWidth: 100,
        expectedX: 100,
        expectedY: 68,
      },
      {
        name: '180deg',
        pageWidth: 600,
        pageHeight: 800,
        viewportTransform: [-1, 0, 0, 1, 600, 0],
        itemTransform: [-12, 0, 0, -12, 560, 80],
        itemWidth: 100,
        expectedX: 40,
        expectedY: 68,
      },
      {
        name: '270deg',
        pageWidth: 800,
        pageHeight: 600,
        viewportTransform: [0, -1, -1, 0, 800, 600],
        itemTransform: [0, -12, 12, 0, 520, 700],
        itemWidth: 100,
        expectedX: 100,
        expectedY: 68,
      },
      {
        name: 'CropBox offset [50,50,550,750]',
        pageWidth: 500,
        pageHeight: 700,
        viewportTransform: [1, 0, 0, -1, -50, 750],
        itemTransform: [12, 0, 0, 12, 90, 670],
        itemWidth: 100,
        expectedX: 40,
        expectedY: 68,
      },
    ];

    for (const tc of cases) {
      const page = convertPdfJsTextContentToPage({
        pageIndex: 0,
        pageWidth: tc.pageWidth,
        pageHeight: tc.pageHeight,
        viewportTransform: tc.viewportTransform,
        textContent: {
          items: [
            {
              str: tc.name,
              transform: tc.itemTransform,
              width: tc.itemWidth,
              height: 12,
              fontName: 'f1',
            },
          ],
        },
      });
      expect(page.blocks, tc.name).toHaveLength(1);
      expect(Math.round(page.blocks[0]!.x), `${tc.name} x`).toBe(tc.expectedX);
      expect(Math.round(page.blocks[0]!.y), `${tc.name} y`).toBe(tc.expectedY);
    }
  });

  it('F05: keeps table cells, sidebars, captions, and footnotes separated from body prose', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          // Full-width prose line followed by multi-cell table row directly underneath
          pdfItem('Summary table below shows recall scores.', 40, 650, 320, 12),
          pdfItem('Metric', 40, 634, 60, 12),
          pdfItem('Score', 280, 634, 60, 12),
          // Sidebar / right caption
          pdfItem('Fig. 1 Caption', 420, 580, 120, 10),
          // Body paragraph in main column
          pdfItem('Main narrative paragraph stays intact.', 40, 580, 260, 12),
          // Footnote in footer band (below 88% height = y >= 704 top-left -> pdfY <= 96)
          pdfItem('1. Source citation note.', 40, 60, 200, 9),
        ],
      },
    });

    const texts = page.blocks.map((b) => b.text);
    expect(texts).toContain('Summary table below shows recall scores.');
    expect(texts).toContain('Metric');
    expect(texts).toContain('Score');
    expect(texts).toContain('Fig. 1 Caption');
    expect(texts).toContain('Main narrative paragraph stays intact.');
    expect(texts).toContain('1. Source citation note.');
  });

  it('merges inline bold, italic, and raised superscript markers into one continuous sentence', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        styles: {
          f_reg: { fontFamily: 'Inter-Regular' },
          f_bold: { fontFamily: 'Inter-Bold' },
          f_it: { fontFamily: 'Inter-Italic' },
        },
        items: [
          pdfItem('The ', 40, 700, 22, 12, 'f_reg'),
          pdfItem('attention', 64, 700, 52, 12, 'f_bold'),
          pdfItem('[1]', 117, 704, 12, 8, 'f_reg'),
          pdfItem(' mechanism ', 130, 700, 68, 12, 'f_reg'),
          pdfItem('scales', 200, 700, 34, 12, 'f_it'),
          pdfItem(' cleanly.', 236, 700, 50, 12, 'f_reg'),
        ],
      },
    });
    expect(page.blocks).toHaveLength(1);
    expect(page.blocks[0]?.text).toBe('The attention[1] mechanism scales cleanly.');
    expect(page.blocks[0]?.isBold).toBe(false);
  });

  it('merges double-spaced prose via page-relative leading and preserves blank-line paragraph breaks', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          pdfItem('First line of a double-spaced academic paragraph', 40, 700, 340, 12),
          pdfItem('second line continues directly beneath it', 40, 676, 320, 12),
          pdfItem('third line finishes the same thought', 40, 652, 310, 12),
          pdfItem('fourth line wraps smoothly inside paragraph.', 40, 628, 330, 12),
          // Blank-line paragraph jump (48pt baseline delta = 36pt gap >> 12pt typical leading)
          pdfItem('Second paragraph starts cleanly after blank line.', 40, 580, 340, 12),
        ],
      },
    });
    expect(page.blocks).toHaveLength(2);
    expect(page.blocks[0]?.text).toContain('First line');
    expect(page.blocks[0]?.text).toContain('fourth line');
    expect(page.blocks[1]?.text).toContain('Second paragraph starts cleanly');
  });

  it('sorts multi-run RTL Arabic lines right-to-left on the same baseline', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          pdfItem('اليوم', 240, 700, 44, 12),
          pdfItem('بالعالم', 292, 700, 54, 12),
          pdfItem('مرحبا', 354, 700, 48, 12),
        ],
      },
    });
    expect(page.blocks).toHaveLength(1);
    expect(page.blocks[0]?.text).toBe('مرحبا بالعالم اليوم');
  });

  it('detects poetry stanzas, merges centered titles, and keeps standalone years near margin', () => {
    const page = convertPdfJsTextContentToPage({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      textContent: {
        items: [
          // Widest prose line establishes column measure
          pdfItem('A standard full-width narrative line that sets the expected right wrap boundary cleanly.', 40, 720, 480, 12),
          // Poetry stanza (short lines, deliberate caps after comma/question)
          pdfItem('What to cling on,', 40, 650, 110, 12),
          pdfItem('To ignite a flame?', 40, 634, 115, 12),
          pdfItem('Doable or undoable,', 40, 618, 128, 12),
          pdfItem('My hopes flow to you.', 40, 602, 132, 12),
          // Centered 2-line epigraph
          pdfItem('First centered line', 230, 500, 140, 12),
          pdfItem('Longer centered second line', 200, 484, 200, 12),
          // Standalone year in footer band must NOT be dropped as a page marker
          pdfItem('2024', 280, 24, 34, 12),
        ],
      },
    });
    const poem = page.blocks.find((b) => b.text.includes('What to cling on,'));
    expect(poem?.preserveLineBreaks).toBe(true);
    expect(poem?.text).toContain('What to cling on,\nTo ignite a flame?');

    const centered = page.blocks.find((b) => b.text.includes('First centered line'));
    expect(centered?.text).toContain('Longer centered second line');

    expect(page.blocks.some((b) => b.text === '2024')).toBe(true);
  });
});
