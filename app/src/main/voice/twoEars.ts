import { matchIntent } from '../commands/matcher'
import type { Intent } from '../commands/types'

/** sherpa's live text is looked at only this short (a short answer, not a sentence). */
export const SHORT_ANSWER_CHARS = 8

type Answer = Extract<Intent, { kind: 'confirm' } | { kind: 'choose' }>
export type Pick = { text: string; from: 'whisper' | 'sherpa' } | { conflict: true } | null

function answerOf(text: string, match: (t: string) => Intent | null): Answer | null {
  const t = text.trim()
  if (t === '') return null
  const i = match(t)
  return i?.kind === 'confirm' || i?.kind === 'choose' ? i : null
}

function same(a: Answer, b: Answer): boolean {
  if (a.kind === 'confirm' && b.kind === 'confirm') return a.yes === b.yes
  if (a.kind === 'choose' && b.kind === 'choose') return a.index === b.index
  return false
}

/**
 * A short answer to a waiting card, read with both recognizers (stage 3.6 ①): Whisper sometimes
 * drops a short "응" or makes up a sentence, sherpa's live text often has it. Null when neither
 * is an answer (Whisper's text is used as before); a conflict when both are but differ (yes and
 * no, two numbers), so the card is asked again rather than guessed.
 */
export function pickAnswer(
  whisper: string,
  partial: string | null,
  match: (t: string) => Intent | null = (t) => matchIntent(t)
): Pick {
  const w = answerOf(whisper, match)
  const p = partial !== null && partial.trim().length <= SHORT_ANSWER_CHARS ? answerOf(partial, match) : null
  if (w && p && !same(w, p)) return { conflict: true }
  if (w) return { text: whisper, from: 'whisper' }
  if (p) return { text: partial!.trim(), from: 'sherpa' }
  return null
}
