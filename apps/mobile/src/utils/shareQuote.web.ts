export async function shareQuoteText(text: string): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'Copied quote';
    } catch {
      return 'Copy blocked';
    }
  }
  return 'Clipboard unavailable';
}
