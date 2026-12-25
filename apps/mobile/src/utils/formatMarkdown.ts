export interface MarkdownExportEntry {
  docTitle: string;
  sourcePageIndex: number;
  slideIndex: number;
  heading: string;
  quote?: string;
  note?: string;
  tags: readonly ('Saved' | 'Liked' | 'Note')[];
}

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function blockquote(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

/**
 * Formats saved bookmarks, likes, and notes into portable, offline Markdown
 * grouped by document title and ordered by slide index.
 */
export function formatSavedMarkdown(
  entries: readonly MarkdownExportEntry[],
  dateIso: string = new Date().toISOString().slice(0, 10),
): string {
  const lines: string[] = [
    '# Scroll Highlights & Notes',
    '',
    `Exported: ${dateIso}`,
    '',
  ];

  if (entries.length === 0) {
    lines.push('_No saved highlights or notes yet._', '');
    return lines.join('\n');
  }

  const grouped = new Map<string, MarkdownExportEntry[]>();
  for (const entry of entries) {
    const key = singleLine(entry.docTitle) || 'Document';
    let list = grouped.get(key);
    if (!list) {
      list = [];
      grouped.set(key, list);
    }
    list.push(entry);
  }

  for (const [docTitle, items] of grouped.entries()) {
    lines.push(`## ${docTitle}`, '');
    const sorted = [...items].sort((a, b) => a.slideIndex - b.slideIndex);
    for (const item of sorted) {
      const badge = item.tags.length > 0 ? ` _(${item.tags.join(', ')})_` : '';
      const heading = singleLine(item.heading) || `Slide ${item.slideIndex + 1}`;
      lines.push(`### P. ${item.sourcePageIndex + 1} · ${heading}${badge}`, '');
      if (item.quote && item.quote.trim().length > 0) {
        lines.push(blockquote(item.quote), '');
      }
      if (item.note && item.note.trim().length > 0) {
        lines.push(`**Note:** ${item.note.trim()}`, '');
      }
    }
  }

  return lines.join('\n');
}
