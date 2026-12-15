import { matchIntent } from '../commands/matcher'
import type { Intent } from '../commands/types'
import { matchCorrection } from '../ai/correction'
import { splitSessionWakeWord } from '../commands/wakeWord'
import { isDismiss, isStopOrDismiss } from './sessionRoute'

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

/** What a sentence without its wake word says to a card: "yes", "no", a number, or nothing. */
function verdict(said: string, match: (t: string) => Intent | null): string | null {
  // "멈춰" is a media key and "아니, 엣지" no command to the matcher, but neither is a yes
  if (isStopOrDismiss(said) || matchCorrection(said) !== null) return 'no'
  const a = answerOf(said, match)
  if (a === null) return null
  return a.kind === 'confirm' ? (a.yes ? 'yes' : 'no') : `${a.index}`
}

/**
 * pickAnswer while Haru stays beside the user, where the wake word may be in either text. Both are
 * compared without it, and a correction ("아니, 엣지") is a no. sherpa only fills in when Whisper
 * has nothing the rules read: never over a command, nor over anything after "하루야".
 */
export function pickSessionAnswer(
  whisper: string,
  partial: string | null,
  match: (t: string) => Intent | null
): Pick {
  const w = splitSessionWakeWord(whisper)
  const said = w.rest.trim()
  const live = partial === null ? '' : splitSessionWakeWord(partial).rest.trim()
  const a = verdict(said, match)
  const b = live.length <= SHORT_ANSWER_CHARS ? verdict(live, match) : null
  if (a !== null) return b !== null && a !== b ? { conflict: true } : { text: whisper, from: 'whisper' }
  if (b === null || isDismiss(live)) return null // sherpa alone does not send Haru back
  if (said !== '' && (w.heard || match(said) !== null)) return null
  return { text: live, from: 'sherpa' }
}
