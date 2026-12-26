import type { DocumentMeta, Slide, SlideVariant } from '@scroll/contracts';

interface SeedCard {
  page: number;
  offset: number;
  chapterLabel: string;
  variant?: SlideVariant;
  label?: string;
  heading: string;
  body: string;
}

interface SeedDeckDef {
  id: string;
  title: string;
  fileName: string;
  shaChar: string;
  byteSize: number;
  pageCount: number;
  cards: readonly SeedCard[];
}

const SEED_DECKS: readonly SeedDeckDef[] = [
  {
    id: 'doc_sample_architecture_attention',
    title: 'The Architecture of Attention.pdf',
    fileName: 'The Architecture of Attention.pdf',
    shaChar: '1',
    byteSize: 284_200,
    pageCount: 34,
    cards: [
      {
        page: 13,
        offset: 0,
        chapterLabel: 'Ch. 03 · Deep Reading',
        heading: 'Why linear pages hide the core argument',
        body:
          'Academic and technical PDFs are typeset for A4 print, not handheld screens. When readers pinch and pan across dense two-column layouts, working memory is spent on spatial navigation rather than comprehension.\n\nVertical reflow restores a natural single-column rhythm and keeps every word of the author’s argument front and center without losing paragraph boundaries or citations.',
      },
      {
        page: 15,
        offset: 1,
        chapterLabel: 'Ch. 03 · Deep Reading',
        heading: 'The hidden cost of context switching',
        body:
          'Empirical eye-tracking studies show that readers lose measurable retention when forced to jump between figures on one page and their captions two pages later.\n\nContinuous vertical slides eliminate arbitrary PDF page breaks while binding every block back to its originating source page anchor.',
      },
      {
        page: 17,
        offset: 0,
        chapterLabel: 'Ch. 04 · Monochrome Focus',
        variant: 'chapter',
        label: '04',
        heading: 'Designing monochrome focus',
        body:
          'Pure paper-and-ink interfaces keep reading calm across long sessions. Hierarchy emerges from serif display scale, crisp hairlines, generous margins, and subtle neutral container steps rather than saturated badges or gradients.',
      },
      {
        page: 19,
        offset: 0,
        chapterLabel: 'Ch. 04 · Monochrome Focus',
        heading: 'Column-aware reading order',
        body:
          'When academic papers lay out two or three columns on a page, naive text extraction interleaves lines horizontally across gutters. Detecting vertical gutter bands before sorting top-to-bottom recovers exact paragraph sequences without manual fixes.\n\nTable of Contents and Index rows stay paired with their page numbers instead of splitting into separate columns.',
      },
      {
        page: 21,
        offset: 0,
        chapterLabel: 'Ch. 05 · Offline Trust',
        heading: 'Untrusted files stay local',
        body:
          'PDFs are complex container formats that historically harbor JavaScript, dynamic forms, and external URI triggers. Treating every file as untrusted input at import time ensures fast, private, offline reading with zero background uploads.',
      },
      {
        page: 24,
        offset: 0,
        chapterLabel: 'Ch. 05 · Offline Trust',
        heading: 'Exact source page anchors',
        body:
          'Reflowing text for different screen widths or font sizes never breaks citation fidelity. Each slide retains its immutable anchor to the originating PDF page, letting readers cross-check equations, charts, and footnotes in a single tap.',
      },
    ],
  },
  {
    id: 'doc_sample_fast_software',
    title: 'Designing Fast Software.pdf',
    fileName: 'Designing Fast Software.pdf',
    shaChar: '2',
    byteSize: 164_600,
    pageCount: 22,
    cards: [
      {
        page: 0,
        offset: 0,
        chapterLabel: 'Ch. 01 · Frame Budgets',
        heading: 'Respect the 16.6 ms scroll budget',
        body:
          'Fluid vertical feeds do not rely on heavy animation frameworks — they rely on removing work from the critical path. Precomputed item heights, memoized cards, and zero per-frame layout animations turn ordinary lists into silky native experiences.',
      },
      {
        page: 4,
        offset: 0,
        chapterLabel: 'Ch. 01 · Frame Budgets',
        heading: 'Virtualize with fixed heights',
        body:
          'In our 500-slide Android 13 benchmark, virtualized FlatList hit 0.00% UI jank, 15 ms p99 frame times, and 19.3 ms tail append — over 40× faster than eager child reconciliation while using 57 MB less RAM.',
      },
      {
        page: 8,
        offset: 0,
        chapterLabel: 'Ch. 02 · Memory',
        heading: 'Zero base64 over the JS bridge',
        body:
          'Encoding megabyte PDF page bitmaps as base64 strings triples memory pressure and stalls JS garbage collection. Writing images to cache files keeps Hermes memory flat even across hundreds of mixed slides.',
      },
      {
        page: 12,
        offset: 0,
        chapterLabel: 'Ch. 02 · Memory',
        heading: 'Debounce persistence writes',
        body:
          'Persisting progress on every pixel of drag creates unnecessary disk thrash. A 200 ms settle debounce keeps local state exact across app restarts while preserving butter-smooth gesture handling.',
      },
    ],
  },
  {
    id: 'doc_sample_deep_focus',
    title: 'Deep Focus Field Notes.pdf',
    fileName: 'Deep Focus Field Notes.pdf',
    shaChar: '3',
    byteSize: 92_400,
    pageCount: 16,
    cards: [
      {
        page: 1,
        offset: 0,
        chapterLabel: 'Ch. 01 · Recall',
        heading: 'Ten cards remembered beat forty tabs skimmed',
        body:
          'Modern readers rarely get uninterrupted two-hour blocks. Structuring dense books and papers into full, uninterrupted vertical slides turns five-minute waits into high-retention reading sessions without cutting a single sentence.',
      },
      {
        page: 6,
        offset: 0,
        chapterLabel: 'Ch. 02 · Synthesis',
        heading: 'Write one line per insight',
        body:
          'Reviewing highlighted quotes feels productive, yet paraphrasing a core claim forces your brain to test whether you truly grasped the mechanism. Keep notes short enough to reread in three seconds.',
      },
      {
        page: 11,
        offset: 0,
        chapterLabel: 'Ch. 02 · Synthesis',
        heading: 'Build a daily reading streak',
        body:
          'Small targets eliminate friction on busy days and keep momentum alive across weeks. Set a modest daily goal — 10, 25, or 50 slides — and review your Saved tab weekly.',
      },
    ],
  },
];

export function buildSampleLibrary(nowIso = new Date().toISOString()): {
  doc: DocumentMeta;
  slides: Slide[];
}[] {
  return SEED_DECKS.map((def, deckIdx) => {
    const updatedAt = new Date(Date.parse(nowIso) - deckIdx * 60_000).toISOString();

    const slides: Slide[] = def.cards.map((card, index) => ({
      id: `${def.id}:${index}`,
      kind: 'text',
      variant: card.variant ?? 'standard',
      label: card.label,
      chapterLabel: card.chapterLabel,
      heading: card.heading,
      body: card.body,
      anchor: {
        documentId: def.id,
        sourcePageIndex: card.page,
        blockOffset: card.offset,
      },
    }));

    const doc: DocumentMeta = {
      id: def.id,
      title: def.title,
      fileName: def.fileName,
      sha256: def.shaChar.repeat(64),
      byteSize: def.byteSize,
      pageCount: def.pageCount,
      slideCount: slides.length,
      status: 'ready',
      lastSlideIndex: 0,
      lastSourcePageIndex: 0,
      createdAt: updatedAt,
      updatedAt,
      deletedAt: null,
    };

    return { doc, slides };
  });
}

export function buildSampleDeck(nowIso = new Date().toISOString()): {
  doc: DocumentMeta;
  slides: Slide[];
} {
  return buildSampleLibrary(nowIso)[0]!;
}
