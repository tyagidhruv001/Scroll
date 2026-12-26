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

export interface HeadingBlock {
  type: 'heading';
  text: string;
  level: 1 | 2 | 3;
  isChapter: boolean;
  fontSize: number;
  blockIndex: number;
}

export interface ParagraphBlock {
  type: 'paragraph';
  text: string;
  blockIndex: number;
}

export interface ListBlock {
  type: 'list';
  ordered: boolean;
  items: string[];
  blockIndex: number;
}

export interface QuoteBlock {
  type: 'quote';
  text: string;
  blockIndex: number;
}

export interface TableBlock {
  type: 'table';
  rows: string[];
  blockIndex: number;
}

export interface ImageBlock {
  type: 'image';
  uri: string;
  blockIndex: number;
}

export interface EquationBlock {
  type: 'equation';
  text: string;
  blockIndex: number;
}

export interface TocBlock {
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
