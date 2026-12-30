import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

/**
 * Bundles the dedicated application-level PDF Processing Worker
 * (`src/pdf/pdfWorkerEntry.ts`, sharing `@scroll/reel-core`, `@scroll/contracts`,
 * `pdfjsAdapter`, and `streamExtract`) into `public/pdfjs/process-worker.mjs`.
 * Keeps `./pdf.min.mjs` external so the runtime is never duplicated.
 */
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const entry = path.join(appDir, 'src/pdf/pdfWorkerEntry.ts');
const outfile = path.join(appDir, 'public/pdfjs/process-worker.mjs');

await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  sourcemap: false,
  external: ['./pdf.min.mjs'],
  logLevel: 'info',
});
