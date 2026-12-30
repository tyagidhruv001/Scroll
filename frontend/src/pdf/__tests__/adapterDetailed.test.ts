import { describe, expect, it } from 'vitest';
import { convertPdfJsTextContentToPageDetailed } from '../pdfjsAdapter';

describe('convertPdfJsTextContentToPageDetailed', () => {
  it('surfaces truncationKind and removed standalone page markers for audit', () => {
    const res = convertPdfJsTextContentToPageDetailed({
      pageIndex: 0,
      pageWidth: 600,
      pageHeight: 800,
      viewportTransform: [1, 0, 0, -1, 0, 800],
      maxTextItems: 2,
      textContent: {
        items: [
          { str: 'Page 1 of 5', transform: [10, 0, 0, 10, 260, 25], width: 60, height: 10 },
          { str: 'Main body', transform: [12, 0, 0, 12, 40, 600], width: 80, height: 12 },
          { str: 'Dropped item', transform: [12, 0, 0, 12, 40, 580], width: 80, height: 12 },
        ],
      },
    });
    expect(res.truncatedKind).toBe('text-items');
    expect(res.removedPageMarkers).toEqual(['Page 1 of 5']);
    expect(res.page.blocks.map((b) => b.text)).toEqual(['Main body']);
  });
});
