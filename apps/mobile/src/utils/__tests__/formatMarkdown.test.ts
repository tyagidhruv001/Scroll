import { describe, expect, it } from 'vitest';
import { formatSavedMarkdown } from '../formatMarkdown';

describe('formatSavedMarkdown', () => {
  it('groups entries by document, orders by slide index, and formats quotes/notes', () => {
    const md = formatSavedMarkdown(
      [
        {
          docTitle: 'Attention\nPaper',
          sourcePageIndex: 13,
          slideIndex: 4,
          heading: 'Core Argument',
          quote: 'Line one.\nLine two.',
          note: 'Great framing.',
          tags: ['Saved', 'Note'],
        },
        {
          docTitle: 'Attention Paper',
          sourcePageIndex: 2,
          slideIndex: 1,
          heading: 'Opening Claim',
          quote: 'Read less, retain more.',
          tags: ['Liked'],
        },
      ],
      '2026-12-25',
    );

    expect(md).toContain('# Scroll Highlights & Notes');
    expect(md).toContain('Exported: 2026-12-25');
    expect(md).toContain('## Attention Paper');
    expect(md.indexOf('Opening Claim')).toBeLessThan(md.indexOf('Core Argument'));
    expect(md).toContain('> Line one.\n> Line two.');
    expect(md).toContain('**Note:** Great framing.');
    expect(md).toContain('_(Saved, Note)_');
  });

  it('handles empty exports gracefully', () => {
    expect(formatSavedMarkdown([], '2026-12-25')).toContain('No saved highlights or notes yet');
  });
});
