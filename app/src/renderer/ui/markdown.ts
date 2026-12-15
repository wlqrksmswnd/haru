export type Inline = { t: 'text' | 'bold' | 'code'; s: string } | { t: 'link'; s: string; href: string }
export type Block =
  | { t: 'p'; inl: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  /** start: only when it is not 1. */
  | { t: 'ol'; items: Inline[][]; start?: number }
  | { t: 'code'; s: string }

/** The address when it is a web page; anything else is never a link. */
export function safeHref(href: string): string | null {
  if (!/^https?:\/\//i.test(href)) return null
  return URL.canParse(href) ? href : null
}

const INLINE =
  /\*\*(?=\S)(.+?)(?<=\S)\*\*|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])/gi

function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  const plain = (s: string): void => void (s && out.push({ t: 'text', s }))
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const [all, bold, code, label, target, bare] = m
    const href = target ?? bare
    if (href !== undefined && safeHref(href) === null) continue
    plain(text.slice(last, m.index))
    if (bold !== undefined) out.push({ t: 'bold', s: bold })
    else if (code !== undefined) out.push({ t: 'code', s: code })
    else out.push({ t: 'link', s: label ?? href, href })
    last = m.index + all.length
  }
  plain(text.slice(last))
  return out
}

/**
 * The little markdown an answer may have: paragraphs, lists, bold, code and web links. Everything
 * else (html, tables, pictures) stays the text it is.
 */
export function parseMarkdown(src: string): Block[] {
  const out: Block[] = []
  let para: string[] = []
  const endPara = (): void => {
    if (para.length > 0) out.push({ t: 'p', inl: parseInline(para.join('\n')) })
    para = []
  }
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      endPara()
      const code: string[] = []
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i])
      out.push({ t: 'code', s: code.join('\n') })
      continue
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    const item = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.+)$/.exec(line)
    if (line.trim() === '') endPara()
    else if (heading) {
      endPara()
      out.push({ t: 'p', inl: [{ t: 'bold', s: heading[1].replace(/\*\*/g, '') }] })
    } else if (item) {
      const t = item[1] === undefined ? 'ul' : 'ol'
      const inl = parseInline(item[2])
      const prev = para.length === 0 ? out.at(-1) : undefined
      endPara()
      if (prev && prev.t === t) prev.items.push(inl)
      else if (t === 'ul') out.push({ t, items: [inl] })
      else out.push({ t, items: [inl], ...(Number(item[1]) === 1 ? {} : { start: Number(item[1]) }) })
    } else para.push(line.trimEnd())
  }
  endPara()
  return out
}
