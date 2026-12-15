import { matchCorrection } from '../ai/correction'
import type { Intent } from '../commands/types'
import { splitSessionWakeWord } from '../commands/wakeWord'
import type { LearnedMatch } from '../learn/phrases'
import { riskOf } from './sessionPolicy'
import type { TranscriptSource } from './voiceClient'

/** `hint` and `ignore` never carry the words: speech passed over is kept nowhere. */
export type SessionRoute =
  /** Said to Haru: handled as a wake-word command always was. */
  | { kind: 'command'; text: string }
  /** No wake word, but a command that does little harm. */
  | { kind: 'quiet'; text: string; intent: Intent; learned?: LearnedMatch }
  /** An answer to the waiting card. */
  | { kind: 'answer'; text: string }
  | { kind: 'cancel' }
  | { kind: 'close' }
  | { kind: 'dismiss' }
  /** "하루야" and nothing after it. */
  | { kind: 'called' }
  | { kind: 'hint'; hint: 'needWake' | 'cardNeedsWake' }
  | { kind: 'ignore'; reason: 'empty' | 'filler' | 'nothing to stop' | 'not for haru' }

/** Compared without spaces or punctuation, and only as the whole sentence. */
const bare = (text: string): string => text.replace(/[\s\p{P}\p{S}]+/gu, '')

const DISMISS: ReadonlySet<string> = new Set(['이제가봐', '가봐', '들어가', '들어가봐', '이만들어가'])
/** What cancels a waiting card. */
const STOP: ReadonlySet<string> = new Set(['그만', '멈춰', '취소', '아니', '됐어'])
/** "음", "으음", "어어", "흐음"… */
const FILLER = /^(?:으*음+|어+|아+|흐*흠+|흐+음+|에+)$/

/**
 * The whole sentence sends Haru back ("이제 가 봐"), so "네이버 들어가줘" and "학교 가 봐" do not.
 * The wake word may still be in front or already be taken off.
 */
export function isDismiss(text: string): boolean {
  return DISMISS.has(bare(splitSessionWakeWord(text).rest))
}

/**
 * The whole sentence stops something or sends Haru back, so no second ear is asked about it.
 * Not "아니": that is an answer, and may have been a yes.
 */
export function isStopOrDismiss(text: string): boolean {
  const key = bare(splitSessionWakeWord(text).rest)
  return (STOP.has(key) && key !== '아니') || DISMISS.has(key)
}

/**
 * What a one-shot recording asks of the session before it is handled, or null. A wake recording
 * calls Haru only when the stricter wake word is in Whisper's text too: the detector may have
 * woken on a video. `bare`: no command after it, so nothing is handled and the next words count
 * as said to Haru. An F8 recording (a follow-up taken over) counts only beside the user.
 */
export function callIn(
  text: string,
  source: TranscriptSource,
  beside: boolean
): 'bare' | 'command' | 'dismiss' | null {
  if (source !== 'wake' && !(source === 'hotkey' && beside)) return null
  if (isDismiss(text)) return 'dismiss'
  const { heard, rest } = splitSessionWakeWord(text)
  if (!heard) return null
  const left = bare(splitSessionWakeWord(rest.trim()).rest)
  return left === '' || FILLER.test(left) ? 'bare' : 'command'
}

/**
 * What to do with a one-shot recording. `called`: "하루야" alone, Haru stays and nothing is
 * handled. `summon`: she stays and the command is handled. `handle`: handled as without
 * continuous listening. `once`: the same, but with no follow-up recording. `drop`: nothing at all.
 */
export type OneShotPlan = 'called' | 'summon' | 'dismiss' | 'handle' | 'once' | 'drop'

/**
 * `calls`: whether the wake word may make Haru stay now. `sentBack`: she was sent back during this
 * recording. Then it never calls her again, and only a wake recording's command still counts: any
 * other recording goes on after the dismissal and may hold a video. A dictation is always typed.
 */
export function oneShotPlan(
  text: string,
  source: TranscriptSource,
  now: { calls: boolean; beside: boolean; sentBack: boolean }
): OneShotPlan {
  if (source === 'dictation') return 'handle'
  if (now.sentBack) {
    if (source !== 'wake') return 'drop'
    const call = callIn(text, source, now.beside)
    return call === 'bare' || call === 'dismiss' ? 'drop' : 'once'
  }
  const call = now.calls ? callIn(text, source, now.beside) : null
  if (call === 'bare') return 'called'
  if (call === 'command') return 'summon'
  return call ?? 'handle'
}

/** Whether a command may run early on this recording's live text: not on one that will be dropped. */
export function earlyAllowed(source: TranscriptSource, sentBack: boolean): boolean {
  return !sentBack || source === 'wake'
}

/** "응", "아니", "2번", "아니, 엣지": says something to a card that waits. Without the wake word. */
export function isCardAnswer(said: string, match: (t: string) => Intent | null): boolean {
  const intent = match(said)
  return (intent !== null && riskOf(intent) === 'answer') || matchCorrection(said) !== null
}

/**
 * What to do with a sentence heard while Haru stays beside the user. It may be a video or
 * someone else talking, so without the wake word only the allow-list of sessionPolicy runs.
 * `fresh`: the first words after "하루야" or F8, which count as said to Haru.
 * `card`: the card waiting for an answer, and whether one without the wake word may answer it.
 * `learned`: the one learned phrase that fits, null when none or more than one does.
 */
export function routeSession(
  text: string,
  ctx: {
    fresh: boolean
    card: 'answerable' | 'waiting' | null
    match: (t: string) => Intent | null
    learned: (t: string) => LearnedMatch | null
  }
): SessionRoute {
  if (bare(text) === '') return { kind: 'ignore', reason: 'empty' }
  const { heard, rest } = splitSessionWakeWord(text)
  const said = rest.trim()
  const key = bare(said)
  // "하루야", or called twice ("하루야 하루야")
  if (heard && bare(splitSessionWakeWord(said).rest) === '') return { kind: 'called' }
  const addressed = heard || ctx.fresh

  if (DISMISS.has(key)) return { kind: 'dismiss' }
  if (STOP.has(key)) {
    if (ctx.card !== null) return { kind: 'cancel' }
    if (key === '됐어') return { kind: 'close' }
    // With no card "멈춰" is the play/pause key, which may also start music, and "아니" said to
    // Haru forgets the learned phrase just used: both go on below.
    if (key !== '멈춰' && !(key === '아니' && addressed)) return { kind: 'ignore', reason: 'nothing to stop' }
  }
  const intent = ctx.match(said)
  const answers = isCardAnswer(said, ctx.match)
  const filler = FILLER.test(key)
  // Before the filler check: Whisper writes a short "응" as "음"
  if (ctx.card === 'answerable' && answers && (filler || !addressed)) return { kind: 'answer', text: said }
  // Before `addressed`: "음…" after F8 is the user thinking, not the first words
  if (filler) return heard ? { kind: 'called' } : { kind: 'ignore', reason: 'filler' }
  if (addressed) return { kind: 'command', text: said }
  if (ctx.card !== null && answers) return { kind: 'hint', hint: 'cardNeedsWake' }

  const learned = intent === null ? ctx.learned(said) : null
  const command = intent ?? learned?.intent ?? null
  if (command === null || riskOf(command) === 'answer') return { kind: 'ignore', reason: 'not for haru' }
  // The result of a command takes the waiting card away, which a video must not do
  if (riskOf(command) !== 'now' || ctx.card !== null) return { kind: 'hint', hint: 'needWake' }
  return { kind: 'quiet', text: said, intent: command, ...(learned ? { learned } : {}) }
}
