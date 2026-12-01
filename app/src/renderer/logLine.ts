export type LineLevel = 'err' | 'warn' | null

const ERR = /\bERR!|\b(error|failed|failure|exception|fatal|uncaught|cannot find|not found)\b|✖|×/i
const WARN = /\b(warn|warning|deprecated)\b|⚠/i

export function lineLevel(line: string): LineLevel {
  if (ERR.test(line)) return 'err'
  if (WARN.test(line)) return 'warn'
  return null
}

/** Split a line into plain and URL parts so URLs can be coloured. */
export function splitUrls(line: string): { text: string; url: boolean }[] {
  const parts: { text: string; url: boolean }[] = []
  const re = /https?:\/\/[^\s,;)\]'"]+/g
  let last = 0
  for (const m of line.matchAll(re)) {
    if (m.index > last) parts.push({ text: line.slice(last, m.index), url: false })
    parts.push({ text: m[0], url: true })
    last = m.index + m[0].length
  }
  if (last < line.length) parts.push({ text: line.slice(last), url: false })
  return parts
}
