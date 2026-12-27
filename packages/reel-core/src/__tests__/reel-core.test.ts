import { describe, expect, it } from 'vitest';
import {
  analyzePageRegions,
  buildContentBlocks,
  cleanText,
  computeMedianFontSize,
  createStreamingReflow,
  detectRepeatedHeadersFooters,
  hasPdfMagicBytes,
  isChapterHeading,
  isHeadingBlock,
  normalizeHeaderFooterKey,
  normalizeUnicodeHyphens,
  reflowPagesToSlides,
  reflowPagesWithAudit,
  repairHyphenation,
  repaginateSlidesForViewport,
  scoreRepeatedHeadersFooters,
  sortBlocksByReadingOrder,
  splitIntoSentences,
  splitOversizedBlock,
  toDisplayTitleCase,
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
    expect(
      normalizeUnicodeHyphens('twenty-\u2010six wrought-\u00adiron flat\u2010\u2010nosed'),
    ).toBe('twenty-six wrought-iron flat-nosed');
    expect(toDisplayTitleCase('THE KITE RUNNER')).toBe('The Kite Runner');
    expect(toDisplayTitleCase('PART II: PDF OVERVIEW')).toBe('Part II: PDF Overview');
    expect(splitIntoSentences('"Hello?" he said. "Wait." They left.')).toEqual([
      '"Hello?"',
      'he said.',
      '"Wait."',
      'They left.',
    ]);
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

  it('reflows pages into chunked lossless slides with monotonic anchors, variants, and safe image URIs', () => {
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
          'https://evil.example/tracker.png',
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
    });

    expect(slides.length).toBeGreaterThanOrEqual(4);
    expect(slides[0]?.variant).toBe('chapter');
    expect(slides[0]?.label).toBe('01');
    expect(slides[0]?.chapterLabel?.startsWith('Ch. 01 · Why Vertical Reading')).toBe(true);
    expect(slides[0]?.chapterLabel?.includes('Chapter 1')).toBe(false);
    expect(slides[0]?.chapterLabel?.length).toBeLessThanOrEqual(80);
    expect(slides.every((s) => !s.body.includes('Focus Journal'))).toBe(true);
    expect(slides.every((s) => s.summary === undefined && s.takeaway === undefined)).toBe(true);

    // Every original sentence must survive without loss.
    const allText = slides.map((s) => `${s.heading ?? ''} ${s.body}`).join(' ');
    expect(allText).toContain(longSentenceA);
    expect(allText).toContain(longSentenceB);
    expect(allText).toContain(longSentenceC);
    expect(allText).toContain('Follow-up reading continues on the second page cleanly.');

    // Chunks must stay within the requested viewport character ceiling
    for (const s of slides) {
      expect(s.body.length).toBeLessThanOrEqual(180);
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
      { documentId: 'doc_clamp', maxCharsPerSlide: 99_999 },
    );
    expect(clampedSlides).toHaveLength(1);
    expect(clampedSlides[0]?.body).toBe('Actual body copy that remains untouched.');
  });

  it('reflows page-by-page with createStreamingReflow, stitches cross-page sentences, and packs sparse pages', () => {
    const stream = createStreamingReflow({ documentId: 'doc_stream' });
    const p1 = stream.pushPage({
      pageIndex: 0,
      width: 600,
      height: 800,
      blocks: [
        block('Focus Journal — 1', 40, 20, 520, 14, 10),
        block('Chapter 1: Streaming Architecture', 40, 70, 520, 28, 20, true),
        block('We took our first steps on the', 40, 150, 520, 24, 12),
      ],
    });
    const p2 = stream.pushPage({
      pageIndex: 1,
      width: 600,
      height: 800,
      blocks: [
        block('Focus Journal — 2', 40, 20, 520, 14, 10),
        block('grass beside the pomegranate tree.', 40, 150, 520, 24, 12),
      ],
    });
    const tail = stream.flush();
    const emitted = [...p1, ...p2, ...tail];

    expect(stream.slideCount).toBe(emitted.length);
    // Both sparse pages pack efficiently into a single slide with stitched sentence!
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.chapterLabel).toBe('Ch. 01 · Streaming Architecture');
    expect(emitted[0]?.body).toContain('We took our first steps on the grass beside the pomegranate tree.');
    expect(emitted[0]?.body).not.toContain('Focus Journal — 2');
    expect(emitted[0]?.anchor.sourcePageIndex).toBe(0);
  });

  it('packs sparse intro pages, title pages, and dot-leader TOC/index entries without losing content', () => {
    const pages: RawPageInput[] = [
      {
        pageIndex: 0,
        width: 600,
        height: 800,
        blocks: [block('THE KITE RUNNER', 120, 220, 360, 36, 24, true)],
      },
      {
        pageIndex: 1,
        width: 600,
        height: 800,
        blocks: [block('For Haris and Farah', 140, 300, 300, 20, 12)],
      },
      {
        pageIndex: 2,
        width: 600,
        height: 800,
        blocks: [
          block('Contents', 40, 80, 200, 24, 18, true),
          block('Chapter 1 . . . . . . . . 1', 40, 140, 500, 18, 12),
          block('Chapter 2 . . . . . . . . 14', 40, 162, 500, 18, 12),
          block('Chapter 3 . . . . . . . . 29', 40, 184, 500, 18, 12),
        ],
      },
      {
        pageIndex: 3,
        width: 600,
        height: 800,
        blocks: [
          block('Index', 40, 80, 200, 24, 18, true),
          block('Attention, 12, 45', 40, 140, 220, 18, 12),
          block('23', 520, 140, 30, 18, 12),
          block('Reading, 7, 19', 40, 162, 220, 18, 12),
          block('41', 520, 162, 30, 18, 12),
        ],
      },
    ];

    // Confirm TOC/index layout guard does NOT treat right-side page numbers as a 2nd column
    const sorted = sortBlocksByReadingOrder(pages[3]!.blocks, 600);
    expect(sorted.map((b) => b.text)).toEqual([
      'Index',
      'Attention, 12, 45',
      '23',
      'Reading, 7, 19',
      '41',
    ]);

    const slides = reflowPagesToSlides(pages, { documentId: 'doc_frontmatter' });
    // Title + Dedication + Contents + Index all pack onto ONE compact slide!
    expect(slides).toHaveLength(1);
    expect(slides[0]?.heading).toBe('THE KITE RUNNER');
    expect(slides[0]?.body).toContain('For Haris and Farah');
    expect(slides[0]?.body).toContain('## Contents');
    expect(slides[0]?.body).toContain('Chapter 1 · 1\nChapter 2 · 14\nChapter 3 · 29');
    expect(slides[0]?.body).toContain('## Index');
    expect(slides[0]?.body).toContain('Attention, 12, 45');
    expect(slides[0]?.body).toContain('Reading, 7, 19');
  });

  it('preserves paragraph boundaries, lists, quotes, tables, and equations via ContentBlock IR', () => {
    const rawBlocks: RawTextBlock[] = [
      block('Artificial Intelligence', 40, 60, 520, 28, 20, true),
      block('AI is transforming education.', 40, 120, 520, 20, 12),
      block('It is also changing healthcare.', 40, 160, 520, 20, 12),
      block('• Faster diagnostics', 40, 200, 520, 18, 12),
      block('• Personalized learning', 40, 224, 520, 18, 12),
      block('> "Good tools amplify clear thinking without adding noise."', 40, 260, 520, 20, 12),
      block('Metric | Value\nRecall | 92%', 40, 300, 520, 32, 12),
      block('E = mc²', 40, 350, 200, 20, 12),
    ];

    const ir = buildContentBlocks(rawBlocks, 12, true);
    expect(ir.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'paragraph',
      'list',
      'quote',
      'table',
      'equation',
    ]);
    const listBlock = ir[3];
    expect(listBlock?.type === 'list' ? listBlock.items : []).toEqual([
      'Faster diagnostics',
      'Personalized learning',
    ]);

    const slides = reflowPagesToSlides(
      [{ pageIndex: 0, width: 600, height: 800, blocks: rawBlocks }],
      { documentId: 'doc_ir', maxCharsPerSlide: 600 },
    );
    expect(slides).toHaveLength(1);
    expect(slides[0]?.heading).toBe('Artificial Intelligence');
    expect(slides[0]?.body).toContain(
      'AI is transforming education.\n\nIt is also changing healthcare.\n\n• Faster diagnostics\n• Personalized learning',
    );
    expect(slides[0]?.body).toContain('Metric | Value\nRecall | 92%');
    expect(slides[0]?.body).toContain('E = mc²');

    // Oversized list splits cleanly between bullet items (never mid-item)
    const splitList = splitOversizedBlock(
      {
        type: 'list',
        ordered: false,
        blockIndex: 0,
        items: ['Alpha item text here', 'Beta item text here', 'Gamma item text here'],
      },
      30,
    );
    expect(splitList.length).toBeGreaterThanOrEqual(2);
    expect(splitList.every((b) => b.type === 'list')).toBe(true);
  });

  it('F06: reconstructs 3-column layouts and full-width headings between 2-column and 3-column regions via DAG', () => {
    const blocks: RawTextBlock[] = [
      block('Front Banner', 30, 30, 540, 26, 20, true),
      // 2-column region A
      block('A-Right-1', 310, 80, 240, 20, 11),
      block('A-Left-1', 30, 80, 240, 20, 11),
      block('A-Left-2', 30, 110, 240, 20, 11),
      block('A-Right-2', 310, 110, 240, 20, 11),
      // Full-width mid-page heading
      block('Mid Section Heading', 30, 160, 540, 24, 16, true),
      // 3-column region B
      block('B-Col3-1', 410, 210, 150, 20, 10),
      block('B-Col1-1', 30, 210, 150, 20, 10),
      block('B-Col2-1', 220, 210, 150, 20, 10),
      block('B-Col1-2', 30, 240, 150, 20, 10),
      block('B-Col2-2', 220, 240, 150, 20, 10),
      block('B-Col3-2', 410, 240, 150, 20, 10),
    ];

    const regions = analyzePageRegions(blocks, 600);
    expect(regions.some((r) => r.columnCount === 3)).toBe(true);
    expect(regions.some((r) => r.columnCount === 2)).toBe(true);

    const orderedTexts = sortBlocksByReadingOrder(blocks, 600).map((b) => b.text);
    expect(orderedTexts).toEqual([
      'Front Banner',
      'A-Left-1',
      'A-Left-2',
      'A-Right-1',
      'A-Right-2',
      'Mid Section Heading',
      'B-Col1-1',
      'B-Col1-2',
      'B-Col2-1',
      'B-Col2-2',
      'B-Col3-1',
      'B-Col3-2',
    ]);
  });

  it('F07: protects recurring bold textbook section titles and returns reversible removedBlocks audit', () => {
    const pages: RawPageInput[] = [0, 1, 2, 3].map((pageIndex) => ({
      pageIndex,
      width: 600,
      height: 800,
      blocks: [
        // True running header: small, top edge, exact same Y/X, volatile page number
        block(`Journal Title — ${pageIndex + 1}`, 40, 18, 220, 12, 9, false),
        // Recurring larger bold textbook section heading in upper band — MUST be kept!
        block('Key Concept Review', 40, 62, 320, 22, 16, true),
        block(`Unique body prose on page ${pageIndex + 1}.`, 40, 200, 520, 20, 12, false),
      ],
    }));

    const scores = scoreRepeatedHeadersFooters(pages);
    expect(scores.has(normalizeHeaderFooterKey('Journal Title — 1'))).toBe(true);
    expect(scores.has(normalizeHeaderFooterKey('Key Concept Review'))).toBe(false);

    const audit = reflowPagesWithAudit(pages, { documentId: 'doc_f07' });
    expect(audit.removedBlocks.length).toBeGreaterThanOrEqual(4);
    expect(audit.removedBlocks.every((r) => r.text.includes('Journal Title'))).toBe(true);
    expect(audit.removedBlocks.every((r) => r.score >= 4.5 && r.reason.length > 0)).toBe(true);
    const bodyAll = audit.slides.map((s) => `${s.heading ?? ''} ${s.body}`).join(' ');
    expect(bodyAll).toContain('Key Concept Review');
  });

  it('F08 + F09: preserves source-tagged structured blocks and marks geometric tables uncertain', () => {
    const rawBlocks: RawTextBlock[] = [
      block('Results Overview', 40, 40, 300, 24, 18, true),
      // Undelimited geometric 2x2 table (aligned X columns, baseline rows)
      block('Model', 40, 120, 80, 16, 11, true),
      block('Latency', 240, 120, 80, 16, 11, true),
      block('Scroll', 40, 146, 80, 16, 11),
      block('15 ms', 240, 146, 80, 16, 11),
    ];

    const ir = buildContentBlocks(rawBlocks, 11, true, 2);
    expect(ir[0]?.id).toBe('2:0');
    expect(ir[0]?.sourcePage).toBe(2);
    const tbl = ir[1];
    expect(tbl?.type).toBe('table');
    if (tbl?.type === 'table') {
      expect(tbl.tableConfidence).toBe('low');
      expect(tbl.uncertain).toBe(true);
      expect(tbl.tableRows).toEqual([
        { cells: ['Model', 'Latency'] },
        { cells: ['Scroll', '15 ms'] },
      ]);
    }

    // Delimited table stays high confidence when column counts match
    const delimited = buildContentBlocks(
      [block('ColA | ColB\n1 | 2\n3 | 4', 40, 200, 200, 40, 11)],
      11,
      true,
      0,
    );
    const dtbl = delimited[0];
    expect(dtbl?.type === 'table' ? dtbl.tableConfidence : undefined).toBe('high');
    expect(dtbl?.type === 'table' ? dtbl.uncertain : undefined).toBe(false);

    // Structured blocks survive into ReelSlideOutput and paginate without re-parsing strings
    const slides = reflowPagesToSlides(
      [{ pageIndex: 2, width: 600, height: 800, blocks: rawBlocks }],
      { documentId: 'doc_f08' },
    );
    expect(slides[0]?.blocks?.some((b) => b.type === 'table')).toBe(true);
    const repacked = repaginateSlidesForViewport(slides, { charsPerLine: 50, maxLines: 14 });
    expect(repacked[0]?.slide.body).toContain('Model | Latency');
    expect(repacked[0]?.slide.body).toContain('Scroll | 15 ms');
  });
});
