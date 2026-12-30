import { describe, expect, it } from 'vitest';
import {
  analyzePageRegions,
  buildContentBlocks,
  cleanText,
  countWrappedLines,
  createStreamingReflow,
  isExplicitChapterHeading,
  reflowPagesToSlides,
  repairHyphenation,
  repairHyphenationPreservingLines,
  repaginateSlidesForViewport,
  sliceUtf16Safe,
  sortBlocksByReadingOrder,
  splitIntoSentences,
  splitOversizedBlock,
  toDisplayTitleCase,
  type PaginatableSlide,
  type RawPageInput,
  type RawTextBlock,
} from '../index';

function blk(
  text: string,
  x: number,
  y: number,
  width = 260,
  height = 20,
  fontSize = 12,
  extra?: Partial<RawTextBlock>,
): RawTextBlock {
  return { text, x, y, width, height, fontSize, ...extra };
}

describe('PDF-to-Reel conversion quality hardening', () => {
  it('preserves poetry/verse stanza line breaks across IR, reflow, splitting, and repagination', () => {
    const stanza1 =
      'What to cling on,\nTo ignite a flame?\nDoable or undoable,\nMy hopes flow to you.';
    const stanza2 =
      'Filth has laid siege over the bank of brisk waters,\nThe hour of emergence is upon now!\nThe swamp is rotten and red with slaughters,\nHurry, to the fury one must call now!';
    const pages: RawPageInput[] = [
      {
        pageIndex: 0,
        width: 600,
        height: 800,
        blocks: [
          blk('The Breaker of Insignificance', 40, 80, 320, 28, 22, { isBold: true }),
          blk(stanza1, 40, 140, 220, 72, 12),
          blk(stanza2, 40, 240, 290, 72, 12),
        ],
      },
    ];

    const slides = reflowPagesToSlides(pages, { documentId: 'doc_poems' });
    expect(slides.length).toBeGreaterThanOrEqual(1);
    // Implicit poem title must NOT get a bogus "Ch. 01 ·" prefix!
    expect(slides[0]?.chapterLabel).toBe('The Breaker of Insignificance');
    expect(slides[0]?.chapterLabel).not.toMatch(/^Ch\.\s*\d+/);
    expect(slides[0]?.label).toBeUndefined();
    expect(slides[0]?.body).toContain(stanza1);
    expect(slides[0]?.body).toContain(stanza2);
    expect(slides[0]?.blocks?.some((b) => b.type === 'paragraph' && b.preserveLineBreaks)).toBe(true);

    // Oversized verse block splits cleanly between lines and retains preserveLineBreaks
    const parts = splitOversizedBlock(
      {
        type: 'paragraph',
        text: stanza2,
        preserveLineBreaks: true,
        blockIndex: 0,
        id: 'doc_poems:e1:p0:b0',
        sourcePage: 0,
        sourceBlockIndex: 0,
      },
      95,
    );
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const part of parts) {
      expect(part.type).toBe('paragraph');
      if (part.type === 'paragraph') {
        expect(part.preserveLineBreaks).toBe(true);
      }
    }

    // Repagination preserves every line break and does not stitch verse stanzas into prose
    const repacked = repaginateSlidesForViewport(slides, { charsPerLine: 55, maxLines: 18 });
    expect(repacked[0]?.slide.body).toContain(stanza1);
    expect(repacked[0]?.slide.body).toContain(stanza2);
  });

  it('distinguishes explicit Chapter N headings from poem/banner titles and avoids relabeling substantive previous slides', () => {
    expect(isExplicitChapterHeading('Chapter 1: Foundations')).toBe(true);
    expect(isExplicitChapterHeading('Part II: Systems')).toBe(true);
    expect(isExplicitChapterHeading('The Breaker of Insignificance')).toBe(false);
    expect(isExplicitChapterHeading('Big Banner')).toBe(false);

    const slides = reflowPagesToSlides(
      [
        {
          pageIndex: 0,
          width: 600,
          height: 800,
          blocks: [
            blk('Chapter 1: Opening', 40, 80, 320, 26, 20, { isBold: true }),
            blk('This first section introduces enough substantive narrative text to keep its own chapter label intact when another heading appears.', 40, 130, 480, 40, 12),
            blk('Chapter 2: Next', 40, 200, 320, 26, 20, { isBold: true }),
            blk('Short follow-up paragraph under chapter two.', 40, 250, 480, 20, 12),
          ],
        },
      ],
      { documentId: 'doc_chap_label', maxCharsPerSlide: 600 },
    );
    expect(slides[0]?.chapterLabel).toBe('Ch. 01 · Opening');
  });

  it('normalizes ligatures, invisible chars, accented hyphenations, abbreviations, and multilingual sentence breaks', () => {
    expect(cleanText('\ufb01le \ufb02ow \ufb00ects \u200b\ufefftest')).toBe('file flow ffects test');
    expect(repairHyphenation('na-\nïve über-\nzeugen archi-\ntecture')).toBe('naïve überzeugen architecture');
    expect(repairHyphenationPreservingLines('Line \ufb01rst\nLine \ufb02ow')).toBe('Line first\nLine flow');
    expect(toDisplayTitleCase('RÉSUMÉ ÉTÉ')).toBe('Résumé Été');

    // Surrogate-pair safety
    const pair = 'A😀B';
    expect(sliceUtf16Safe(pair, 2)).toBe('A');
    expect(sliceUtf16Safe(pair, 3)).toBe('A😀');

    // Abbreviation & decimal protection
    expect(
      splitIntoSentences('Dr. Smith met Prof. Lee on p. 42 at 3.14 p.m. to check Fig. 2, e.g. recall. Next sentence.'),
    ).toEqual([
      'Dr. Smith met Prof. Lee on p. 42 at 3.14 p.m. to check Fig. 2, e.g. recall.',
      'Next sentence.',
    ]);
    expect(splitIntoSentences('J. K. Rowling wrote a fantasy series.')).toEqual([
      'J. K. Rowling wrote a fantasy series.',
    ]);

    // Multilingual terminators (Devanagari danda, CJK punctuation)
    expect(splitIntoSentences('नमस्ते दुनिया। यह दूसरी पंक्ति है।')).toEqual([
      'नमस्ते दुनिया।',
      'यह दूसरी पंक्ति है।',
    ]);
    expect(splitIntoSentences('最初の文です。次の文です！')).toEqual([
      '最初の文です。',
      '次の文です！',
    ]);
  });

  it('keeps createStreamingReflow median font accurate after a giant cover page', () => {
    const stream = createStreamingReflow({ documentId: 'doc_hist' });
    const out = [
      ...stream.pushPage({
        pageIndex: 0,
        width: 600,
        height: 800,
        blocks: [
          blk('GIANT COVER TITLE', 60, 260, 480, 42, 36, { isBold: true }),
          blk('SUBTITLE HERE', 100, 320, 400, 30, 28, { isBold: true }),
        ],
      }),
      ...stream.pushPage({
        pageIndex: 1,
        width: 600,
        height: 800,
        blocks: [
          blk('Section Heading', 40, 80, 300, 22, 16, { isBold: true }),
          blk('Body paragraph A at normal eleven point size.', 40, 130, 460, 18, 11),
          blk('Body paragraph B at normal eleven point size.', 40, 160, 460, 18, 11),
          blk('Body paragraph C at normal eleven point size.', 40, 190, 460, 18, 11),
          blk('Body paragraph D at normal eleven point size.', 40, 220, 460, 18, 11),
        ],
      }),
      ...stream.pushPage({
        pageIndex: 2,
        width: 600,
        height: 800,
        blocks: [
          blk('Second Heading', 40, 80, 300, 22, 16, { isBold: true }),
          blk('Body paragraph E continuing smoothly.', 40, 130, 460, 18, 11),
          blk('Body paragraph F continuing smoothly.', 40, 160, 460, 18, 11),
        ],
      }),
      ...stream.flush(),
    ];
    // On page 2, 16pt heading vs ~11pt histogram median MUST be classified as a heading (not normal body)!
    const allBlocks = out.flatMap((s) => s.blocks ?? []);
    expect(
      allBlocks.some((b) => b.type === 'heading' && b.text === 'Second Heading'),
    ).toBe(true);
  });

  it('keeps fiction dialogue as paragraph, math |x| out of tables, and clusters right-aligned numeric table columns', () => {
    const blocks = buildContentBlocks(
      [
        blk('"Where are you going this late?" she asked quietly.', 40, 100, 380, 18, 12),
        blk('|x + y| <= |x| + |y|', 40, 140, 220, 18, 12),
        blk('P(A | B) = 0.5', 40, 170, 200, 18, 12),
        // Right-aligned numeric column (right edge = 360 for all rows, different left edges!)
        blk('Item', 40, 220, 60, 14, 11),
        blk('Value', 320, 220, 40, 14, 11),
        blk('Alpha', 40, 244, 60, 14, 11),
        blk('9', 350, 244, 10, 14, 11),
        blk('Beta', 40, 268, 60, 14, 11),
        blk('12,480', 322, 268, 38, 14, 11),
      ],
      12,
      true,
      0,
      'doc_types',
    );
    expect(blocks[0]?.type).toBe('paragraph');
    expect(blocks[1]?.type).toBe('equation');
    expect(blocks[2]?.type).toBe('equation');
    const tbl = blocks.find((b) => b.type === 'table');
    expect(tbl?.type).toBe('table');
    if (tbl?.type === 'table') {
      expect(tbl.tableRows).toEqual([
        { cells: ['Item', 'Value'] },
        { cells: ['Alpha', '9'] },
        { cells: ['Beta', '12,480'] },
      ]);
    }
  });

  it('orders bottom-band footnotes after all main body columns and classifies semantic regions', () => {
    const blocks: RawTextBlock[] = [
      blk('Left col line', 40, 120, 230, 20, 12),
      blk('Right col line', 320, 120, 230, 20, 12),
      blk('1. Bottom footnote note.', 40, 730, 300, 14, 9),
      blk('Figure 1: Latency comparison', 40, 400, 240, 14, 10),
    ];
    const regions = analyzePageRegions(blocks, 600, 800);
    expect(regions.some((r) => r.type === 'footer')).toBe(true);
    expect(regions.some((r) => r.type === 'caption')).toBe(true);

    const ordered = sortBlocksByReadingOrder(blocks, 600, 800).map((b) => b.text);
    expect(ordered[ordered.length - 1]).toBe('1. Bottom footnote note.');
    expect(ordered.indexOf('Left col line')).toBeLessThan(ordered.indexOf('Right col line'));
  });

  it('counts CJK wide glyphs and explicit newlines accurately and keeps legacy multi-line stanzas out of TOC', () => {
    expect(countWrappedLines('Line 1\nLine 2\nLine 3', 40)).toBe(3);
    expect(countWrappedLines('日本語テスト文字列日本語テスト文字列', 20)).toBeGreaterThanOrEqual(2);

    const legacyStanza: PaginatableSlide = {
      id: 'doc_legacy:0',
      kind: 'text' as const,
      body: 'Roses whisper softly,\nShadows stretch across the room.',
      anchor: { documentId: 'doc_legacy', sourcePageIndex: 0, blockOffset: 0 },
    };
    const repacked = repaginateSlidesForViewport([legacyStanza], { charsPerLine: 50, maxLines: 14 });
    expect(repacked[0]?.slide.blocks?.[0]?.type).toBe('paragraph');
    if (repacked[0]?.slide.blocks?.[0]?.type === 'paragraph') {
      expect(repacked[0].slide.blocks[0].preserveLineBreaks).toBe(true);
    }
  });

  it('never strips 100% of a repetitive text PDF into zero slides', () => {
    const pages: RawPageInput[] = [0, 1, 2, 3].map((pageIndex) => ({
      pageIndex,
      width: 612,
      height: 792,
      blocks: [
        blk(`Synthetic deck page ${pageIndex + 1} of 4.`, 50, 40, 260, 14, 12),
        blk('Shared repeated subtitle across all slides.', 50, 64, 280, 14, 11),
      ],
    }));
    const slides = reflowPagesToSlides(pages, { documentId: 'doc_deck_safe' });
    expect(slides.length).toBeGreaterThanOrEqual(1);
    expect(slides.map((s) => s.body).join(' ')).toContain('Synthetic deck page 1 of 4.');
  });
});
