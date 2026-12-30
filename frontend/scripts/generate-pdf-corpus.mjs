import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Generates deterministic, copyright-free synthetic PDF fixtures in `fixtures/pdf-corpus/`
 * (PDF binaries are gitignored). Zero external dependencies.
 */
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(scriptDir, '../../fixtures/pdf-corpus');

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


// Helper for valid-xref PDFs with arbitrary XObjects, vector paths, and optional Type3 ToUnicode fonts.
function buildRichPdf(pages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const italicFontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>');
  const pageIds = [];

  for (const page of pages) {
    const xObjRefs = [];
    if (Array.isArray(page.images)) {
      for (const img of page.images) {
        const colorspace = img.gray ? '/DeviceGray' : '/DeviceRGB';
        const data = Buffer.from(img.data);
        const imgId = addObj(
          `<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace ${colorspace} /BitsPerComponent 8 /Length ${data.length} >>\nstream\n${data.toString('binary')}\nendstream`,
        );
        xObjRefs.push(`/${img.name} ${imgId} 0 R`);
      }
    }

    const extraFonts = [];
    if (page.unicodeStrings && page.unicodeStrings.length > 0) {
      // Type3 font + valid UTF-16BE ToUnicode CMap (pure synthetic, zero embedded TTF required).
      const charProcId = addObj('<< /Length 17 >>\nstream\n500 0 0 0 400 700 d1\nendstream');
      const entries = page.unicodeStrings.map((entry) => {
        const hex = Buffer.from(entry.unicode, 'utf16le').swap16().toString('hex').toUpperCase();
        return `<${entry.code.toString(16).padStart(2, '0').toUpperCase()}> <${hex}>`;
      });
      const cmap = [
        '/CIDInit /ProcSet findresource begin',
        '12 dict begin',
        'begincmap',
        '/CIDSystemInfo << /Registry (Scroll) /Ordering (UCS) /Supplement 0 >> def',
        '/CMapName /Scroll-Unicode def',
        '/CMapType 2 def',
        '1 begincodespacerange',
        '<00> <FF>',
        'endcodespacerange',
        `${entries.length} beginbfchar`,
        ...entries,
        'endbfchar',
        'endcmap',
        'CMapName currentdict /CMap defineresource pop',
        'end',
        'end',
      ].join('\n');
      const cmapId = addObj(`<< /Length ${Buffer.byteLength(cmap, 'utf8')} >>\nstream\n${cmap}\nendstream`);
      const encDiffs = page.unicodeStrings.map((e) => `${e.code} /g${e.code}`).join(' ');
      const charProcs = page.unicodeStrings.map((e) => `/g${e.code} ${charProcId} 0 R`).join(' ');
      const widths = Array.from({ length: page.unicodeStrings.length }, () => 500).join(' ');
      const firstChar = Math.min(...page.unicodeStrings.map((e) => e.code));
      const lastChar = Math.max(...page.unicodeStrings.map((e) => e.code));
      const encId = addObj(`<< /Type /Encoding /Differences [${encDiffs}] >>`);
      const uFontId = addObj(
        `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 500 700] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar ${firstChar} /LastChar ${lastChar} /Widths [${widths}] /Encoding ${encId} 0 R /CharProcs << ${charProcs} >> /ToUnicode ${cmapId} 0 R >>`,
      );
      extraFonts.push(`/F2 ${uFontId} 0 R`);
    }

    const parts = [];
    if (page.rawOps) parts.push(page.rawOps);
    for (const it of page.items || []) {
      const fn = it.font || 'F1';
      if (it.hex) {
        parts.push(`BT /${fn} ${it.size ?? 12} Tf 1 0 0 1 ${it.x} ${it.y} Tm <${it.hex}> Tj ET`);
      } else {
        parts.push(`BT /${fn} ${it.size ?? 12} Tf 1 0 0 1 ${it.x} ${it.y} Tm (${pdfEscape(it.text)}) Tj ET`);
      }
    }
    const ops = parts.join('\n');
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(ops, 'binary')} >>\nstream\n${ops}\nendstream`,
    );
    const xObjDict = xObjRefs.length > 0 ? ` /XObject << ${xObjRefs.join(' ')} >>` : '';
    const fontDict = ['/F1 ' + fontId + ' 0 R', '/FB ' + boldFontId + ' 0 R', '/FI ' + italicFontId + ' 0 R', ...extraFonts].join(' ');
    const pageId = addObj(
      `<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 ${page.width ?? 612} ${page.height ?? 792}] /Resources << /Font << ${fontDict} >>${xObjDict} >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  const pagesId = addObj(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  for (const pid of pageIds) {
    objects[pid - 1] = objects[pid - 1].replace('PAGES_REF', `${pagesId} 0 R`);
  }
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(out, 'binary'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(out, 'binary');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'binary');
}

function makeRaster(w, h, gray, seed) {
  const channels = gray ? 1 : 3;
  const buf = Buffer.alloc(w * h * channels);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * channels;
      const v = (x * 7 + y * 13 + seed * 31) % 256;
      if (gray) {
        buf[idx] = v;
      } else {
        buf[idx] = v;
        buf[idx + 1] = (v + 85) % 256;
        buf[idx + 2] = (v + 170) % 256;
      }
    }
  }
  return buf;
}

// Realistic extended corpus (18–24) with valid xref tables.
fixtures.push(
  {
    name: '18-scanned-image-only.pdf',
    buf: buildRichPdf([
      {
        images: [{ name: 'Im0', w: 64, h: 64, gray: true, data: makeRaster(64, 64, true, 1) }],
        rawOps: 'q 540 0 0 700 36 46 cm /Im0 Do Q',
        items: [],
      },
    ]),
  },
  {
    name: '19-image-heavy-captions.pdf',
    buf: buildRichPdf([
      {
        images: [
          { name: 'Im0', w: 32, h: 32, gray: false, data: makeRaster(32, 32, false, 2) },
          { name: 'Im1', w: 32, h: 32, gray: false, data: makeRaster(32, 32, false, 3) },
          { name: 'Im2', w: 32, h: 32, gray: false, data: makeRaster(32, 32, false, 4) },
          { name: 'Im3', w: 32, h: 32, gray: false, data: makeRaster(32, 32, false, 5) },
        ],
        rawOps: [
          'q 220 0 0 180 50 560 cm /Im0 Do Q',
          'q 220 0 0 180 320 560 cm /Im1 Do Q',
          'q 220 0 0 180 50 300 cm /Im2 Do Q',
          'q 220 0 0 180 320 300 cm /Im3 Do Q',
        ].join('\n'),
        items: [
          { x: 50, y: 760, size: 16, text: 'Image-Heavy Report Sample' },
          { x: 50, y: 540, size: 10, text: 'Figure 1: Synthetic thermal raster map.' },
          { x: 320, y: 540, size: 10, text: 'Figure 2: Synthetic elevation tile.' },
          { x: 50, y: 280, size: 10, text: 'Figure 3: Synthetic spectrum chart.' },
          { x: 320, y: 280, size: 10, text: 'Figure 4: Synthetic calibration plate.' },
        ],
      },
    ]),
  },
  {
    name: '20-complex-merged-table.pdf',
    buf: buildRichPdf([
      {
        rawOps: '0.5 w 50 610 490 120 re S 50 700 m 540 700 l S 50 670 m 540 670 l S 50 640 m 540 640 l S 210 610 m 210 700 l S 375 610 m 375 700 l S',
        items: [
          { x: 185, y: 711, size: 12, text: 'Quarterly Reliability Summary (Merged Header)' },
          { x: 60, y: 681, size: 10, text: 'Subsystem' },
          { x: 220, y: 681, size: 10, text: 'P95 Latency' },
          { x: 385, y: 681, size: 10, text: 'Error Rate' },
          { x: 60, y: 651, size: 10, text: 'PDF Worker' },
          { x: 220, y: 651, size: 10, text: '112 ms' },
          { x: 385, y: 651, size: 10, text: '0.0%' },
          { x: 60, y: 621, size: 10, text: 'IndexedDB Store' },
          { x: 220, y: 621, size: 10, text: '9 ms' },
          { x: 385, y: 621, size: 10, text: '0.0%' },
        ],
      },
    ]),
  },
  {
    name: '21-footnotes-and-references.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 740, size: 18, text: 'Local Storage Architecture Notes' },
          { x: 50, y: 700, size: 11, text: 'Scroll keeps user PDFs strictly inside browser storage [1].' },
          { x: 50, y: 680, size: 11, text: 'Transactional leases prevent cross-tab races during import [2].' },
          { x: 50, y: 630, size: 13, text: 'References' },
          { x: 50, y: 608, size: 10, text: '[1] W3C Indexed Database API 3.0 Specification.' },
          { x: 50, y: 590, size: 10, text: '[2] W3C Web Locks API Living Standard.' },
          { x: 50, y: 74, size: 9, text: '1. Tested against Chromium 159 without external CDN calls.' },
          { x: 50, y: 58, size: 9, text: '2. Fencing tokens guard against expired lease publication.' },
        ],
        rawOps: '0.5 w 50 88 m 260 88 l S',
      },
    ]),
  },
  {
    name: '22-mixed-layout-multi-band.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 748, size: 20, text: 'Mixed Multi-Band Research Article Header Spanning Full Width' },
          { x: 50, y: 696, size: 11, text: 'Upper left column opening sentence.' },
          { x: 50, y: 678, size: 11, text: 'Upper left column second sentence.' },
          { x: 320, y: 696, size: 11, text: 'Upper right column opening sentence.' },
          { x: 320, y: 678, size: 11, text: 'Upper right column second sentence.' },
          { x: 50, y: 620, size: 14, text: 'Full-Width Mid-Page Key Finding Banner Spanning Across Columns' },
          { x: 50, y: 568, size: 11, text: 'Lower left conclusion detail line.' },
          { x: 320, y: 568, size: 11, text: 'Lower right conclusion detail line.' },
        ],
      },
    ]),
  },
  {
    name: '23-unicode-multilingual-cmap.pdf',
    buf: buildRichPdf([
      {
        unicodeStrings: [
          { code: 1, unicode: 'مرحبا بالعالم' },
          { code: 2, unicode: 'नमस्ते दुनिया' },
          { code: 3, unicode: '日本語と中文テスト' },
          { code: 4, unicode: '∑ ∫ √ ≤ ∞' },
        ],
        items: [
          { x: 50, y: 740, size: 16, text: 'Unicode Multilingual ToUnicode CMap Fixture' },
          { x: 50, y: 700, size: 12, font: 'F2', hex: '01' },
          { x: 50, y: 672, size: 12, font: 'F2', hex: '02' },
          { x: 50, y: 644, size: 12, font: 'F2', hex: '03' },
          { x: 50, y: 616, size: 12, font: 'F2', hex: '04' },
        ],
      },
    ]),
  },
  {
    name: '24-large-images-multipage.pdf',
    buf: buildRichPdf(
      Array.from({ length: 20 }, (_, i) => ({
        images: [{ name: 'Im0', w: 16, h: 16, gray: false, data: makeRaster(16, 16, false, i + 10) }],
        rawOps: 'q 120 0 0 90 50 560 cm /Im0 Do Q',
        items: [
          { x: 50, y: 740, size: 14, text: `Section ${i + 1}: Field Survey Observation` },
          { x: 50, y: 700, size: 11, text: `Distinct narrative paragraph number ${i + 1} describing unique sample measurements taken on station alpha-${i + 1}.` },
          { x: 50, y: 538, size: 10, text: `Figure ${i + 1}: Raster snapshot for station alpha-${i + 1}.` },
        ],
      })),
    ),
  },
);

// Condition-coverage fixtures (25–31): poetry, inline styles, double-spaced prose,
// cover-page median stability, dialogue vs math bars, ligatures/years, RTL multi-run Arabic.
fixtures.push(
  {
    name: '25-poetry-verse-stanzas.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 740, size: 22, font: 'FB', text: 'The Breaker of Insignificance' },
          { x: 50, y: 690, size: 12, text: 'Filth has laid siege over the bank of brisk waters,' },
          { x: 50, y: 672, size: 12, text: 'The hour of emergence is upon now!' },
          { x: 50, y: 654, size: 12, text: 'The swamp is rotten and red with slaughters,' },
          { x: 50, y: 636, size: 12, text: 'Hurry, to the fury one must call now!' },
          { x: 50, y: 602, size: 12, text: 'Fury, O Fury, arise from the slumber!' },
          { x: 50, y: 584, size: 12, text: 'Like a lotus in mud, bloom and blow in wonder!' },
          { x: 50, y: 566, size: 12, text: 'Obliterate the sins, make virtues anew,' },
          { x: 50, y: 548, size: 12, text: 'Slay the musk with flame and thunder!' },
          { x: 50, y: 490, size: 20, font: 'FB', text: 'Melancholic Mist' },
          { x: 50, y: 446, size: 12, text: 'What to cling on,' },
          { x: 50, y: 428, size: 12, text: 'To ignite a flame?' },
          { x: 50, y: 410, size: 12, text: 'Doable or undoable,' },
          { x: 50, y: 392, size: 12, text: 'My hopes flow to you.' },
        ],
      },
    ]),
  },
  {
    name: '26-inline-styles-superscript.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 740, size: 18, font: 'FB', text: 'Inline Typography Sample' },
          { x: 50, y: 700, size: 12, font: 'F1', text: 'The ' },
          { x: 75, y: 700, size: 12, font: 'FB', text: 'attention' },
          { x: 128, y: 704, size: 8, font: 'F1', text: '[1]' },
          { x: 140, y: 700, size: 12, font: 'F1', text: ' mechanism ' },
          { x: 208, y: 700, size: 12, font: 'FI', text: 'scales' },
          { x: 245, y: 700, size: 12, font: 'F1', text: ' cleanly across long books.' },
        ],
      },
    ]),
  },
  {
    name: '27-double-spaced-prose.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 720, size: 12, text: 'First line of a double-spaced academic paragraph that explains how' },
          { x: 50, y: 696, size: 12, text: 'relative line leading prevents paragraphs from breaking into fragments' },
          { x: 50, y: 672, size: 12, text: 'while preserving genuine blank-line boundaries between distinct ideas' },
          { x: 50, y: 648, size: 12, text: 'across long-form essays and university papers.' },
          { x: 50, y: 600, size: 12, text: 'Second paragraph begins cleanly after a real blank line separator.' },
        ],
      },
    ]),
  },
  {
    name: '28-cover-page-and-headers.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 770, size: 9, text: 'Annual Systems Journal - 1' },
          { x: 70, y: 500, size: 32, font: 'FB', text: 'Collected Field Notes' },
          { x: 140, y: 440, size: 22, text: 'Volume Four' },
        ],
      },
      ...[2, 3, 4].map((p) => ({
        items: [
          { x: 50, y: 770, size: 9, text: `Annual Systems Journal - ${p}` },
          { x: 50, y: 720, size: 15, font: 'FB', text: 'Key Concept Review' },
          { x: 50, y: 680, size: 11, text: `Unique narrative prose on page ${p} verifying cover page immunity.` },
          { x: 50, y: 656, size: 11, text: `Supporting sentence on page ${p} keeps median font accurate.` },
          { x: 50, y: 632, size: 11, text: `Final sentence on page ${p} stays intact without noise.` },
        ],
      })),
    ]),
  },
  {
    name: '29-fiction-dialogue-and-math-bars.pdf',
    buf: buildRichPdf([
      {
        items: [
          { x: 50, y: 730, size: 12, text: '"Where are you going this late?" she asked quietly.' },
          { x: 50, y: 696, size: 12, text: '|x + y| <= |x| + |y|' },
          { x: 50, y: 660, size: 11, font: 'FB', text: 'Metric' },
          { x: 300, y: 660, size: 11, font: 'FB', text: 'Count' },
          { x: 50, y: 640, size: 11, text: 'Alpha' },
          { x: 322, y: 640, size: 11, text: '9' },
          { x: 50, y: 620, size: 11, text: 'Beta' },
          { x: 298, y: 620, size: 11, text: '12,480' },
        ],
      },
    ]),
  },
  {
    name: '30-ligatures-and-unicode-hyphens.pdf',
    buf: buildRichPdf([
      {
        unicodeStrings: [
          { code: 1, unicode: 'ﬁle ﬂow ﬀects' },
        ],
        items: [
          { x: 50, y: 740, size: 16, font: 'FB', text: 'Ligatures and Hyphenation' },
          { x: 50, y: 700, size: 12, font: 'F2', hex: '01' },
          { x: 50, y: 660, size: 12, text: 'The archi-' },
          { x: 50, y: 644, size: 12, text: 'tecture preserves compounds like well-known.' },
          { x: 270, y: 36, size: 12, text: '2024' },
        ],
      },
    ]),
  },
  {
    name: '31-rtl-multirun-arabic.pdf',
    buf: buildRichPdf([
      {
        unicodeStrings: [
          { code: 1, unicode: 'مرحبا' },
          { code: 2, unicode: 'بالعالم' },
          { code: 3, unicode: 'اليوم' },
        ],
        items: [
          { x: 50, y: 740, size: 14, font: 'FB', text: 'RTL Multi-Run Ordering Fixture' },
          { x: 240, y: 690, size: 12, font: 'F2', hex: '03' },
          { x: 250, y: 690, size: 12, font: 'F2', hex: '02' },
          { x: 260, y: 690, size: 12, font: 'F2', hex: '01' },
        ],
      },
    ]),
  },
);

for (const fx of fixtures) {
  fs.writeFileSync(path.join(outDir, fx.name), fx.buf);
}
console.log(`Generated ${fixtures.length} synthetic PDF fixtures in ${outDir}`);
