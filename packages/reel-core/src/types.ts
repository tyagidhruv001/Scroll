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
  summary: string;
  body: string;
  takeaway: string;
  imageUri?: string;
  anchor: ReelSlideAnchor;
}

export interface ReflowOptions {
  documentId: string;
  maxCharsPerSlide?: number;
  maxSummaryChars?: number;
  stripHeadersFooters?: boolean;
  repairHyphenation?: boolean;
}
