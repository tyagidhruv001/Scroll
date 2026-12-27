import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Generates deterministic, copyright-free synthetic PDF fixtures in `fixtures/pdf-corpus/`
 * (PDF binaries are gitignored). Zero external dependencies.
 */
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(scriptDir, '../../../fixtures/pdf-corpus');

function pdfEscape(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(pages, extraCatalog = '') {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];

  for (const page of pages) {
    const ops = page.items
      .map(
        (it) =>
          `BT /F1 ${it.size ?? 12} Tf 1 0 0 1 ${it.x} ${it.y} Tm (${pdfEscape(it.text)}) Tj ET`,
      )
      .join('\n');
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(ops, 'utf8')} >>\nstream\n${ops}\nendstream`,
    );
    const w = page.width ?? 612;
    const h = page.height ?? 792;
    const rotate = page.rotate ? ` /Rotate ${page.rotate}` : '';
    const cropBox = page.cropBox ? ` /CropBox [${page.cropBox.join(' ')}]` : '';
    const pageId = addObj(
      `<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 ${w} ${h}]${cropBox}${rotate} /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  const pagesId = addObj(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  for (const pid of pageIds) {
    objects[pid - 1] = objects[pid - 1].replace('PAGES_REF', `${pagesId} 0 R`);
  }

  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R${extraCatalog} >>`);

  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'binary');
}

fs.mkdirSync(outDir, { recursive: true });

const fixtures = [
  {
    name: '01-textbook.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 50, y: 740, size: 20, text: 'Chapter 1: Foundations' },
          { x: 50, y: 700, size: 12, text: 'Local-first reading prioritizes reliability and offline access.' },
          { x: 50, y: 680, size: 12, text: 'Structured blocks preserve headings, lists, and tables.' },
          { x: 50, y: 40, size: 9, text: 'Scroll Synthetic Textbook' },
        ],
      },
      {
        items: [
          { x: 50, y: 740, size: 12, text: 'Second page continues cleanly with running footer.' },
          { x: 50, y: 40, size: 9, text: 'Scroll Synthetic Textbook' },
        ],
      },
    ]),
  },
  {
    name: '02-two-column-paper.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 50, y: 740, size: 18, text: 'Two-Column Systems Study' },
          { x: 50, y: 690, size: 11, text: 'Left column paragraph one.' },
          { x: 50, y: 670, size: 11, text: 'Left column paragraph two.' },
          { x: 320, y: 690, size: 11, text: 'Right column paragraph one.' },
          { x: 320, y: 670, size: 11, text: 'Right column paragraph two.' },
        ],
      },
    ]),
  },
  {
    name: '03-three-column-newspaper.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 40, y: 740, size: 22, text: 'Daily Synthetic Gazette' },
          { x: 40, y: 690, size: 10, text: 'Column A lead sentence.' },
          { x: 220, y: 690, size: 10, text: 'Column B analysis block.' },
          { x: 400, y: 690, size: 10, text: 'Column C brief note.' },
        ],
      },
    ]),
  },
  {
    name: '04-table-heavy.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 50, y: 720, size: 11, text: 'Metric' },
          { x: 220, y: 720, size: 11, text: 'Baseline' },
          { x: 360, y: 720, size: 11, text: 'Hardened' },
          { x: 50, y: 696, size: 11, text: 'Latency' },
          { x: 220, y: 696, size: 11, text: '42 ms' },
          { x: 360, y: 696, size: 11, text: '18 ms' },
          { x: 50, y: 672, size: 11, text: 'Memory' },
          { x: 220, y: 672, size: 11, text: '96 MB' },
          { x: 360, y: 672, size: 11, text: '38 MB' },
        ],
      },
    ]),
  },
  {
    name: '05-math-equations.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 50, y: 720, size: 16, text: 'Energy and Error Bounds' },
          { x: 50, y: 680, size: 12, text: 'E = mc^2' },
          { x: 50, y: 650, size: 12, text: 'f(x) = a*x^2 + b*x + c' },
        ],
      },
    ]),
  },
  {
    name: '06-landscape-rotated-crop.pdf',
    buf: buildPdf([
      { width: 792, height: 612, items: [{ x: 60, y: 540, size: 14, text: 'Landscape page sample' }] },
      { width: 612, height: 792, rotate: 90, items: [{ x: 60, y: 700, size: 14, text: 'Rotated 90 degree page' }] },
      { width: 612, height: 792, cropBox: [36, 36, 576, 756], items: [{ x: 72, y: 700, size: 14, text: 'CropBox inset page' }] },
    ]),
  },
  {
    name: '07-scanned-blank.pdf',
    buf: buildPdf([{ items: [] }]),
  },
  {
    name: '08-pathological-text-flood.pdf',
    buf: buildPdf([
      {
        items: Array.from({ length: 1500 }, (_, i) => ({
          x: 40 + (i % 10) * 50,
          y: 760 - Math.floor(i / 10) * 5,
          size: 8,
          text: `G${i}`,
        })),
      },
    ]),
  },
  {
    name: '09-security-js-action.pdf',
    buf: buildPdf(
      [{ items: [{ x: 50, y: 720, size: 12, text: 'Adversarial JS open action must never execute.' }] }],
      ' /OpenAction << /S /JavaScript /JS (app.alert(1)) >>',
    ),
  },
  {
    name: '10-truncated-corrupt.pdf',
    buf: Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog', 'utf8'),
  },
  {
    name: '11-spoofed-header.pdf',
    buf: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
];

// Additional fixtures (12–17) for expanded regression coverage.
fixtures.push(
  {
    name: '12-multilingual-latin.pdf',
    buf: buildPdf([
      {
        items: [
          { x: 50, y: 740, size: 16, text: 'Multilingual Text Sample' },
          { x: 50, y: 700, size: 12, text: 'Cafe, resume, naive, uber, Espanol, Francais, Deutsch.' },
          { x: 50, y: 676, size: 12, text: 'Numbers: 12.34, 56%, 2026-12-27.' },
        ],
      },
    ]),
  },
  {
    name: '13-encrypted-stub.pdf',
    buf: Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Standard /V 2 /R 3 /Length 128 /O <00> /U <00> /P -4 >>\nendobj\ntrailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R >>\nstartxref\n0\n%%EOF\n',
      'utf8',
    ),
  },
  {
    name: '14-annotated-uri-action.pdf',
    buf: (() => {
      const base = buildPdf([
        {
          items: [
            { x: 50, y: 720, size: 12, text: 'Page with external URI annotation (must never auto-fetch).' },
          ],
        },
      ]).toString('binary');
      // Embed an explicit URI annotation dictionary inside the sample catalog fixture stream marker.
      return Buffer.from(
        base.replace(
          '/Type /Catalog',
          '/Annots [<< /Type /Annot /Subtype /Link /Rect [50 710 300 730] /A << /S /URI /URI (https://blocked.example/pixel) >> >>] /Type /Catalog',
        ),
        'binary',
      );
    })(),
  },
  {
    name: '15-unusual-fonts.pdf',
    buf: Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>\nendobj\n6 0 obj\n<< /Length 98 >>\nstream\nBT /F1 18 Tf 1 0 0 1 50 720 Tm (Monospace Title) Tj /F2 12 Tf 1 0 0 1 50 690 Tm (Italic body line.) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n',
      'utf8',
    ),
  },
  {
    name: '16-image-xobject.pdf',
    buf: Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im0 5 0 R >> >> /Contents 6 0 R >>\nendobj\n4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n5 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n\x00\x00\x00\xff\xff\xff\xff\xff\xff\x00\x00\x00\nendstream\nendobj\n6 0 obj\n<< /Length 84 >>\nstream\nq 100 0 0 100 50 560 cm /Im0 Do Q BT /F1 11 Tf 1 0 0 1 50 540 Tm (Figure 1: 2x2 synthetic raster.) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n',
      'binary',
    ),
  },
  {
    name: '17-large-220-pages.pdf',
    buf: buildPdf(
      Array.from({ length: 220 }, (_, i) => ({
        items: [
          { x: 50, y: 740, size: 12, text: `Synthetic large doc page ${i + 1} of 220.` },
          { x: 50, y: 716, size: 11, text: 'Verifies maxPages 200 processing cap and truncation reporting.' },
        ],
      })),
    ),
  },
);

for (const fx of fixtures) {
  fs.writeFileSync(path.join(outDir, fx.name), fx.buf);
}
console.log(`Generated ${fixtures.length} synthetic PDF fixtures in ${outDir}`);
