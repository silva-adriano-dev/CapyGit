const TOKEN = /(<span[^>]*>)|(<\/span>)|([^<]+)/g;

/**
 * Divide o HTML do highlight.js em linhas, fechando e reabrindo os `<span>` que atravessam
 * a quebra de linha (comentários e strings de várias linhas), para cada linha ser HTML válido.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = '';
  for (const [, openTag, closeTag, text] of html.matchAll(TOKEN)) {
    if (openTag) {
      open.push(openTag);
      current += openTag;
    } else if (closeTag) {
      open.pop();
      current += closeTag;
    } else {
      const parts = text.split('\n');
      current += parts[0];
      for (const part of parts.slice(1)) {
        lines.push(current + '</span>'.repeat(open.length));
        current = open.join('') + part;
      }
    }
  }
  lines.push(current);
  return lines;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
