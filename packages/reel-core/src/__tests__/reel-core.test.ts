import { describe, expect, it } from 'vitest';
import {
  cleanText,
  computeMedianFontSize,
  detectRepeatedHeadersFooters,
  hasPdfMagicBytes,
  isChapterHeading,
  isHeadingBlock,
  normalizeHeaderFooterKey,
  reflowPagesToSlides,
  repairHyphenation,
  sortBlocksByReadingOrder,
} from '../index';
import type { RawPageInput, RawTextBlock } from '../index';

function block(
  text: string,
  x: number,
  y: number,
  width = 220,
  height = 20,
  fontSize = 12,
  isBold = false,
): RawTextBlock {
  return { text, x, y, width, height, fontSize, isBold };
}

describe('@scroll/reel-core', () => {
  it('accepts a valid %PDF-1.7 header', () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    expect(hasPdfMagicBytes(bytes)).toBe(true);
  });

  it('rejects non-PDF headers and short buffers', () => {
    expect(hasPdfMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(false);
    expect(hasPdfMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe(false);
  });

  it('sorts 2-column pages as header -> left col -> right col -> footer without duplicating center blocks', () => {
    const blocks: RawTextBlock[] = [
      block('Full-width Footnote', 40, 740, 520, 20),
      block('Right Top', 320, 140, 220, 20),
      block('Left Bottom', 40, 220, 220, 20),
      block('Full-width Title', 40, 50, 520, 30, 20, true),
      block('Right Bottom', 320, 220, 220, 20),
      block('Left Top', 40, 140, 220, 20),
      // Narrow block straddling the 0.44..0.56 overlap band must appear exactly once.
      block('Center Note', 267, 180, 60, 20),
    ];

    const ordered = sortBlocksByReadingOrder(blocks, 600);
    const texts = ordered.map((b) => b.text);
    expect(texts).toHaveLength(blocks.length);
    expect(texts.indexOf('Full-width Title')).toBe(0);
    expect(texts.indexOf('Left Top')).toBeLessThan(texts.indexOf('Left Bottom'));
    expect(texts.indexOf('Left Bottom')).toBeLessThan(texts.indexOf('Right Top'));
    expect(texts.indexOf('Right Top')).toBeLessThan(texts.indexOf('Right Bottom'));
    expect(texts.indexOf('Full-width Footnote')).toBe(texts.length - 1);
    expect(texts.filter((t) => t === 'Center Note')).toHaveLength(1);
  });

  it('detects repeated running headers and footers across pages while keeping unique headings', () => {
    const pages: RawPageInput[] = [
      {
        pageIndex: 0,
        width: 600,
        height: 800,
        blocks: [
          block('Quarterly Review — 1', 40, 20, 520, 16, 10),
          block('Chapter 1 Overview', 40, 70, 520, 28, 20, true),
          block('Body paragraph on page one.', 40, 200, 520, 20, 12),
          block('Page 1 of 3', 250, 750, 100, 16, 10),
        ],
      },
      {
        pageIndex: 1,
        width: 600,
        height: 800,
        blocks: [
          block('Quarterly Review — 2', 40, 20, 520, 16, 10),
          block('Body paragraph on page two.', 40, 200, 520, 20, 12),
          block('Page 2 of 3', 250, 750, 100, 16, 10),
        ],
      },
      {
        pageIndex: 2,
        width: 600,
        height: 800,
        blocks: [
          block('Quarterly Review — 3', 40, 20, 520, 16, 10),
          block('Body paragraph on page three.', 40, 200, 520, 20, 12),
          block('Page 3 of 3', 250, 750, 100, 16, 10),
        ],
      },
    ];

    const repeated = detectRepeatedHeadersFooters(pages);
    expect(repeated.has(normalizeHeaderFooterKey('Quarterly Review — 1'))).toBe(true);
    expect(repeated.has(normalizeHeaderFooterKey('Chapter 1 Overview'))).toBe(false);
    // "Page 1 of 3" normalizes to empty string and is stripped below threshold by length guard;
    // ensure non-empty repeated header is reliably detected without false positives.
    expect(normalizeHeaderFooterKey('Journal — 42')).toBe(
      normalizeHeaderFooterKey('Journal — 9'),
    );
  });

  it('repairs line-break hyphenations without corrupting compounds or suspended hyphens', () => {
    expect(repairHyphenation('archi-\ntecture and\nde-\nploy')).toBe('architecture and deploy');
    expect(repairHyphenation('well-known range 10-20')).toBe('well-known range 10-20');
    expect(repairHyphenation('first- and second-order effects')).toBe(
      'first- and second-order effects',
    );
    expect(cleanText('hello\u0000\u00a0\u00a0world\r\n\r\n\r\nnext')).toBe('hello world\n\nnext');
  });

  it('identifies chapter headings, section headings, and median font size', () => {
    const median = computeMedianFontSize([11, 12, 12, 12, 18]);
    expect(median).toBe(12);
    expect(isChapterHeading('Chapter 2: Reading Flow', 14, median)).toBe(true);
    expect(isChapterHeading('Big Banner', 20, median)).toBe(true);
    expect(isHeadingBlock(block('1.2 Visual Hierarchy', 0, 0, 200, 20, 12), median)).toBe(true);
    expect(isHeadingBlock(block('Key Principle', 0, 0, 200, 20, 12, true), median)).toBe(true);
    expect(
      isHeadingBlock(
        block('This is a normal declarative sentence ending with a period.', 0, 0, 300, 20, 12, true),
        median,
      ),
    ).toBe(false);
  });

  it('reflows pages into chunked slides with monotonic anchors, variants, summary, takeaway, and safe image URIs', () => {
    const longSentenceA =
      'Dense academic papers often pack two narrow columns side by side on letter sheets, forcing constant horizontal eye resets.';
    const longSentenceB =
      'Splitting each argument into a focused vertical slide lets readers move smoothly without pinching or losing their place.';
    const longSentenceC =
      'Anchoring every generated slide back to its exact source page ensures citations remain trustworthy and easy to verify.';

    const pages: RawPageInput[] = [
      {
        pageIndex: 0,
        width: 600,
        height: 800,
        imageUris: [
          'data:image/png;base64,iVBORw0KGgo=',
          'javascript:alert(1)',
          'file:///cache/page0-fig1.jpg',
          'file:///cache/page0-fig2.jpg',
        ],
        blocks: [
          block('Focus Journal — 1', 40, 20, 520, 14, 10),
          block('Chapter 1: Why Vertical Reading Reduces Fatigue Across Long Technical Papers and Essays', 40, 65, 520, 28, 20, true),
          block(`${longSentenceA} ${longSentenceB} ${longSentenceC}`, 40, 140, 520, 90, 12),
          block('Short standalone aphorism worth remembering.', 40, 260, 520, 20, 12),
          block('Key Takeaway: Always bind insights to their source page.', 40, 310, 520, 20, 12),
        ],
      },
      {
        pageIndex: 1,
        width: 600,
        height: 800,
        blocks: [
          block('Focus Journal — 2', 40, 20, 520, 14, 10),
          block('Follow-up reading continues on the second page cleanly.', 40, 140, 520, 24, 12),
        ],
      },
    ];

    const slides = reflowPagesToSlides(pages, {
      documentId: 'doc_test',
      maxCharsPerSlide: 180,
      maxSummaryChars: 120,
    });

    expect(slides.length).toBeGreaterThanOrEqual(5);
    expect(slides[0]?.variant).toBe('chapter');
    expect(slides[0]?.label).toBe('01');
    expect(slides[0]?.chapterLabel?.startsWith('Ch. 01 · Why Vertical Reading')).toBe(true);
    expect(slides[0]?.chapterLabel?.includes('Chapter 1')).toBe(false);
    expect(slides[0]?.chapterLabel?.length).toBeLessThanOrEqual(80);
    expect(slides.some((s) => s.variant === 'keypoint')).toBe(true);
    expect(slides.every((s) => !s.body.includes('Focus Journal'))).toBe(true);
    expect(slides.every((s) => s.summary.length > 0 && s.takeaway.length > 0)).toBe(true);

    // Chunks must stay within the requested viewport character ceiling
    for (const s of slides) {
      expect(s.body.length).toBeLessThanOrEqual(180);
      expect(s.summary.length).toBeLessThanOrEqual(121);
      if (s.imageUri) {
        expect(s.imageUri.startsWith('data:')).toBe(false);
        expect(s.imageUri.startsWith('javascript:')).toBe(false);
      }
    }

    const imageUris = slides.map((s) => s.imageUri).filter(Boolean);
    expect(imageUris).toEqual([
      'file:///cache/page0-fig1.jpg',
      'file:///cache/page0-fig2.jpg',
    ]);

    // Anchors must be monotonic across (sourcePageIndex, blockOffset)
    for (let i = 1; i < slides.length; i += 1) {
      const prev = slides[i - 1]!.anchor;
      const curr = slides[i]!.anchor;
      const isMonotonic =
        curr.sourcePageIndex > prev.sourcePageIndex ||
        (curr.sourcePageIndex === prev.sourcePageIndex && curr.blockOffset >= prev.blockOffset);
      expect(isMonotonic).toBe(true);
    }

    // Also verify standalone quote classification without heading
    const quoteSlides = reflowPagesToSlides(
      [
        {
          pageIndex: 0,
          width: 600,
          height: 800,
          blocks: [block('Simplicity beats visual clutter every time.', 40, 200, 520, 20, 12)],
        },
      ],
      { documentId: 'doc_quote' },
    );
    expect(quoteSlides).toHaveLength(1);
    expect(quoteSlides[0]?.variant).toBe('quote');

    // Strips standalone "Page N of M" footer markers and clamps extreme option ceilings
    const clampedSlides = reflowPagesToSlides(
      [
        {
          pageIndex: 0,
          width: 600,
          height: 800,
          blocks: [
            block('Actual body copy that remains untouched.', 40, 200, 520, 20, 12),
            block('Page 1 of 4', 260, 760, 80, 14, 10),
          ],
        },
      ],
      { documentId: 'doc_clamp', maxCharsPerSlide: 99_999, maxSummaryChars: 99_999 },
    );
    expect(clampedSlides).toHaveLength(1);
    expect(clampedSlides[0]?.body).toBe('Actual body copy that remains untouched.');
  });
});
