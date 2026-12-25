# PDF Test Corpus (Placeholder)

Do **not** commit copyrighted, private, or large PDF binaries to git.
`.gitignore` excludes `fixtures/pdf-corpus/*.pdf`.

Planned categories for T3/T4 regression testing (untrusted input handling):
1. Clean single-column text PDF (standard reading order, anchor mapping).
2. Multi-column academic PDF (column sorting, hyphenation repair).
3. PDF with repeating running headers/footers and page numbers.
4. Scanned / image-heavy PDF (fallback rasterization, max bitmap caps).
5. Malformed / truncated / non-PDF (`%PDF-` magic byte rejection, parser error recovery).
6. Adversarial PDF containing JavaScript, XFA forms, and external URI actions (verify no execution).
7. Huge page / decompression-bomb stress PDF (max bitmap dimension cap + render timeout).
