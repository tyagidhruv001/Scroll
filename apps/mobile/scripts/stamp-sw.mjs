import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stamps the exported web build's `/_expo/static/*` and `/assets/*` files into
 * `dist/sw.js` with a content-derived cache version so ALL lazy routes and assets
 * work offline after a single visit.
 */
const distDir = path.resolve(process.argv[2] ?? 'dist');
const swPath = path.join(distDir, 'sw.js');

if (!fs.existsSync(swPath)) {
  throw new Error(`Expected service worker at ${swPath}`);
}

function collectFiles(rootDir, subDir) {
  const target = path.join(rootDir, subDir);
  if (!fs.existsSync(target)) {
    return [];
  }
  const out = [];
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(target, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(rootDir, path.join(subDir, entry.name)));
    } else if (entry.isFile() && !entry.name.endsWith('.map')) {
      const rel = `/${path.join(subDir, entry.name).replace(/\\/g, '/')}`;
      out.push(rel);
    }
  }
  return out;
}

const staticUrls = [
  ...collectFiles(distDir, '_expo'),
  ...collectFiles(distDir, 'assets'),
].sort();

const versionHash = crypto
  .createHash('sha256')
  .update(staticUrls.join('\n'))
  .digest('hex')
  .slice(0, 10);

const original = fs.readFileSync(swPath, 'utf8');
const stamped = original
  .replace(
    "const CACHE_NAME = 'scroll-shell-v1';",
    `const CACHE_NAME = 'scroll-shell-${versionHash}';`,
  )
  .replace(
    'const EXTRA_PRECACHE = /* __SCROLL_PRECACHE__ */ [];',
    `const EXTRA_PRECACHE = ${JSON.stringify(staticUrls, null, 2)};`,
  );

if (stamped === original) {
  throw new Error('Failed to locate cache/precache markers in dist/sw.js');
}

fs.writeFileSync(swPath, stamped, 'utf8');
console.log(
  `Stamped dist/sw.js -> scroll-shell-${versionHash} (${staticUrls.length} build assets)`,
);
