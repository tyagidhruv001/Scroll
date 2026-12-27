import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-bench-'));
const outfile = path.join(tmpDir, 'bench-bundle.mjs');

try {
  const entrySrc = `
    export { reflowPagesToSlides, repaginateSlidesForViewport } from ${JSON.stringify(path.join(repoRoot, 'packages/reel-core/src/index.ts').replace(/\\/g, '/'))};
    export { computeDocumentVersion, getPaginatedDisplayItems, clearPaginationCache, getPaginationCacheStats } from ${JSON.stringify(path.join(repoRoot, 'apps/mobile/src/reader/pagination/paginationEngine.ts').replace(/\\/g, '/'))};
  `;
  await esbuild.build({
    stdin: { contents: entrySrc, resolveDir: repoRoot, loader: 'ts' },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    logLevel: 'silent',
  });

  const mod = await import(pathToFileURL(outfile).href);

  // Realistic 100-page synthetic textbook (~350 words / 10 blocks per page)
  const pages = Array.from({ length: 100 }, (_, pageIndex) => ({
    pageIndex,
    width: 612,
    height: 792,
    blocks: [
      { text: 'Scroll Synthetic Textbook — 2026', x: 50, y: 24, width: 220, height: 12, fontSize: 9 },
      ...(pageIndex % 10 === 0
        ? [{ text: `Chapter ${pageIndex / 10 + 1}: Architecture Patterns`, x: 50, y: 80, width: 480, height: 26, fontSize: 20, isBold: true }]
        : []),
      ...Array.from({ length: 6 }, (_, b) => ({
        text: `Paragraph ${b + 1} on page ${pageIndex + 1}. Local-first systems preserve data integrity across restarts, handle browser quotas gracefully, and isolate untrusted document parsing inside dedicated worker boundaries for reliable reading performance.`,
        x: 50,
        y: 120 + b * 90,
        width: 510,
        height: 60,
        fontSize: 12,
      })),
      { text: `Page ${pageIndex + 1}`, x: 280, y: 756, width: 60, height: 12, fontSize: 9 },
    ],
  }));

  const heapBefore = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const slides = mod.reflowPagesToSlides(pages, { documentId: 'bench_100p' });
  const tReflow = performance.now() - t0;

  const feedItems = slides.map((slide, idx) => ({
    slide,
    docTitle: 'Synthetic Textbook',
    docPageCount: 100,
    slideIndexInDoc: idx,
    docSlideCount: slides.length,
  }));

  mod.clearPaginationCache();
  const t1 = performance.now();
  const fp = mod.computeDocumentVersion(feedItems, { contentRevision: 1, extractionVersion: 1, layoutVersion: 1 });
  const tFp = performance.now() - t1;

  const t2 = performance.now();
  const pMiss = mod.getPaginatedDisplayItems({
    items: feedItems,
    documentRevision: { contentRevision: 1, extractionVersion: 1, layoutVersion: 1 },
    windowWidth: 1280,
    viewportWidth: 720,
    viewportHeight: 740,
    fontScale: 1,
    density: 'balanced',
    showRightRail: true,
  });
  const tPaginateMiss = performance.now() - t2;

  const t3 = performance.now();
  const pHit = mod.getPaginatedDisplayItems({
    items: feedItems,
    documentRevision: { contentRevision: 1, extractionVersion: 1, layoutVersion: 1 },
    windowWidth: 1280,
    viewportWidth: 724,
    viewportHeight: 740,
    fontScale: 1,
    density: 'balanced',
    showRightRail: true,
  });
  const tPaginateHit = performance.now() - t3;
  const heapAfter = process.memoryUsage().heapUsed;

  console.log(JSON.stringify({
    pages: pages.length,
    emittedSlides: slides.length,
    displaySlides: pMiss.displayItems.length,
    fingerprint: fp,
    reflowMs: Number(tReflow.toFixed(2)),
    fingerprintMs: Number(tFp.toFixed(2)),
    paginateMissMs: Number(tPaginateMiss.toFixed(2)),
    paginateHitMs: Number(tPaginateHit.toFixed(2)),
    cacheHit: pHit.cacheHit,
    cacheStats: mod.getPaginationCacheStats(),
    heapDeltaMb: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
  }, null, 2));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
