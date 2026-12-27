import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PDF_SECURITY_LIMITS,
  estimateSlidesByteSize,
  type Slide,
} from '@scroll/contracts';
import {
  runStreamingPdfExtraction,
  type StreamPageLike,
} from '../../pdf/streamExtract';
import {
  PDF_WORKER_PROTOCOL_VERSION,
  parsePdfWorkerRequest,
  parsePdfWorkerResponse,
} from '../../pdf/workerProtocol';
import { createGenerationId } from '../../storage/types';
import {
  isDocumentImportLocked,
  tryWithDocumentImportLock,
  tryWithRecoveryLock,
} from '../importLock.web';

function makeItem(str: string, x: number, pdfY: number, width = 80, fontSize = 12) {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, pdfY],
    width,
    height: fontSize,
    fontName: 'f1',
  };
}

function makeSampleSlide(id = 'doc_1:0'): Slide {
  return {
    id,
    kind: 'text',
    body: 'Sample text',
    anchor: { documentId: 'doc_1', sourcePageIndex: 0, blockOffset: 0 },
  };
}

describe('Stage 2 Phase 1: generation IDs, cross-tab locks & worker protocol', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('generates unique collision-resistant generation IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createGenerationId()));
    expect(ids.size).toBe(100);
    for (const id of ids) {
      expect(id.startsWith('gen_')).toBe(true);
    }
  });

  it('enforces exclusive document import lock with fallback and releases on error', async () => {
    vi.stubGlobal('navigator', {});
    let innerAttemptAcquired = true;

    await expect(
      tryWithDocumentImportLock('doc_lock_test', async () => {
        expect(await isDocumentImportLocked('doc_lock_test')).toBe(true);
        const nested = await tryWithDocumentImportLock('doc_lock_test', async () => 'nope');
        innerAttemptAcquired = nested.acquired;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(innerAttemptAcquired).toBe(false);
    expect(await isDocumentImportLocked('doc_lock_test')).toBe(false);

    const retry = await tryWithDocumentImportLock('doc_lock_test', async () => 'ok');
    expect(retry).toMatchObject({ acquired: true, value: 'ok', lease: { mechanism: 'in-tab-only', crossTabSafe: false } });

    const rec = await tryWithRecoveryLock(async () => {
      const nestedRec = await tryWithRecoveryLock(async () => 2);
      expect(nestedRec.acquired).toBe(false);
      return 1;
    });
    expect(rec).toMatchObject({ acquired: true, value: 1, lease: { mechanism: 'in-tab-only', crossTabSafe: false } });
  });

  it('validates worker requests and responses with protocolVersion and Zod', () => {
    const goodStart = parsePdfWorkerRequest({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'START',
      jobId: 'j1',
      documentId: 'doc_1',
      file: new Blob(['%PDF-1.7']),
      maxPages: 10,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 5000,
      maxSlides: 50,
      renderTimeoutMs: 5000,
      totalProcessingTimeoutMs: 10000,
    });
    expect(goodStart.ok).toBe(true);

    const wrongVersion = parsePdfWorkerRequest({
      protocolVersion: 99,
      type: 'CANCEL',
      jobId: 'j1',
    });
    expect(wrongVersion.ok).toBe(false);

    const emptyBlob = parsePdfWorkerRequest({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'START',
      jobId: 'j1',
      documentId: 'doc_1',
      file: new Blob([]),
      maxPages: 10,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 5000,
      maxSlides: 50,
      renderTimeoutMs: 5000,
      totalProcessingTimeoutMs: 10000,
    });
    expect(emptyBlob.ok).toBe(false);

    const badComplete = parsePdfWorkerResponse({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'COMPLETE',
      jobId: 'j1',
      pageCount: 1,
      truncated: false,
      slides: [],
    });
    expect(badComplete.ok).toBe(false);

    const goodComplete = parsePdfWorkerResponse({
      protocolVersion: PDF_WORKER_PROTOCOL_VERSION,
      type: 'COMPLETE',
      jobId: 'j1',
      pageCount: 1,
      truncated: false,
      slides: [makeSampleSlide()],
    });
    expect(goodComplete.ok).toBe(true);
    expect(estimateSlidesByteSize([makeSampleSlide()])).toBeGreaterThan(20);
    expect(PDF_SECURITY_LIMITS.maxConcurrentWorkers).toBe(1);
  });
});

describe('Stage 2 Phase 2: fallback limits, total items, styles cap & partial timeout', () => {
  it('enforces limits and reports truncation on fallback getTextContent() path', async () => {
    const fallbackPage: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      async getTextContent() {
        return {
          items: [
            makeItem('First', 40, 700),
            makeItem('Second', 40, 680),
            makeItem('Third', 40, 660),
          ],
          styles: Object.fromEntries(
            Array.from({ length: 700 }, (_, i) => [`f${i}`, { fontFamily: 'sans' }]),
          ),
        };
      },
      cleanup: () => true,
    };

    const res = await runStreamingPdfExtraction({
      documentId: 'doc_fallback',
      loadingTask: {
        promise: Promise.resolve({ numPages: 1, getPage: async () => fallbackPage }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 5,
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
      const text = res.slides.map((s) => s.body).join(' ');
      expect(text).toContain('First');
      expect(text).toContain('Second');
      expect(text).not.toContain('Third');
    }
  });

  it('enforces maxTotalTextItems across multiple pages', async () => {
    const makePage = (label: string): StreamPageLike => ({
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      async getTextContent() {
        return {
          items: [makeItem(`${label}1`, 40, 700), makeItem(`${label}2`, 40, 680)],
        };
      },
      cleanup: () => true,
    });

    const res = await runStreamingPdfExtraction({
      documentId: 'doc_total_items',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 3,
          getPage: async (n) => makePage(`P${n}_`),
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 10,
      maxTextItemsPerPage: 10,
      maxTotalTextItems: 3,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      expect(res.truncationKind).toBe('total-text-items');
      const text = res.slides.map((s) => s.body).join(' ');
      expect(text).toContain('P1_1');
      expect(text).toContain('P2_1');
      expect(text).not.toContain('P2_2');
      expect(text).not.toContain('P3_1');
    }
  });

  it('returns partial slides when timeout happens on page 2 after page 1 succeeded', async () => {
    vi.useFakeTimers();
    const page1: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      async getTextContent() {
        return { items: [makeItem('Saved from page one', 40, 700)] };
      },
      cleanup: () => true,
    };
    const page2: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      getTextContent: () => new Promise(() => undefined),
    };

    const run = runStreamingPdfExtraction({
      documentId: 'doc_partial_timeout',
      loadingTask: {
        promise: Promise.resolve({
          numPages: 2,
          getPage: async (n) => (n === 1 ? page1 : page2),
        }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 300,
      totalProcessingTimeoutMs: 5_000,
    });

    await vi.advanceTimersByTimeAsync(350);
    const res = await run;
    vi.useRealTimers();

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      expect(res.truncationKind).toBe('timeout');
      expect(res.slides.map((s) => s.body).join(' ')).toContain('Saved from page one');
    }
  });

  it('aborts loadingTask and range transport when canceled during PDF load', async () => {
    const controller = new AbortController();
    const destroy = vi.fn(async () => undefined);
    const abortRange = vi.fn();

    const run = runStreamingPdfExtraction({
      documentId: 'doc_cancel_load',
      loadingTask: {
        promise: new Promise(() => undefined),
        destroy,
      },
      abortRange,
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
      signal: controller.signal,
    });

    controller.abort();
    const res = await run;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.canceled).toBe(true);
    expect(abortRange).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('passes an Error reason to reader.cancel and cleans up when canceled during streamTextContent', async () => {
    const controller = new AbortController();
    const cancelSpy = vi.fn(async (_reason?: unknown) => undefined);
    const cleanupSpy = vi.fn(() => true);
    const streamingPage: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      streamTextContent: () => ({
        getReader: () => ({
          read: () => new Promise(() => undefined),
          cancel: cancelSpy,
        }),
      }),
      getTextContent: async () => ({ items: [] }),
      cleanup: cleanupSpy,
    };

    const run = runStreamingPdfExtraction({
      documentId: 'doc_cancel_stream',
      loadingTask: {
        promise: Promise.resolve({ numPages: 1, getPage: async () => streamingPage }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
      signal: controller.signal,
    });

    await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const res = await run;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.canceled).toBe(true);
    expect(cancelSpy).toHaveBeenCalled();
    expect(cancelSpy.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(cleanupSpy).toHaveBeenCalled();
  });

  it('cancels cleanly during slide serialization when signal aborts inside onProgress', async () => {
    const controller = new AbortController();
    const p1: StreamPageLike = {
      getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
      getTextContent: async () => ({ items: [makeItem('Page one content', 40, 700)] }),
      cleanup: () => true,
    };
    const res = await runStreamingPdfExtraction({
      documentId: 'doc_cancel_mid',
      loadingTask: {
        promise: Promise.resolve({ numPages: 2, getPage: async () => p1 }),
        destroy: async () => undefined,
      },
      abortRange: () => undefined,
      maxPages: 5,
      maxTextItemsPerPage: 100,
      maxExtractedChars: 10_000,
      maxSlides: 100,
      renderTimeoutMs: 5_000,
      totalProcessingTimeoutMs: 10_000,
      signal: controller.signal,
      onProgress: (page) => {
        if (page === 1) controller.abort();
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.canceled).toBe(true);
  });
});
