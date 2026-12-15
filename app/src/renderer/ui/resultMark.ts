import type { Tone } from '../../main/commands/types'

/** The last consonant ㅆ, as in 했/었/켰, which makes "…어요" a thing done. */
const isPast = (ch: string): boolean => {
  const i = ch.charCodeAt(0) - 0xac00
  return i >= 0 && i < 11_172 && i % 28 === 20
}
const NOT_DONE = /못|없|않|안 |실패|멈췄|끊|주세요|중이|^[✓✕]/

/**
 * The mark before a short result. Presentations do not say how it went, so only a sentence that
 * plainly tells of something done gets a tick.
 */
export function resultMark(text: string, tone?: Tone): '✓' | '✕' | null {
  if (tone === 'danger') return '✕'
  const end = /(.)어요[.!]?$/.exec(text.trim())
  return end && isPast(end[1]) && !NOT_DONE.test(text) ? '✓' : null
}
