/**
 * AI answers come back in markdown; the bubble and card show plain text. Code keeps its content,
 * emphasis and links keep their words, list items get a dot.
 */
export function plainText(md: string): string {
  const out: string[] = []
  let inFence = false
  for (const raw of md.split('\n')) {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      out.push(raw)
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) continue // --- rule
    const line = raw
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/~~(.+?)~~/g, '$1')
      // single * or _ only around words, not inside snake_case or "2 * 3"
      .replace(/(^|[^\w*])\*(?!\s)([^*]+?)(?<!\s)\*(?![\w*])/g, '$1$2')
      .replace(/(^|[^\w])_(?!\s)([^_]+?)(?<!\s)_(?!\w)/g, '$1$2')
    out.push(line)
  }
  return out.join('\n')
}
