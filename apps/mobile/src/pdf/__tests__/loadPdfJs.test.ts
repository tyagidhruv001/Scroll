import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbortError, loadPdfJs, raceWithSignal, type PdfJsModuleLike } from '../loadPdfJs.web';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete globalThis.__scrollPdfJs;
});

describe('raceWithSignal', () => {
  it('rejects immediately with AbortError when signal fires mid-operation', async () => {
    const controller = new AbortController();
    const neverSettling = new Promise<string>(() => undefined);

    const raced = raceWithSignal(neverSettling, controller.signal, 30_000, 'Opening PDF');
    controller.abort();

    await expect(raced).rejects.toBeInstanceOf(AbortError);
  });

  it('rejects immediately when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const raced = raceWithSignal(Promise.resolve('ok'), controller.signal, 30_000, 'Opening PDF');

    await expect(raced).rejects.toBeInstanceOf(AbortError);
  });

  it('rejects with timeout message when operation hangs past deadline', async () => {
    vi.useFakeTimers();
    const neverSettling = new Promise<string>(() => undefined);
    const raced = raceWithSignal(neverSettling, undefined, 500, 'Reading page 1');
    const assertion = expect(raced).rejects.toThrow('Reading page 1 timed out.');

    await vi.advanceTimersByTimeAsync(500);
    await assertion;
  });

  it('resolves normally when operation finishes before abort and timeout', async () => {
    const controller = new AbortController();
    const result = await raceWithSignal(
      Promise.resolve(42),
      controller.signal,
      5_000,
      'Reading page 1',
    );
    expect(result).toBe(42);
  });
});

describe('loadPdfJs retry behavior', () => {
  it('resets cached loaderPromise and removes script element after timeout so retry succeeds', async () => {
    vi.useFakeTimers();

    const appendedScripts: Array<{
      id: string;
      type: string;
      src: string;
      onload: (() => void) | null;
      onerror: (() => void) | null;
      removed: boolean;
      remove: () => void;
    }> = [];

    const fakeDoc = {
      getElementById: (id: string) =>
        appendedScripts.find((s) => s.id === id && !s.removed) ?? null,
      createElement: () => {
        const el = {
          id: '',
          type: '',
          src: '',
          onload: null as (() => void) | null,
          onerror: null as (() => void) | null,
          removed: false,
          remove() {
            el.removed = true;
          },
        };
        return el;
      },
      head: {
        appendChild: (el: (typeof appendedScripts)[number]) => {
          appendedScripts.push(el);
          return el;
        },
      },
    };

    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    vi.stubGlobal('document', fakeDoc);

    // Attempt 1: hangs until 15s timeout fires.
    const first = loadPdfJs();
    const firstAssertion = expect(first).rejects.toThrow('Loading PDF.js worker timed out.');
    await vi.advanceTimersByTimeAsync(15_000);
    await firstAssertion;
    expect(appendedScripts).toHaveLength(1);
    expect(appendedScripts[0]?.removed).toBe(true);

    // Attempt 2: must create a fresh script rather than reusing rejected promise.
    const mockPdfJs: PdfJsModuleLike = {
      getDocument: () => ({
        promise: Promise.reject(new Error('not used')),
        destroy: async () => undefined,
      }),
    };
    const second = loadPdfJs();
    expect(appendedScripts).toHaveLength(2);
    globalThis.__scrollPdfJs = mockPdfJs;
    appendedScripts[1]?.onload?.();

    await expect(second).resolves.toBe(mockPdfJs);
  });
});
