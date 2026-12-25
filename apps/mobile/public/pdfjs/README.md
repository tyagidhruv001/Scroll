# Vendored Browser PDF.js Runtime (Web Only)

- Package: `pdfjs-dist@6.5.438` (Apache-2.0, see `LICENSE`)
- Source: `https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz`
- Verified SHA-512: `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`
- Files included: `pdf.min.mjs`, `pdf.worker.min.mjs`, `LICENSE`, `loader.mjs`
- Intentionally omitted: `pdf.sandbox*.mjs` (PDF JavaScript execution is disallowed), `cmaps/`, `iccs/`, `wasm/`, `standard_fonts/`, source maps, and `@napi-rs/canvas`.
- Isolation: Loaded lazily on demand only by `src/pdf/extractPdf.web.ts` — 0 bytes enter Android/iOS bundles or the initial web bundle.
