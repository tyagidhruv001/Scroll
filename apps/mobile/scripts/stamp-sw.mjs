import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Stamps `dist/sw.js` with:
 * - A TRUE content-based SHA-256 cache version over every required shell + JS file
 * - Strictly essential JS precache list (excludes `/pdfjs/*`, fonts, large images, `.map`)
 * - Hard maximum precache byte ceiling so builds fail loudly if initial cache bloats
 */
const MAX_PRECACHE_BYTES = 4 * 1024 * 1024; // 4 MB hard ceiling for required precache
const MAX_SINGLE_REQUIRED_ASSET_BYTES = 2 * 1024 * 1024; // 2 MB per-file guard
const FONT_OR_MEDIA_RE = /\.(?:woff2?|ttf|otf|eot|png|jpe?g|webp|gif|avif|svg|ico|mp4|webm|pdf|map)$/i;
const OPTIONAL_ICON_URLS = [
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

function resolveSafeInside(rootDir, webPath) {
  const cleanRel = webPath === '/' ? 'index.html' : webPath.replace(/^\/+/, '');
  const resolved = path.resolve(rootDir, cleanRel);
  const rel = path.relative(rootDir, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside dist root: ${webPath}`);
  }
  return resolved;
}

function collectFiles(rootDir, subDir) {
  const target = path.join(rootDir, subDir);
  if (!fs.existsSync(target)) {
    return [];
  }
  const out = [];
  const entries = fs.readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const abs = path.join(target, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(rootDir, path.join(subDir, entry.name)));
    } else if (entry.isFile()) {
      const rel = `/${path.join(subDir, entry.name).replace(/\\/g, '/')}`;
      out.push(rel);
    }
  }
  return out;
}

export function stampServiceWorker(distDirInput) {
  const distDir = path.resolve(distDirInput);
  const swPath = resolveSafeInside(distDir, '/sw.js');
  const indexPath = resolveSafeInside(distDir, '/index.html');
  const manifestPath = resolveSafeInside(distDir, '/manifest.webmanifest');

  for (const [label, filePath] of [
    ['sw.js', swPath],
    ['index.html', indexPath],
    ['manifest.webmanifest', manifestPath],
  ]) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing required PWA file ${label} at ${filePath}`);
    }
  }

  // Strictly essential app-shell JS only (zero `/pdfjs/*`, fonts, large images, or source maps).
  // `/pdfjs/*` and media assets are cached on demand at runtime.
  const expoFiles = collectFiles(distDir, '_expo/static/js');
  const requiredJsUrls = [];
  let requiredBytes =
    fs.statSync(indexPath).size + fs.statSync(manifestPath).size;

  for (const url of expoFiles.sort()) {
    if (!url.endsWith('.js') || FONT_OR_MEDIA_RE.test(url)) {
      continue;
    }
    const filePath = resolveSafeInside(distDir, url);
    const size = fs.statSync(filePath).size;
    if (size > MAX_SINGLE_REQUIRED_ASSET_BYTES) {
      throw new Error(
        `Essential bundle ${url} (${size} B) exceeds single-asset limit (${MAX_SINGLE_REQUIRED_ASSET_BYTES} B).`,
      );
    }
    requiredJsUrls.push(url);
    requiredBytes += size;
  }

  if (requiredBytes > MAX_PRECACHE_BYTES) {
    throw new Error(
      `Required precache (${requiredBytes} B) exceeds budget (${MAX_PRECACHE_BYTES} B). Move lazy chunks to on-demand caching.`,
    );
  }

  // True content-based SHA-256 over shell files, required JS bundles, and optional icons.
  const hash = crypto.createHash('sha256');
  const existingIcons = OPTIONAL_ICON_URLS.filter((url) =>
    fs.existsSync(resolveSafeInside(distDir, url)),
  );
  const hashTargets = ['/', '/manifest.webmanifest', ...requiredJsUrls, ...existingIcons].sort();
  for (const url of hashTargets) {
    const filePath = resolveSafeInside(distDir, url);
    hash.update(url);
    hash.update('\0');
    hash.update(fs.readFileSync(filePath));
    hash.update('\0');
  }
  const versionHash = hash.digest('hex').slice(0, 12);

  const original = fs.readFileSync(swPath, 'utf8');
  const stamped = original
    .replace(
      "const CACHE_NAME = 'scroll-shell-v1';",
      `const CACHE_NAME = 'scroll-shell-${versionHash}';`,
    )
    .replace(
      'const EXTRA_REQUIRED_PRECACHE = /* __SCROLL_REQUIRED_PRECACHE__ */ [];',
      `const EXTRA_REQUIRED_PRECACHE = ${JSON.stringify(requiredJsUrls, null, 2)};`,
    );

  if (stamped === original) {
    throw new Error('Failed to locate cache/precache markers in dist/sw.js');
  }

  fs.writeFileSync(swPath, stamped, 'utf8');
  return {
    cacheName: `scroll-shell-${versionHash}`,
    requiredJsUrls,
    requiredBytes,
  };
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  const result = stampServiceWorker(process.argv[2] ?? 'dist');
  console.log(
    `Stamped dist/sw.js -> ${result.cacheName} (${result.requiredJsUrls.length} JS bundles, ${Math.round(result.requiredBytes / 1024)} KB required precache)`,
  );
}
