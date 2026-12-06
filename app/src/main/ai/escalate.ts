import { normalizePhrase } from '../learn/phrases'

/**
 * When to ask the bigger model (Sonnet) instead of, or after, Haiku. Atticus's ask_route idea,
 * narrowed to three cases (plan 2026-12-06 Task C):
 * ① Haiku said it does not know a request → the same sentence once more, before the candidate
 *    card. Only for sentences that look like a request: small talk that Haiku rightly left alone
 *    doubled the eval's cost for nothing (2026-12-06).
 * ② The user says the same sentence again within 90 seconds and the last try ended in
 *    "don't know", "not found" or "아니" → Sonnet from the start.
 * ③ A "아니, ○○" correction that the rules and aliases could not resolve.
 * Questions are not escalated on their own (Haiku answers them).
 */
export const REPEAT_WINDOW_MS = 90_000

/** How a sentence ended, for ②. 'no': the user turned down what Haru did or offered. */
export type RecentOutcome = 'ok' | 'unknown' | 'miss' | 'no' | 'other'
export type Recent = { norm: string; at: number; outcome: RecentOutcome }

export type EscalateEvent =
  | { kind: 'start'; text: string; now: number }
  /** ruleRead: the rules or a learned phrase read a command (only its name missed). */
  | { kind: 'haikuUnknown'; text: string; ruleRead: boolean }
  | { kind: 'correctionUnresolved' }

const RETRY: ReadonlySet<RecentOutcome> = new Set(['unknown', 'miss', 'no'])
/** Endings of a request ("…켜줘", "…날려", "…띄워봐"); not a bare "봐" ("기다려 봐"). */
const REQUEST_END =
  /(줘|주세요|줄래|해|켜|꺼|열어|띄워|날려|죽여|돌려|보여|실행해|시작해|멈춰|닫아|틀어)(\s*봐)?요?$/

/** Whether the sentence asks Haru to do something, judged by its ending. */
export function looksLikeRequest(text: string): boolean {
  return REQUEST_END.test(text.trim().replace(/[.?!~\s]+$/, ''))
}

export function shouldEscalate(e: EscalateEvent, recent: readonly Recent[]): boolean {
  if (e.kind === 'correctionUnresolved') return true
  if (e.kind === 'haikuUnknown') return e.ruleRead || looksLikeRequest(e.text)
  const norm = normalizePhrase(e.text)
  if (norm === '') return false
  for (let i = recent.length - 1; i >= 0; i--) {
    const r = recent[i]
    if (e.now - r.at > REPEAT_WINDOW_MS) return false
    if (r.norm === norm) return RETRY.has(r.outcome)
  }
  return false
}
