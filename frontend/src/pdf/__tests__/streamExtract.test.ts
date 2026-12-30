import { afterEach, describe, expect, it, vi } from 'vitest';
import { SLIDE_EXTRACTION_VERSION, SLIDE_LAYOUT_VERSION } from '@scroll/contracts';
import {
  runStreamingPdfExtraction,
  type StreamPageLike,
} from '../streamExtract';

afterEach(() => {
  vi.useRealTimers();
});

function makeItem(str: string, x: number, pdfY: number, width = 80, fontSize = 12) {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, pdfY],
    width,
    height: fontSize,
    fontName: 'f1',
  };
}

function makeStreamingPage(
  chunks: readonly unknown[][],
  opts?: { width?: number; height?: number; onCancel?: () => void; onRead?: (idx: number) => void },
): StreamPageLike {
  let cursor = 0;
  return {
    getViewport: () => ({
      width: opts?.width ?? 600,
      height: opts?.height ?? 800,
      transform: [1, 0, 0, -1, 0, opts?.height ?? 800],
    }),
    streamTextContent: () => ({
      getReader: () => ({
        async read() {
          opts?.onRead?.(cursor);
          if (cursor >= chunks.length) {
            return { done: true };
          }
          const items = chunks[cursor]!;
          cursor += 1;
          return { done: false, value: { items, styles: {} } };
        },
        async cancel() {
          opts?.onCancel?.();
        },
      }),
    }),
    async getTextContent() {
      throw new Error('getTextContent must not be called when streamTextContent is available');
    },
    cleanup: () => true,
  };
}

describe('runStreamingPdfExtraction (F01–F03)', () => {
  it('F01: cancels streamTextContent reader immediately when maxTextItems is reached', async () => {
    let cancelCount = 0;
    let reads = 0;
    const page = makeStreamingPage(
      [
        [makeItem('Alpha', 40, 700), makeItem('Beta', 40, 680), makeItem('Gamma', 40, 660)],
        [makeItem('ShouldNeverBeRead', 40, 640)],
        [makeItem('AlsoUnread', 40, 620)],
      ],
      {
        onCancel: () => {
          cancelCount += 1;
        },
        onRead: () => {
          reads += 1;
        },
      },
    );

    const res = await runStreamingPdfExtraction({
      documentId: 'doc_f01',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => page,
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 10,
      maxTextItemsPerPage: 2,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      expect(res.truncationKind).toBe('text-items');
      expect(res.slides[0]?.blocks?.length).toBeGreaterThan(0);
      expect(res.slides[0]?.extractionVersion).toBe(SLIDE_EXTRACTION_VERSION);
      expect(res.slides[0]?.layoutVersion).toBe(SLIDE_LAYOUT_VERSION);
      const joined = res.slides.map((s) => s.body).join(' ');
      expect(joined).toContain('Alpha');
      expect(joined).toContain('Beta');
      expect(joined).not.toContain('Gamma');
      expect(joined).not.toContain('ShouldNeverBeRead');
    }
    expect(reads).toBe(1);
    expect(cancelCount).toBe(1);
  });

  it('F02: enforces remaining document char budget even on page 1 and across pages', async () => {
    const page1 = makeStreamingPage([[makeItem('A'.repeat(18), 40, 700)]]);
    const page2 = makeStreamingPage([[makeItem('B'.repeat(20), 40, 700)]]);

    const res = await runStreamingPdfExtraction({
      documentId: 'doc_f02',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 2,
          getPage: async (n) => (n === 1 ? page1 : page2),
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 10,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 25,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      expect(res.truncationKind).toBe('char-budget');
      const totalChars = res.slides.map((s) => s.body).join('').replace(/\s+/g, '').length;
      expect(totalChars).toBeLessThanOrEqual(25);
    }

    // Page 1 alone exceeding budget must STILL stop at maxExtractedChars.
    const hugeP1 = makeStreamingPage([[makeItem('Z'.repeat(80), 40, 700)]]);
    const resHuge = await runStreamingPdfExtraction({
      documentId: 'doc_f02_p1',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => hugeP1,
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 10,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 20,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });
    expect(resHuge.ok).toBe(true);
    if (resHuge.ok) {
      expect(resHuge.truncated).toBe(true);
      expect(resHuge.truncationKind).toBe('char-budget');
      expect(resHuge.slides[0]?.body?.length ?? 0).toBeLessThanOrEqual(20);
    }
  });

  it('F03: timeout tears down active stream reader, abortRange, and loadingTask.destroy', async () => {
    vi.useFakeTimers();
    let destroyed = 0;
    let rangeAborted = 0;
    let readerCanceled = 0;

    const hangingPage: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      streamTextContent: () => ({
        getReader: () => ({
          read: () => new Promise(() => undefined),
          cancel: async () => {
            readerCanceled += 1;
          },
        }),
      }),
      getTextContent: () => new Promise(() => undefined),
    };

    const run = runStreamingPdfExtraction({
      documentId: 'doc_f03',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => hangingPage,
        }),
        destroy: async () => {
          destroyed += 1;
        },
      },
      abortRange: () => {
        rangeAborted += 1;
      },
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 400,
      totalProcessingTimeoutMs: 5_000,
    });

    await vi.advanceTimersByTimeAsync(450);
    const res = await run;

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toMatch(/timed out/i);
    }
    expect(readerCanceled).toBeGreaterThanOrEqual(1);
    expect(rangeAborted).toBeGreaterThanOrEqual(1);
    expect(destroyed).toBe(1);
  });

  it('truncates safely without splitting UTF-16 surrogate pairs', async () => {
    const emojiRun = 'Hello 😀😃😄 world';
    const page = makeStreamingPage([[makeItem(emojiRun, 40, 700, 120, 12)]]);
    const res = await runStreamingPdfExtraction({
      documentId: 'doc_surrogate',
      loadingTask: {
        promise: Promise.resolve({ numPages: 1, getPage: async () => page }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 7, // splits right inside 😀 (indices 6..7)
      maxSlides: 50,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      const body = res.slides.map((s) => s.body).join('');
      for (let i = 0; i < body.length; i += 1) {
        const c = body.charCodeAt(i);
        expect(c >= 0xd800 && c <= 0xdbff).toBe(false);
        expect(c >= 0xdc00 && c <= 0xdfff).toBe(false);
      }
      expect(body).toContain('Hello');
    }
  });

  it('uses hybrid 2-pass reflow so giant cover pages do not poison median font and page-0 running headers are stripped', async () => {
    const coverPage = makeStreamingPage([[
      makeItem('Annual Journal — 1', 40, 770, 180, 9),
      makeItem('Collected Field Notes', 60, 500, 420, 32),
      makeItem('Volume Four', 120, 440, 260, 24),
    ]]);
    const bodyPages = [2, 3, 4].map((p) =>
      makeStreamingPage([[
        makeItem(`Annual Journal — ${p}`, 40, 770, 180, 9),
        makeItem(`Body paragraph one on page ${p} explaining offline local-first architecture in detail.`, 40, 620, 460, 11),
        makeItem(`Body paragraph two on page ${p} continuing narrative flow accurately.`, 40, 580, 440, 11),
        makeItem(`Body paragraph three on page ${p} confirming median body font stability.`, 40, 540, 450, 11),
      ]]),
    );
    const allPages = [coverPage, ...bodyPages];
    const res = await runStreamingPdfExtraction({
      documentId: 'doc_hybrid_cover',
      loadingTask: {
        promise: Promise.resolve({
          numPages: allPages.length,
          getPage: async (n) => allPages[n - 1]!,
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 20,
      maxTextItemsPerPage: 200,
      maxExtractedChars: 100_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const joined = res.slides.map((s) => `${s.heading ?? ''} ${s.body ?? ''}`).join(' ');
      expect(joined).not.toContain('Annual Journal');
      expect(joined).toContain('Collected Field Notes');
      expect(joined).toContain('Body paragraph one on page 2');
      expect(joined).toContain('Body paragraph three on page 4');
    }
  });
});
