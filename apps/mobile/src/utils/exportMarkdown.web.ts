/**
 * Web-only local Markdown download (zero network/server upload).
 */
export async function exportMarkdownFile(markdown: string, fileName: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return 'Export unavailable';
  }
  const safeName = fileName.replace(/[^\w.\-]+/g, '_');
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName.endsWith('.md') ? safeName : `${safeName}.md`;
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
    return `Exported ${link.download}`;
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
