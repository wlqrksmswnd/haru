/**
 * Hint words for Whisper (`{"cmd":"hints"}`): names it would otherwise misspell. Few on purpose:
 * the more hints, the more other speech gets pulled toward them (voice accuracy design B2).
 */
export const FIXED_HINTS = ['하루야', '서버', '포트', '로그']
export const MAX_HINTS = 12
const PER_KIND = 4
const MAX_CHARS = 20

const key = (w: string): string => w.toLowerCase().replace(/\s+/g, '')

/** Fixed words, then the first 4 apps, then the first 4 projects (lists come most used first). */
export function buildHints(input: { apps: string[]; projects: string[] }): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (words: string[], limit: number): void => {
    let n = 0
    for (const raw of words) {
      if (n >= limit) break
      const w = raw.trim()
      if (!w || w.length > MAX_CHARS || seen.has(key(w))) continue
      seen.add(key(w))
      out.push(w)
      n++
    }
  }
  add(FIXED_HINTS, FIXED_HINTS.length)
  add(input.apps, PER_KIND)
  add(input.projects, PER_KIND)
  return out.slice(0, MAX_HINTS)
}
