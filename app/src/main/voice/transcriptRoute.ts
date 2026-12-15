import { matchCorrection } from '../ai/correction'
import { matchIntent } from '../commands/matcher'
import type { Intent } from '../commands/types'
import { splitWakeWord } from '../commands/wakeWord'
import type { TranscriptSource } from './voiceClient'

/**
 * What speech without the wake word (it may be a video) never does: neither when the rules read
 * it (routeTranscript ignores it) nor when the AI reads it on the aiOnNameMiss path (the
 * orchestrator refuses it). Never a yes/no or "2번" answer to a card that happens to be open,
 * nor "잘못 알아들었어" / "얼마나 배웠어", nor "이거 게임이야" / "게임 모드 켜줘" (a video
 * saying it would mark the browser a game).
 */
export const NEVER_WITHOUT_WAKE: ReadonlySet<Intent['kind']> = new Set<Intent['kind']>([
  'confirm',
  'choose',
  'misheard',
  'learningStats',
  'voiceStats',
  'aiBudget',
  'remember',
  'showRules',
  'forgetRule',
  'defineMacro',
  'showMacros',
  'forgetMacro',
  // a routine runs unattended later; an event edit changes the calendar
  'defineRoutine',
  'forgetRoutine',
  'moveEvent',
  'deleteEvent',
  'markGame',
  'gameMode',
  // closing an app cannot be undone, and Whisper writes "켜줘" as "꺼줘" now and then
  'closeApp',
  // a video saying "2 더하기 2" would get an answer card
  'calc',
  // the copied text goes to the AI only when the user really asked
  'clipboard',
  // a video saying "처음부터 하자" must not empty the sheet, nor "복사해줘" replace the copied text
  'ui',
  // a video saying "맡긴 일 그만해" would stop the user's background task
  'agentStatus',
  'agentCancel',
  // a video saying "이거 뭐야" would send the screen to the AI
  'askScreen',
  // a video saying "답장 좋아" must not type into the window in front
  'typeText',
  // a video saying "저장 버튼 눌러줘" must not press anything
  'pressControl',
  // a video saying "디스코드로 민수한테 …보내줘" must not open a chat room and type
  'chatMessage',
  // a video saying "받아써줘" would start a long listen that types into the window in front
  'dictate',
  // a video saying "노트에 메모 만들어줘" must not write into the user's services (stage 3.5-8)
  'integrationCall',
  // a video saying "아이유 좋은 날 틀어줘" must not start music, change the user's player or ask it
  'spotifyPlay',
  'spotifyNow',
  'spotifySet'
])

/**
 * `ai`: whether the text may go to the AI. False when a wake had no wake word in its transcript:
 * it may be video/TV speech, so it gets rules only, never an AI call (cost and odd answers).
 * `aiOnNameMiss`: except when the rules read a command and only its app/project name missed.
 */
export type Route =
  | { kind: 'handle'; text: string; ai: boolean; aiOnNameMiss?: true }
  /** The words of a "받아써줘" recording: typed in whatever they say, never read as a command. */
  | { kind: 'dictation'; text: string }
  | { kind: 'ignore'; reason: string }

/**
 * Hotkey transcripts always go through. Wake transcripts drop a leading wake word if Whisper
 * wrote one; if it did not (misspelled or cut), the text still counts when it is a known
 * command, because the voice service only wakes after its own recognizer heard "하루야"
 * through to the final "야". `learned` says whether a learned phrase fits the text: such text
 * counts as a command too (it still gets the same confirm card as by rule).
 */
export function routeTranscript(
  text: string,
  source: TranscriptSource,
  learned: (text: string) => boolean = () => false,
  cardWaiting = false
): Route {
  if (source === 'hotkey') return { kind: 'handle', text, ai: true }
  if (source === 'dictation') return { kind: 'dictation', text }
  // Separate reason so an empty wake recording is not mistaken for a missed wake word in logs
  if (text.trim() === '') return { kind: 'ignore', reason: 'empty transcript' }
  const { heard, rest } = splitWakeWord(text)
  if (!heard && source === 'followup') {
    // The few seconds after a card that waits for an answer (user decision 2026-12-05): only an
    // answer to that card counts. Anything else may be a video or someone else talking, and
    // must not replace the card with a "모르는 명령" bubble.
    if (!cardWaiting) return { kind: 'ignore', reason: 'followup, no card waiting' }
    const t = text.trim()
    const intent = matchIntent(t)
    const isAnswer =
      intent?.kind === 'confirm' ||
      intent?.kind === 'choose' ||
      intent?.kind === 'misheard' ||
      matchCorrection(t) !== null
    return isAnswer
      ? { kind: 'handle', text: t, ai: false }
      : { kind: 'ignore', reason: 'followup, not an answer' }
  }
  if (!heard) {
    // Without a wake word in the transcript this may be a false wake on video/TV speech, so
    // only a real command goes through: no "모르는 명령" bubble, and nothing of NEVER_WITHOUT_WAKE.
    const intent = matchIntent(text)
    const isAnswer = !intent || NEVER_WITHOUT_WAKE.has(intent.kind)
    if (isAnswer && !(intent === null && learned(text))) {
      return { kind: 'ignore', reason: 'no wake word, not a command' }
    }
    // The wake recognizer did hear "하루야" and the rules read a command, so when only its
    // app/project name is unknown ("패스믹스" for "Path Mix") the AI may find it (user decision
    // 2026-12-05); the alias it learns lets the rules do it next time.
    return intent
      ? { kind: 'handle', text: text.trim(), ai: false, aiOnNameMiss: true }
      : { kind: 'handle', text: text.trim(), ai: false }
  }
  if (rest.trim() === '') return { kind: 'ignore', reason: 'nothing after wake word' }
  return { kind: 'handle', text: rest, ai: true }
}
