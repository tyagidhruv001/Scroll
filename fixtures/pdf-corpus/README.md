# PDF Regression Corpus

Do **not** commit copyrighted, private, or large PDF binaries to git.
`.gitignore` excludes `fixtures/pdf-corpus/*.pdf`.

## Generate Deterministic Synthetic Corpus

```powershell
node apps/mobile/scripts/generate-pdf-corpus.mjs
```

Generates 17 self-contained, zero-dependency synthetic fixtures covering:
1. `01-textbook.pdf` — Multi-page chapter + running footer.
2. `02-two-column-paper.pdf` — 2-column academic reading order.
3. `03-three-column-newspaper.pdf` — 3-column layout.
4. `04-table-heavy.pdf` — Geometric metric table.
5. `05-math-equations.pdf` — Standalone equations.
6. `06-landscape-rotated-crop.pdf` — Landscape, `/Rotate 90`, and `/CropBox` inset pages.
7. `07-scanned-blank.pdf` — Zero selectable text (expected clean `NO_TEXT` failure).
8. `08-pathological-text-flood.pdf` — 1,500 short text items stress fixture.
9. `09-security-js-action.pdf` — `/OpenAction /JavaScript` (must never execute).
10. `10-truncated-corrupt.pdf` — Truncated/malformed PDF recovery.
11. `11-spoofed-header.pdf` — PNG magic bytes disguised as `.pdf` (must reject on signature check).
12. `12-multilingual-latin.pdf` — Multi-language Latin sample text.
13. `13-encrypted-stub.pdf` — `/Encrypt` dictionary stub (password rejection path).
14. `14-annotated-uri-action.pdf` — External URI link annotation (must never auto-fetch).
15. `15-unusual-fonts.pdf` — `/Courier-Bold` + `/Times-Italic` mixed font sizing.
16. `16-image-xobject.pdf` — Embedded 2×2 RGB XObject raster image + caption.
17. `17-large-220-pages.pdf` — 220-page PDF verifying `maxPages: 200` truncation cap.
