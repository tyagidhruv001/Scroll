import { shareQuoteText } from './shareQuote';

/**
 * Native fallback until file-share sheet export is wired during mobile pass.
 */
export async function exportMarkdownFile(markdown: string, _fileName: string): Promise<string> {
  return shareQuoteText(markdown, 'Scroll Highlights & Notes');
}
