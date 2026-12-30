export interface RawTextBlock {
  text: string;
  /** Left edge in page coordinate units (origin top-left). */
  x: number;
  /** Top edge in page coordinate units (origin top-left). */
  y: number;
  width: number;
  height: number;
  fontSize: number;
  isBold?: boolean;
  isItalic?: boolean;
  /** True when line breaks are structurally meaningful (poetry, verse, lyrics, addresses, code). */
  preserveLineBreaks?: boolean;
}

export interface RawPageInput {
  /** Zero-based index in the source PDF. */
  pageIndex: number;
  width: number;
  height: number;
  blocks: readonly RawTextBlock[];
  /** Local file URIs only (base64 data URIs are ignored). */
  imageUris?: readonly string[];
}

export type ReelSlideKind = 'text' | 'image' | 'mixed';
export type ReelSlideVariant = 'standard' | 'chapter' | 'quote' | 'keypoint';

export interface BlockBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BlockSourceMeta {
  id?: string;
  sourcePage?: number;
  sourceBlockIndex?: number;
  bounds?: BlockBounds;
}

export interface TableRow {
  cells: string[];
}

export interface HeadingBlock extends BlockSourceMeta {
  type: 'heading';
  text: string;
  level: 1 | 2 | 3;
  isChapter: boolean;
  fontSize: number;
  blockIndex: number;
}

export interface ParagraphBlock extends BlockSourceMeta {
  type: 'paragraph';
  text: string;
  /** True when line breaks must be preserved rather than reflowed into prose. */
  preserveLineBreaks?: boolean;
  blockIndex: number;
}

export interface ListBlock extends BlockSourceMeta {
  type: 'list';
  ordered: boolean;
  items: string[];
  blockIndex: number;
}

export interface QuoteBlock extends BlockSourceMeta {
  type: 'quote';
  text: string;
  blockIndex: number;
}

export interface TableBlock extends BlockSourceMeta {
  type: 'table';
  /** Serialized text rows (kept for backwards compatibility and rendering). */
  rows: string[];
  /** Structured row/cell representation preserved prior to final rendering. */
  tableRows?: TableRow[];
  /** Explicit honesty flag: geometric/irregular PDF tables are marked `'low'` / `uncertain: true`. */
  tableConfidence?: 'high' | 'low';
  uncertain?: boolean;
  blockIndex: number;
}

export interface ImageBlock extends BlockSourceMeta {
  type: 'image';
  uri: string;
  caption?: string;
  blockIndex: number;
}

export interface EquationBlock extends BlockSourceMeta {
  type: 'equation';
  text: string;
  blockIndex: number;
}

export interface TocBlock extends BlockSourceMeta {
  type: 'toc';
  entries: string[];
  blockIndex: number;
}

export type ContentBlock =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | QuoteBlock
  | TableBlock
  | TocBlock
  | ImageBlock
  | EquationBlock;

export interface RemovedBoilerplateBlock {
  pageIndex: number;
  blockIndex: number;
  text: string;
  reason: string;
  score: number;
  y: number;
  height: number;
  fontSize: number;
}

export interface ReelSlideAnchor {
  documentId: string;
  sourcePageIndex: number;
  blockOffset: number;
}

export interface ReelSlideOutput {
  id: string;
  kind: ReelSlideKind;
  variant: ReelSlideVariant;
  label?: string;
  chapterLabel?: string;
  heading?: string;
  body: string;
  /** Structured blocks preserved alongside formatted `body` until final rendering. */
  blocks?: ContentBlock[];
  summary?: string;
  takeaway?: string;
  imageUri?: string;
  anchor: ReelSlideAnchor;
}

export interface ReflowOptions {
  documentId: string;
  maxCharsPerSlide?: number;
  stripHeadersFooters?: boolean;
  repairHyphenation?: boolean;
}
