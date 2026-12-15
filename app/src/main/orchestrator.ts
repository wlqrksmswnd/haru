import {
  CONFIRM_TTL_MS,
  HOLD_MS,
  type ActionId,
  type UiOp,
  type CardRow,
  type ChatIntent,
  type Intent,
  type PendingAction,
  type Presentation,
  type PresentMeta,
  type ProgressP,
  type ToolOutcome
} from './commands/types'
import { CORRECTION_TTL_MS, matchCorrection } from './ai/correction'
import type { AiContext, AiResult, ExecIntent, Interpreter } from './ai/types'
import { normalizeAlias, type Project, type Resolution } from './context/projects'
import type { DevServerManager } from './tools/devServer'
import type { TaskRunner } from './tools/taskRunner'
import { normalizePhrase, type LearnedMatch } from './learn/phrases'
import { REPEAT_WINDOW_MS, shouldEscalate, type Recent, type RecentOutcome } from './ai/escalate'
import { SONNET } from './ai/models'
import { plainText } from './ai/plainText'
import { isScreenFollowUp, isWhereQuestion } from './commands/screenParse'
import type { ScreenAsk } from './ai/screenAsk'
import type { ScreenTools, Shot } from './screen/types'
import { confirmStepLabel, isConfirmStep, macroKey, stepLabel, type Macro } from './learn/macros'
import type { AiBudget, AiSpend, HandledBy, HistoryEntry, HistoryResult } from './learn/history'
import type { Candidate } from './learn/candidates'
import type { VoiceSummary } from './learn/voiceStats'
import type { GoogleTools } from './google/tools'
import type { DesktopTools } from './tools/windows'
import type { AskText } from './ai/oneShot'
import type { DockerTools } from './tools/docker'
import type { FileTools } from './tools/files'
import { siteFor } from './commands/sites'
import { isDelegateCue } from './commands/matcher'
import { NEVER_WITHOUT_WAKE } from './voice/transcriptRoute'
import { riskOf } from './voice/sessionPolicy'
import { EARLY_KINDS, sameIntent } from './voice/earlyRun'
import type { TimerBook, TimerEntry } from './routine/timers'
import type { Routine, RoutineBook } from './routine/routines'
import { routineLabel } from './routine/routineParse'
import { parseNotice } from './routine/timeParse'
import type { Target, Watchers } from './watch/watchers'
import type { AgentTools } from './agent/agentService'
import { polishDictation } from './ai/polish'
import { cleanForTyping, typeResultPresentation, type TypeResult } from './tools/typing'
import { BUSY_TEXT, OneAtATime } from './tools/appControlLock'
import type { PressIntent } from './tools/uiControl'
import type { CachedTools, IntegrationSpec } from './integrations/config'
import type { IntegrationManager } from './integrations/manager'
import { exposeIntegration, integrationsFor } from './integrations/toolExpose'
import { judgeTool } from './integrations/toolPolicy'
import { summarizeResult } from './integrations/present'
import { askOrRun } from './safety/policy'
import { NOT_CONNECTED as SPOTIFY_NOT_CONNECTED, type SpotifyService } from './spotify/service'

export type HaruState = 'idle' | 'listening' | 'working'
export type AliasKind = 'app' | 'project'
export type SpeechSource = 'hotkey' | 'wake' | 'followup' | 'session'

/** Phrase learning (phase 3-3): learned templates, candidate cards and the local history. */
export type Learning = {
  match: (text: string) => LearnedMatch[]
  /** The learned phrase's key, or null when the sentence was not learned. */
  learn: (text: string, intent: ExecIntent, spokenName?: string) => string | null
  used: (key: string) => void
  forget: (key: string) => void
  candidates: (text: string) => Promise<Candidate[]>
  record: (e: Omit<HistoryEntry, 'at'>) => void
  /**
   * noAiRate: share of the last 7 days' commands handled without AI, 0..1; local7d: how many
   * of them (for the time and money saved).
   */
  stats: () => { phrases: number; noAiRate: number | null; local7d?: number }
  /** "AI 얼마나 썼어": from the history's AI calls. */
  budget?: () => AiBudget
}

/** "기억해" rules (learn/rules.ts RuleBook): the list is newest first. */
export type Rules = {
  add: (text: string) => string | null
  list: () => string[]
  removeAt: (index: number) => string | null
  removeText: (part: string) => string | null
}

/** Macros (learn/macros.ts MacroBook). */
export type Macros = {
  find: (text: string) => Macro | null
  list: () => Macro[]
  save: (name: string, steps: ExecIntent[]) => void
  remove: (name: string) => string | null
}

export type Deps = {
  match: (t: string) => Intent | null
  launchApp: (app: string) => Promise<ToolOutcome>
  checkPort: (p: number) => Promise<ToolOutcome>
  killPort: (p: number) => Promise<ToolOutcome>
  resolveProject: (spoken?: string) => Promise<Resolution>
  openProject: (p: Project) => Promise<ToolOutcome>
  servers: Pick<DevServerManager, 'start' | 'stop' | 'restart' | 'logs'>
  tasks: Pick<TaskRunner, 'run' | 'stop' | 'logs'>
  rememberProject: (p: Project) => void
  /** Without it Haru works as before: rules only. */
  ai?: { interpreter: Interpreter; context: () => Promise<AiContext> }
  /** Without it nothing is learned or recorded. */
  learning?: Learning
  /** "얼마나 빨라?": voiceStats.jsonl's summary (stage 3.6 ①); without it there are no records. */
  voiceStats?: { summary(days?: number): VoiceSummary }
  learnAlias: (kind: AliasKind, spoken: string, target: string) => void
  /** "기억해" rules; without it those sentences say nothing can be kept. */
  rules?: Rules
  /** Macros; without it "○○라고 하면 …" cannot make one. */
  macros?: Macros
  /** The one known app/project name close to a misspelled one (fuzzyName.guessName), or null. */
  guessName?: (kind: 'app' | 'project', spoken: string) => Promise<string | null>
  copy: (text: string) => void
  openUrl: (url: string) => void
  /** Brings the Claude app window to the front (a Claude Code notice was clicked). */
  showClaude: () => Promise<ToolOutcome>
  /** Windows, volume and media keys (stage 3.5-2); without it those commands say they can't. */
  desktop?: DesktopTools
  /** Docker containers; without it those commands say Docker is not there. */
  docker?: DockerTools
  /** Find, open folders, recent files (stage 3.5-3). */
  files?: FileTools
  /** The copied text ("복사한 거 영어로"); without it those sentences say there is none. */
  clipboard?: { read(): string | Promise<string> }
  /** One short AI call (the clipboard rework); null when it failed or there is no key. */
  askText?: AskText
  /** Screen questions (stage 3.5-6): the photo of the mouse's monitor and pointing on it. */
  screen?: ScreenTools
  /** The one AI call with that photo. */
  askScreen?: ScreenAsk
  /** Types into the window listening started in, never sending (stage 3.5-7); without it "답장 …" says it can't. */
  typeText?: (text: string) => Promise<TypeResult>
  /** Presses a named button or toggle with UI Automation (stage 3.5-7). */
  pressControl?: (i: PressIntent) => Promise<ToolOutcome>
  /**
   * Spotify's Web API (stage 3.5-8); absent = never connected. play and set answer "not connected"
   * themselves; a set that fails (no Premium, no device) leaves the press to pressControl.
   * Not `configured()` (no client id): the play rule is as if it did not exist (final review I1).
   */
  spotify?: Pick<SpotifyService, 'connected' | 'configured' | 'play' | 'nowPlaying' | 'set'>
  /** Whether a Start-menu shortcut has exactly this name: "넷플릭스 틀어줘" starts that app, no search. */
  appNamed?: (name: string) => Promise<boolean>
  /** Opens a KakaoTalk or Discord room and types the message, never sending (stage 3.5-7). */
  chatMessage?: (i: ChatIntent) => Promise<Presentation>
  /** Starts the long dictation listen (VoiceClient.dictate); false when voice is busy or not ready. */
  dictate?: () => boolean
  /** Whether the last AI call found no key (to say so instead of "AI가 답하지 못했어요"). */
  noAiKey?: () => boolean
  /** Gmail and Calendar; without it those commands say how to connect. */
  google?: GoogleTools
  /**
   * Game mode (stage 4). mark: remember the program in front as a game or not, returning its
   * exe name (null when nothing is known about the window in front). mode: the menu's switch.
   */
  games?: { mark: (game: boolean) => string | null; mode: (on: boolean) => void }
  /** Reminders and timers (stage 3.5-4); without it those sentences say they can't. */
  timers?: Pick<TimerBook, 'add' | 'list' | 'cancel' | 'due'>
  /** Routines (stage 3.5-4); without it those sentences say they can't. */
  routines?: Pick<RoutineBook, 'add' | 'list' | 'remove' | 'due'>
  /** Watching a download, a window or a text (stage 3.5-4); without it those sentences say they can't. */
  watchers?: Pick<Watchers, 'add' | 'list' | 'stop' | 'act'>
  /** The window last in front (not Haru's own), for "이 창 닫히면 알려줘". */
  watchTarget?: () => Target | null
  /** Whether a build or test Haru started is running (its result is shown when it ends). */
  tasksRunning?: () => boolean
  /** Whether the Claude Code notices are on. */
  claudeNotifyOn?: () => boolean
  /** The background agent (stage 3.5-5); without it those sentences say they can't. */
  agent?: AgentTools
  /** MCP integrations (stage 3.5-8); without it an integration call is like an unknown sentence. */
  integrations?: Pick<IntegrationManager, 'available' | 'call' | 'markSchemaRejected'>
  /** Safe mode (config.safeMode): a changing integration call asks first. On when not given. */
  safeMode?: () => boolean
  /** actions.jsonl for integration calls that are not reads: the argument names, never values. */
  logAction?: (e: McpAction) => void
  present: (p: Presentation, meta: PresentMeta) => void
  /** Closes the overlay's bubble, card and log without showing anything (IPC 'haru:close'). */
  close?: () => void
  /** The sheet (stage 3.6 ③). */
  ui?: {
    /** False when it was not open. */
    closeSheet(): boolean
    newChat(): void
    copyText(which: 'answer' | 'code'): string | null
    /** Changes the font size by this much; returns the size it has now. */
    font(step: number): number
  }
  setState: (s: HaruState) => void
  now?: () => number
  /** Timer for deferred notices; setTimeout by default. */
  schedule?: (fn: () => void, ms: number) => void
}

/** One line of actions.jsonl for an integration call that is not a read (design 3.4). */
export type McpAction = { op: 'mcp'; integration: string; tool: string; keys: string[]; result: 'ok' | 'fail' }
type IntegrationCall = Extract<ExecIntent, { kind: 'integrationCall' }>

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const noticeMeta = (priority: boolean): PresentMeta => ({ from: 'notice', ...(priority ? { priority } : {}) })
/** How `run` was asked: see its comment. */
type RunHow = { said?: string; step?: true; noAi?: true }
/** A macro or routine step that would ask first is not run. */
const STEP_SKIPPED = '확인이 필요해서 건너뛰었어요 — 따로 말해 주세요'
/** The values shown on an integration call's confirm card are cut here. */
const INTEGRATION_ARGS_SHOWN = 300
const NO_KEY = 'AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)'
/** A deferred notice shows this long after the card it waited for was answered. */
export const FLUSH_DELAY_MS = 5_000
/**
 * "잘못 알아들었어" (or the forget button) forgets the learned phrase just used this long after,
 * as long as nothing else was shown since. A bare "아니" keeps the short CORRECTION_TTL_MS: it is
 * common speech that may be meant for someone else.
 */
export const FORGET_TTL_MS = 5 * 60_000
/** The copied text sent to the AI is cut here (the card says so); a shown one at 500. */
export const CLIPBOARD_MAX_CHARS = 4_000
const CLIPBOARD_SHOW_CHARS = 500
const CLIPBOARD_SYSTEM =
  '사용자가 복사한 글을 사용자의 지시대로 바꾸거나 요약하거나 설명한다. 결과 글만 쓴다. 머리말·설명·마크다운 없이.'
/** Answers longer than this, with sources, or with a command go on a card. */
const ANSWER_BUBBLE_MAX = 40
/** A short answer bubble stays this long (as long as an answer card), and a click closes it. */
const ANSWER_HOLD_MS = 30_000

/** Whether the last Hangul syllable has a final consonant; null for anything else. */
function batchim(word: string): { has: boolean; rieul: boolean } | null {
  const c = word.trim().slice(-1).charCodeAt(0)
  if (!(c >= 0xac00 && c <= 0xd7a3)) return null
  const jong = (c - 0xac00) % 28
  return { has: jong !== 0, rieul: jong === 8 }
}
const eul = (w: string): string => {
  const b = batchim(w)
  return b ? (b.has ? '을' : '를') : '을(를)'
}
const euro = (w: string): string => {
  const b = batchim(w)
  return b ? (b.has && !b.rieul ? '으로' : '로') : '(으)로'
}

const eun = (w: string): string => {
  const b = batchim(w)
  return b ? (b.has ? '은' : '는') : '은(는)'
}

/** "됐어" also means "I have read it"; "아니" does not. */
const DONE_READING = /^(됐어|그만)[.!?~]*$/
const FONT_STEP = 2

/** Intents that run something (not a card answer or a rules/macro sentence). */
const NOT_EXEC = new Set<string>([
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
  'calc',
  'clipboard',
  'ui',
  'defineRoutine',
  'showRoutines',
  'forgetRoutine'
])
const isExec = (i: Intent): i is ExecIntent => !NOT_EXEC.has(i.kind)

/** The sentence only names the macro: the rules read nothing, or read the name as an app/project. */
function namesOnly(intent: Intent | null, macro: Macro): boolean {
  if (!intent) return true
  const key = macroKey(macro.name)
  if (intent.kind === 'launchApp') return macroKey(intent.app) === key
  if (intent.kind === 'openProject') return intent.project !== undefined && macroKey(intent.project) === key
  return false
}

/** The text of what a step showed, for the macro's result card. */
function presentationText(p: Presentation): string {
  return p.kind === 'bubble' ? p.text : p.title
}

const isWebUrl = (url: string): boolean => {
  try {
    const p = new URL(url).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}

const withNote = (o: ToolOutcome, note: string): ToolOutcome =>
  'present' in o && o.present.kind === 'bubble'
    ? { ...o, present: bubble(`${o.present.text} · ${note}`) }
    : o

/** The AI's last app/project command, which "아니, ○○" may correct. */
type LastAi = { kind: AliasKind; spokenName?: string; at: number; shown: Presentation }
/** The rule just saved, which "잘못 알아들었어" may forget. */
type LastRule = { text: string; at: number; shown: Presentation }
/** The learned phrase that just ran, which "잘못 알아들었어" may forget. */
type LastLearned = { key: string; at: number; shown: Presentation }
/**
 * A card waiting for an answer. `learn`: what accepting it teaches (an AI command that needed
 * confirming). `learnedKey`: the learned phrase that brought the card up (its forget button).
 */
type Pending = {
  action: PendingAction
  at: number
  learn?: () => string | null
  /** The sentence `learn` learns, for the note on the result. */
  learnText?: string
  learnedKey?: string
}
/** One spoken sentence, recorded once in the history by whoever handled it last. */
/** `secret`: the rules read a command whose sentence stays out of the history (a file search). */
/** `noWake`: said without the wake word (may be a video): the AI may only fix the rule command's name. */
type Utterance = { text: string; source: SpeechSource; recorded: boolean; ai?: AiSpend[]; secret?: true; noWake?: true }

/** Atticus's budget: a typical AI call should cost under $0.002 and take under 6 seconds. */
const TARGET_USD = 0.002
const TARGET_MS = 6_000
const dollars = (x: number): string =>
  x >= 0.01 ? `$${x.toFixed(2)}` : x === 0 ? '$0' : `$${Number(x.toPrecision(2))}`
/** Seconds with one decimal ("0.4초"), "-" when unknown. */
const secs = (ms: number | null): string => (ms === null ? '-' : `${(ms / 1000).toFixed(1)}초`)
/** Under a minute in seconds, else rounded minutes ("12초", "2분"). */
const duration = (ms: number): string =>
  ms < 60_000 ? `${Math.round(ms / 1000)}초` : `${Math.round(ms / 60_000)}분`

const FORGOT = '그 말은 잊을게요'
/** Whisper's sentence looks at a command run early on the live text only this long after it. */
const EARLY_TTL_MS = 10_000
type EarlyResult = 'same' | 'diff' | 'ignored'
/** `missed` is set before `done` when it found nothing: then it counts as never run. */
type EarlyRun = { intent: Intent; text: string; at: number; done: Promise<void>; missed: boolean }
/** Only a bare "아니" forgets: "됐어", "그만" and the like are no correction. */
const BARE_NO = /^(아니|아니요|아니야|아니에요|아냐|아뇨)$/
const FORGET_BUTTON = { id: 'forget', label: '잘못 알아들었어' } as const
/** The sentence as said, for "'…'를 기억했어요". */
const said = (text: string): string =>
  text
    .trim()
    .replace(/[.?!~]+$/, '')
    .trim()

const NO_DESKTOP = '창을 다룰 수 없어요'
const NO_TYPING = '글을 넣을 수 없어요'
const NO_PRESSING = '버튼을 누를 수 없어요'
/** "이 노래 뭐야" with no song known from Spotify: a miss, so a screen question may answer it. */
const SONG_UNKNOWN = '지금 나오는 곡을 모르겠어요'
const NO_CHAT = '대화방에 글을 넣을 수 없어요'
/** Another app-control flow is running (final review, ruling 13). */
const appBusy = (): ToolOutcome => ({ present: bubble(BUSY_TEXT) })
const NO_DICTATION = '받아쓰기를 할 수 없어요'
const DICTATING = '받아쓰는 중이에요. 말을 멈추면 넣어요'
const NO_FILES = '파일을 다룰 수 없어요'
const NO_TIMERS = '알림을 맞출 수 없어요'
/** A reminder missed while Haru was off longer than this ago is dropped, not shown. */
const MISSED_MAX_MS = 24 * 3_600_000
/** Shown this much late (Haru was off or asleep), a reminder is "missed". */
const LATE_MS = 60_000
const NO_WATCH = '지켜보기를 쓸 수 없어요'
const NO_AGENT = '맡기는 일을 쓸 수 없어요'
const SCREEN_SHOT_FAILED = '화면을 못 찍었어요'
const SCREEN_NO_KEY = '화면을 보려면 AI 키가 있어야 해요'
const SCREEN_FAILED = '화면을 못 읽었어요'
const SAY_WAKE_WORD = '이 말은 "하루야"라고 부르고 말해 주세요'
/** A screen answer is followed up ("그럼 이건?") within this, by a short sentence. */
const SCREEN_FOLLOW_MS = 120_000
const SCREEN_FOLLOW_MAX_CHARS = 20
const NOT_CONNECTED = "Google에 연결되지 않았어요. 트레이에서 'Google 연결'을 눌러 주세요"
/** Commands that do not run on a project. */
const NO_PROJECT = new Set<string>([
  'launchApp',
  'addTask',
  'showTasks',
  'moveEvent',
  'deleteEvent',
  'checkPort',
  'killPort',
  'showClaude',
  'addEvent',
  'showSchedule',
  'showMail',
  'arrangeWindows',
  'closeApp',
  'volume',
  'media',
  'openSite',
  'docker',
  'findFiles',
  'openFolder',
  'recentFiles',
  'setReminder',
  'showTimers',
  'cancelTimer',
  'laterCommand',
  'watch',
  'showWatches',
  'stopWatch',
  'delegate',
  'agentStatus',
  'agentCancel',
  'integrationCall',
  'spotifyPlay',
  'spotifyNow',
  'spotifySet'
])
/** Google commands carry a title and a date: no one-slot phrase template fits them, and the
 * history keeps no sentence for them. */
const NOT_LEARNED = new Set<string>([
  // a question about Haru itself, never a phrase to learn
  'voiceStats',
  'addEvent',
  'addTask',
  'showTasks',
  'moveEvent',
  'deleteEvent',
  'showSchedule',
  'showMail',
  // several windows and places, an op or a level: no one-slot template holds them
  'arrangeWindows',
  'volume',
  'media',
  // a search page's address holds what was searched: kept out of the history like a question
  'openSite',
  'docker',
  // search words may say what the file holds: kept out of the history like a question
  'findFiles',
  'recentFiles',
  // what to be reminded of stays out of the history
  'setReminder',
  'showTimers',
  'cancelTimer',
  'laterCommand',
  // a watched text may say what is awaited
  'watch',
  'showWatches',
  'stopWatch',
  // the task may name files, people or what is bought: kept out like a question
  'delegate',
  'agentStatus',
  'agentCancel',
  // the question may say what is on the screen; the screenshot itself is never kept
  'askScreen',
  // the typed words are the user's own message: never kept in the history
  'typeText',
  'dictate',
  // the names are of a screen: only the kind is kept
  'pressControl',
  // the person and the message are the user's own: only the kind is kept
  'chatMessage',
  // the values may be a note or a message, the sentence says what is in the user's service:
  // only the kind and the integration are kept, and it is never learned (design 3.6)
  'integrationCall',
  // an op and on/off: no one-slot template holds them
  'spotifySet'
])

/** A miss of these says what was looked for: other commands as candidates would only hide it. */
const NO_CANDIDATES_ON_MISS = new Set<string>(['findFiles', 'openFolder', 'recentFiles'])

/** "10분", "1시간 30분", "3분 30초", "5시간". */
function spanText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return m ? `${h}시간 ${m}분` : `${h}시간`
  if (m > 0) return sec ? `${m}분 ${sec}초` : `${m}분`
  return `${sec}초`
}

/** "포트 끄기, 일정 저장" when some steps ask first (they cannot run unattended), else null. */
function confirmSteps(intents: ExecIntent[], readsOnly: (i: IntegrationCall) => boolean): string | null {
  const asks = intents.filter((i) => isConfirmStep(i, readsOnly))
  return asks.length ? [...new Set(asks.map(confirmStepLabel))].join(', ') : null
}

/** A reminder at a clock time ("3시에 알려줘") would keep that one day's time in a saved step. */
const fixedReminder = (intents: ExecIntent[]): boolean =>
  intents.some((i) => i.kind === 'setReminder' && i.inMs === undefined)

const isMiss = (o: ToolOutcome): boolean => 'present' in o && o.miss === true

/** "스포티파이에서 셔플 켜": Spotify's shuffle or repeat turned on or off, which its API can do; else null. */
function spotifyToggle(i: PressIntent): 'shuffle' | 'repeat' | null {
  const k = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
  if (i.action === 'press' || !i.app || !['스포티파이', 'spotify'].includes(k(i.app))) return null
  const c = k(i.control)
  if (c === '셔플' || c === 'shuffle') return 'shuffle'
  if (c === '반복' || c === '반복재생' || c === 'repeat') return 'repeat'
  return null
}
const resultOf = (o: ToolOutcome): HistoryResult =>
  'confirm' in o ? 'asked' : o.miss ? 'miss' : 'ok'
/** The value a command acted on, for the history (port, app name or spoken project). */
function valueOf(intent: ExecIntent): string | number | undefined {
  switch (intent.kind) {
    case 'checkPort':
    case 'killPort':
      return intent.port
    case 'launchApp':
    case 'closeApp':
      return intent.app
    case 'openFolder':
      return intent.name
    default:
      return undefined
  }
}
/** How a sentence ended, for escalation ② (the same sentence again soon after). */
const OUTCOME: Partial<Record<HistoryResult, RecentOutcome>> = {
  ok: 'ok',
  asked: 'ok',
  miss: 'miss',
  unknown: 'unknown'
}
/** Recent sentences kept in memory for escalation; never written anywhere. */
const MAX_RECENT = 20
/** The AI answer card on screen, whose copy/open buttons still work. */
type LastAnswer = { copyText: string; urls: string[]; shown: Presentation }

export class Orchestrator {
  private pending: Pending | null = null
  private lastAi: LastAi | null = null
  private lastLearned: LastLearned | null = null
  private lastRule: LastRule | null = null
  /** The key a candidate pick just learned, handed from the choice to `accepted`. */
  private learnedByChoice: string | null = null
  /** The project the last command ran on (for the history). */
  private lastRunProject: string | null = null
  private lastAnswer: LastAnswer | null = null
  /** Typing, a chat room, a button press, a dictation's words: one at a time (final review). */
  private readonly appControl = new OneAtATime()
  private noKeyNoticed = false
  /** A notice waiting for the pending card to finish; only the latest is kept. */
  private deferred: Presentation | null = null
  /** The waiting notice is a verification code: a plain notice does not push it out. */
  private deferredPriority = false
  /** Recent sentences and how they ended (escalation ②), oldest first. */
  private recent: Recent[] = []
  /** The last screen question and its answer (text only), for a follow-up; memory only. */
  private lastScreen: { question: string; answer: string; at: number } | null = null

  /** Who handled the last sentence written to the history, and when (voice stats). */
  private logged: { by: HandledBy; at: number } | null = null
  /** A command run early on sherpa's live text, waiting for Whisper's sentence (stage 3.6 ①). */
  private early: EarlyRun | null = null
  private earlyResult: EarlyResult | null = null

  constructor(private readonly deps: Deps) {}

  /** How this speech's early run compared with Whisper (voice stats); cleared once read. */
  get lastEarly(): EarlyResult | null {
    const r = this.earlyResult
    this.earlyResult = null
    return r
  }

  /**
   * Runs a safe rule command on the live text before Whisper is done (stage 3.6 ①), the same way
   * the rules would. Never while a card waits for an answer, never a kind outside EARLY_KINDS.
   * A miss is not shown: Whisper's sentence is handled as usual then. 'done' also for an error
   * (it was shown).
   */
  async runEarly(intent: Intent, source: SpeechSource, text = ''): Promise<'done' | 'miss'> {
    if (this.waitingCard !== null || !EARLY_KINDS.has(intent.kind)) return 'miss'
    this.earlyResult = null
    let finish = (): void => {}
    const done = new Promise<void>((resolve) => (finish = resolve))
    const early: EarlyRun = { intent, text, at: this.now(), done, missed: false }
    this.early = early
    const u: Utterance = { text, source, recorded: false }
    try {
      await this.guarded(async () => {
        const o = await this.run(intent as ExecIntent)
        if (isMiss(o)) {
          early.missed = true
          if (this.early === early) this.early = null
          return
        }
        this.log(u, 'rule', resultOf(o), intent as ExecIntent)
        this.show(o)
      }, u)
    } finally {
      finish()
    }
    return early.missed ? 'miss' : 'done'
  }

  /**
   * A command heard beside the user without the wake word (it may be a video): only a kind that
   * is harmless at once (riskOf 'now') and only while no card waits. Shown and logged like a rule
   * command (source 'session'); a learned phrase also counts as used. 'miss' leaves no trace: no
   * bubble, no history line, no name guess, AI or candidate card, and a waiting card stays. An
   * early run of another sentence is not touched. `onShow` is called right before this command's
   * own result shows (not for one that waits behind a card, nor for a notice that comes meanwhile).
   */
  async runQuiet(
    intent: Intent,
    text: string,
    learned?: LearnedMatch,
    onShow?: () => void
  ): Promise<'done' | 'miss'> {
    if (riskOf(intent) !== 'now' || this.waitingCard !== null) return 'miss'
    if (!isExec(intent)) {
      // "루틴 보여줘": the list, with no tool behind it
      if (intent.kind !== 'showRoutines') return 'miss'
      onShow?.()
      this.showRoutines()
      return 'done'
    }
    const u: Utterance = { text, source: 'session', recorded: false }
    let result: 'done' | 'miss' = 'miss'
    await this.guarded(async () => {
      try {
        let o = await this.run(intent)
        let ran: ExecIntent = intent
        // "유튜브 켜줘" with no YouTube app: the site (a learned phrase has no such fallback)
        const site = isMiss(o) && !learned && intent.kind === 'launchApp' ? siteFor(intent.app) : null
        if (site) {
          ran = { kind: 'openSite', ...site }
          o = await this.run(ran)
        }
        // a miss, or a card to confirm (nothing here may ask): nothing to show
        if (isMiss(o) || 'confirm' in o) return
        result = 'done'
        if (learned) this.safely(() => this.deps.learning?.used(learned.key))
        this.log(u, learned ? 'learned' : 'rule', resultOf(o), ran)
        // a card may have come up while the tool ran: the result waits for it
        if (!this.isFree()) return this.notifyWhenFree(o.present)
        onShow?.()
        if (learned && !site) this.showLearned(o, learned)
        else this.show(o)
      } catch (e) {
        // no bubble, and never the message (it may hold what was said): a video's speech leaves no trace
        console.error('[haru] quiet run failed:', intent.kind, e instanceof Error ? e.name : typeof e)
      }
    })
    return result
  }

  /** The waiting card is answered no, as "아니" does; false when none waits (or it expired). */
  async cancelCard(): Promise<boolean> {
    if (this.waitingCard === null) return false
    await this.answer(false, 'session')
    return true
  }

  /**
   * Closes the overlay without showing anything and forgets what belonged to the result on screen.
   * A waiting card stays (closing would leave its action answerable but unseen, and dropping it
   * silently is not for this call to do: use cancelCard). Deferred notices still show later.
   */
  closePanel(): void {
    if (this.waitingCard !== null) return
    this.safely(() => this.deps.screen?.clearPoint())
    this.pending = null // an expired card
    this.lastAi = null
    this.lastLearned = null
    this.lastRule = null
    this.lastAnswer = null
    this.deps.close?.()
    if (this.deferred) this.schedule(() => this.flushDeferred(), FLUSH_DELAY_MS)
  }

  /** Whisper's sentence was dropped (no wake word in it): true when a command had run early. */
  dropEarly(): boolean {
    const e = this.takeEarly()
    if (!e) return false
    this.earlyResult = 'ignored'
    return true
  }

  /** The early run Whisper's sentence may look at (once, within EARLY_TTL_MS), or null. */
  private takeEarly(): EarlyRun | null {
    const e = this.early
    this.early = null
    if (!e || this.now() - e.at > EARLY_TTL_MS) return null
    return e
  }

  /** The last history line's handler and time, or null (the voice stats take `by` from it). */
  get lastLogged(): { by: HandledBy; at: number } | null {
    return this.logged
  }

  /**
   * The single way anything reaches the overlay. Showing something other than the pending
   * prompt replaces the confirm card on screen, so the pending action is dropped with it:
   * a later stray "네" can then never run an action whose card the user no longer sees.
   * The same goes for a correctable AI command and an answer card's buttons.
   */
  notify(p: Presentation): void {
    this.emit(p, { from: 'reply' })
  }

  /**
   * Work under way (a delegated task). Its card stands apart from the results, so nothing else on
   * screen is replaced: a waiting confirm stays answerable.
   */
  progress(p: ProgressP): void {
    this.deps.present(p, { from: 'notice' })
  }

  private emit(p: Presentation, meta: PresentMeta): void {
    // a ring pointed on screen belongs to the answer before (the pointing comes after its card)
    this.safely(() => this.deps.screen?.clearPoint())
    if (this.pending && p !== this.pending.action.prompt) this.pending = null
    if (this.lastAi && p !== this.lastAi.shown) this.lastAi = null
    if (this.lastLearned && p !== this.lastLearned.shown) this.lastLearned = null
    if (this.lastRule && p !== this.lastRule.shown) this.lastRule = null
    if (this.lastAnswer && p !== this.lastAnswer.shown) this.lastAnswer = null
    this.deps.present(p, meta)
    // Whatever ended the pending card (answer, choice, new command) has just been shown:
    // the waiting notice follows a little later so that result can be read first.
    if (this.deferred && !this.pending) this.schedule(() => this.flushDeferred(), FLUSH_DELAY_MS)
  }

  /**
   * For notices nobody asked for (Claude Code, finished tests): a confirm or choice card
   * waiting for an answer is never replaced, so its action is not silently cancelled. The
   * notice shows after the card is answered or expires; of several, only the latest.
   */
  notifyWhenFree(p: Presentation, opts: { priority?: boolean } = {}): void {
    const priority = opts.priority === true
    if (this.isFree()) {
      this.deferred = null
      this.deferredPriority = false
      return this.emit(p, noticeMeta(priority))
    }
    if (this.deferred && this.deferredPriority && !priority) return
    this.deferred = p
    this.deferredPriority = priority
    this.scheduleAtExpiry()
  }

  /** The card waiting for an answer (same object until it changes), or null. For follow-up listening. */
  get waitingCard(): object | null {
    return this.isFree() ? null : this.pending
  }

  private isFree(): boolean {
    return !this.pending || this.now() - this.pending.at >= CONFIRM_TTL_MS
  }

  private scheduleAtExpiry(): void {
    if (!this.pending) return
    const left = Math.max(0, this.pending.at + CONFIRM_TTL_MS - this.now())
    this.schedule(() => this.flushDeferred(), left)
  }

  /** Every scheduled callback ends here; stale ones find nothing to do. */
  private flushDeferred(): void {
    const p = this.deferred
    if (!p) return
    if (!this.isFree()) return this.scheduleAtExpiry() // a newer card came up meanwhile
    const meta = noticeMeta(this.deferredPriority)
    this.deferred = null
    this.deferredPriority = false
    this.emit(p, meta)
  }

  /**
   * The words of a dictation recording ("받아써줘"): polished by the AI when there is one, then
   * typed into the window listening started in. The words are never kept (history says only
   * the kind), and never read as a command.
   */
  async dictated(text: string): Promise<void> {
    const d = this.deps
    if (text.trim() === '') {
      this.notify(bubble('받아쓴 말이 없어요'))
      return
    }
    if (!d.typeText) {
      this.notify(bubble(NO_TYPING))
      return
    }
    await this.guarded(() =>
      this.appControl.tryRun(
        async () => {
          const polished = await polishDictation(d.askText ?? null, text)
          const r = await d.typeText!(polished)
          const present = typeResultPresentation(r)
          if (!r.ok && r.typed !== undefined) this.lastAnswer = { copyText: r.typed, urls: [], shown: present }
          this.notify(present)
        },
        () => {
          // another app-control flow is running: the words are not typed, but kept to copy
          const words = cleanForTyping(text)
          const present: Presentation = {
            kind: 'card',
            title: BUSY_TEXT,
            rows: [{ label: '글', value: words }],
            actions: [{ id: 'copy', label: '복사' }]
          }
          this.lastAnswer = { copyText: words, urls: [], shown: present }
          this.notify(present)
        }
      )
    )
  }

  private schedule(fn: () => void, ms: number): void {
    if (this.deps.schedule) this.deps.schedule(fn, ms)
    else setTimeout(fn, ms)
  }

  /**
   * `ai: false` for speech that may be a false wake: rules and learned phrases only, never an
   * AI call or a candidate card. `aiOnNameMiss` lifts that for one case: the rules read a
   * command and only its app/project name missed (name guess and AI may help, no card).
   * `source` is only recorded in the history.
   */
  async handleTranscript(
    text: string,
    opts: { ai?: boolean; aiOnNameMiss?: boolean; source?: SpeechSource } = {}
  ): Promise<void> {
    const early = this.takeEarly()
    if (early) {
      await early.done // its result shows first
      if (early.missed) return this.handleHeard(text, opts)
      if (text.trim() === '') {
        this.earlyResult = 'ignored' // Whisper heard nothing: what ran early stands, nothing more shows
        return
      }
      const intent = this.matchRule(text)
      if (intent && sameIntent(intent, early.intent)) {
        this.earlyResult = 'same' // already run, shown and logged
        return
      }
      this.earlyResult = 'diff'
      await this.handleHeard(text, opts)
      this.notifyWhenFree(bubble(`'${early.text}'로 먼저 알아들었어요`))
      return
    }
    return this.handleHeard(text, opts)
  }

  private async handleHeard(
    text: string,
    opts: { ai?: boolean; aiOnNameMiss?: boolean; source?: SpeechSource }
  ): Promise<void> {
    if (text.trim() === '') {
      this.notify(bubble('잘 못 들었어요'))
      return
    }
    const source = opts.source ?? 'hotkey'
    const intent = this.matchRule(text)
    // whatever is said next ends a screen follow-up; a screen question sets it again
    const lastScreen = this.lastScreen
    this.lastScreen = null
    if (intent?.kind === 'confirm') {
      // A bare "아니" with no card up: the learned phrase just used was wrong.
      const bareNo = BARE_NO.test(
        text
          .trim()
          .replace(/[.!?~]+$/, '')
          .trim()
      )
      if (!intent.yes && bareNo && !this.pending && this.freshLearned()) {
        return this.forgetLast(source)
      }
      // "됐어" with nothing to say no to: done reading
      if (!this.pending && DONE_READING.test(text.trim()) && this.deps.ui?.closeSheet()) return
      await this.answer(intent.yes, source)
      return
    }
    if (intent?.kind === 'choose') {
      await this.choose(intent.index)
      return
    }
    if (intent?.kind === 'misheard') return this.forgetLast(source)
    if (intent?.kind === 'learningStats') return this.showStats()
    if (intent?.kind === 'voiceStats') return this.showVoiceStats()
    if (intent?.kind === 'markGame' || intent?.kind === 'gameMode') return this.game(intent, source)
    if (intent?.kind === 'aiBudget') return this.showBudget()
    if (intent?.kind === 'calc') return this.showCalc(intent, source)
    if (intent?.kind === 'ui') return this.sheet(intent.op, source)
    if (intent?.kind === 'clipboard') return this.guarded(() => this.copied(intent, opts.ai !== false, source))
    if (intent?.kind === 'askScreen')
      return this.guarded(() => this.screen(intent, opts.ai !== false, source, lastScreen))
    if (intent?.kind === 'remember') return this.keepRule(intent.text)
    if (intent?.kind === 'showRules') return this.showRules()
    if (intent?.kind === 'forgetRule') return this.forgetRule(intent)
    if (intent?.kind === 'defineMacro') return this.guarded(() => this.defineMacro(intent.name, intent.steps, opts.ai !== false, source))
    if (intent?.kind === 'showMacros') return this.showMacros()
    if (intent?.kind === 'forgetMacro') return this.forgetMacro(intent.name)
    if (intent?.kind === 'defineRoutine')
      return this.guarded(() => this.defineRoutine(intent, opts.ai !== false, source))
    if (intent?.kind === 'showRoutines') return this.showRoutines()
    if (intent?.kind === 'forgetRoutine') return this.forgetRoutine(intent.index)
    // A macro's name, before the rules (which would read "집중 모드 켜줘" as an app). Only when the
    // rules read nothing else: a macro named "서버" must not take over "서버 켜줘".
    const macro = this.deps.macros ? this.safely(() => this.deps.macros!.find(text)) : null
    if (macro && namesOnly(intent, macro)) {
      return this.guarded(() => this.runMacro(macro, opts.source ?? 'hotkey', opts.ai !== false))
    }
    // "그럼 이건?" soon after a screen answer: another screen question (never a learned phrase's sentence)
    if (intent === null && opts.ai !== false && this.screenFollowUp(text, lastScreen)) {
      const q = { question: text.trim(), where: isWhereQuestion(text) }
      return this.guarded(() => this.screen(q, true, source, lastScreen))
    }
    const correction = matchCorrection(text)
    if (correction && this.pending) {
      // A confirm card is waiting: "아니, …" is a no before it is anything else.
      await this.answer(false, source)
      return
    }
    const last = this.lastAi
    if (correction && last && this.now() - last.at < CORRECTION_TTL_MS) {
      await this.guarded(() => this.correct(last, correction.name, source, opts.ai !== false))
      return
    }
    this.pending = null // a new command cancels any pending confirmation
    const allowAsk = opts.ai !== false
    let ai = allowAsk ? this.deps.ai : undefined
    const u: Utterance = { text, source, recorded: false }
    if (!allowAsk) u.noWake = true
    // a file search that misses still keeps its words out of the history, whoever logs it
    if (intent && NOT_LEARNED.has(intent.kind)) u.secret = true
    // ② said again soon after it went wrong: the bigger model from the start
    const bigFirst = shouldEscalate({ kind: 'start', text, now: this.now() }, this.recent)
    await this.guarded(async () => {
      // "이거 맡아줘. …": a job, not a command; no learned phrase, no escalation, delegate only
      if (ai && intent === null && isDelegateCue(text)) return this.viaAi(ai, u, null, undefined, false, 'delegate')
      let miss: ToolOutcome | null = null
      if (intent) {
        const o = await this.run(intent)
        if (!isMiss(o)) {
          this.log(u, 'rule', resultOf(o), intent)
          return this.show(o)
        }
        // "유튜브 열어줘" with no YouTube app: the site, before projects
        const site = intent.kind === 'launchApp' ? siteFor(intent.app) : null
        if (site) {
          const asSite: ExecIntent = { kind: 'openSite', ...site }
          const s = await this.run(asSite)
          this.log(u, 'rule', resultOf(s), asSite)
          return this.show(s)
        }
        // "패스믹스 열어줘": the rules read "열어" as an app, but it may be a project
        if (intent.kind === 'launchApp' && /열어/.test(text)) {
          const asProject: ExecIntent = { kind: 'openProject', project: intent.app }
          const p = await this.run(asProject)
          if (!isMiss(p)) {
            this.log(u, 'rule', resultOf(p), asProject)
            return this.show(p)
          }
        }
        // Whisper may have misspelled the name: try the one close known name (never for speech
        // without the wake word, which may be a video, unless aiOnNameMiss)
        const nameHelp = allowAsk || opts.aiOnNameMiss === true
        if (nameHelp) ai = this.deps.ai
        let guessed = nameHelp ? await this.withGuessedName(intent) : null
        // "하루 열어줘": no app sounds like it, but a project may ("Haru")
        if (nameHelp && !guessed && intent.kind === 'launchApp' && /열어/.test(text))
          guessed = await this.withGuessedName({ kind: 'openProject', project: intent.app })
        if (guessed) {
          this.log(u, 'rule', resultOf(guessed.outcome), guessed.intent)
          // "아니, ○○" fixes a wrong guess and teaches the misheard name (as for an AI answer)
          return this.showCorrectable(guessed.outcome, guessed.kind, guessed.spoken)
        }
        miss = o // a learned phrase or the AI may know the name the rules could not find
      }
      const learned = await this.viaLearned(u, opts.ai !== false)
      if (learned === true) return
      miss ??= learned
      if (ai) return this.viaAi(ai, u, miss, intent?.kind, bigFirst)
      const plainMiss = miss !== null && intent !== null && NO_CANDIDATES_ON_MISS.has(intent.kind)
      if (allowAsk && !plainMiss && (await this.offerCandidates(u))) return
      this.showUnknown(u, miss)
    }, u)
  }

  /**
   * The rules' reading. Spotify never set up (no client id): a play sentence is read as if the
   * Spotify rule did not exist. No later rule reads a 틀어/들려/재생해 sentence (they were null on
   * main), so that is null: the learned phrases and the AI get it as before, and no "Spotify를
   * 연결하면…" line comes up for someone who never wanted Spotify.
   */
  private matchRule(text: string): Intent | null {
    const intent = this.deps.match(text)
    const sp = this.deps.spotify
    if (intent?.kind === 'spotifyPlay' && sp && !this.safely(() => sp.configured())) return null
    return intent
  }

  /**
   * Runs `intent` again with the one known name close to the app/project name that missed.
   * Null when there is no guess or the guess misses too.
   */
  private async withGuessedName(intent: ExecIntent): Promise<{
    intent: ExecIntent
    outcome: ToolOutcome
    kind: AliasKind
    spoken: string
  } | null> {
    const guess = this.deps.guessName
    if (!guess) return null
    let retry: ExecIntent | null = null
    let kind: AliasKind = 'app'
    let spoken = ''
    let name = ''
    if (intent.kind === 'launchApp' || intent.kind === 'closeApp') {
      const g = await guess('app', intent.app)
      if (g) [retry, spoken, name] = [{ ...intent, app: g }, intent.app, g]
    } else if ('project' in intent && typeof intent.project === 'string') {
      const g = await guess('project', intent.project)
      kind = 'project'
      if (g) [retry, spoken, name] = [{ ...intent, project: g } as ExecIntent, intent.project, g]
    }
    if (!retry) return null
    const o = await this.run(retry)
    if (isMiss(o)) return null
    const outcome = withNote(o, `'${name}'${euro(name)} 알아들었어요`)
    return { intent: retry, outcome, kind, spoken }
  }

  /** Neither rules nor anyone else understood: the miss message, or "아직 모르는 명령이에요". */
  private showUnknown(u: Utterance, miss: ToolOutcome | null): void {
    this.log(u, 'none', miss ? 'miss' : 'unknown')
    if (miss) this.show(miss)
    else this.notify(bubble(`아직 모르는 명령이에요: ${u.text}`))
  }

  async handleAction(id: ActionId): Promise<void> {
    if (id === 'copy') return this.copyAnswer()
    if (id === 'showClaude')
      return this.guarded(async () => this.show(await this.deps.showClaude()))
    if (id.startsWith('open:')) return this.openSource(Number(id.slice(5)))
    if (id.startsWith('google:')) return this.googleAction(Number(id.slice(7)))
    if (id.startsWith('watch:')) return void this.safely(() => this.deps.watchers?.act(Number(id.slice(6))))
    if (id.startsWith('agent:')) return this.agentAction(Number(id.slice(6)))
    if (id === 'forget') return this.forgetLast('hotkey')
    if (id === 'agentCancel') {
      const agent = this.deps.agent
      return agent ? this.guarded(async () => this.show(agent.cancel())) : undefined
    }
    if (id.startsWith('reveal:')) return this.revealPick(Number(id.slice(7)))
    if (id.startsWith('pick:')) await this.choose(Number(id.slice(5)))
    else await this.answer(id === 'yes')
  }

  private async googleAction(n: number): Promise<void> {
    const g = this.deps.google
    if (!g) return this.notify(bubble(NOT_CONNECTED))
    await this.guarded(async () => {
      const o = await g.action(n)
      if (o) this.show(o)
    })
  }

  /** A delegated task's result card button: open, folder, or the "모두 해줘" confirm card. */
  private async agentAction(n: number): Promise<void> {
    const a = this.deps.agent
    if (!a) return
    await this.guarded(async () => {
      const o = await a.act(n)
      if (o) this.show(o)
    })
  }

  private copyAnswer(): void {
    this.copyOut(this.lastAnswer?.copyText ?? null)
  }

  private copyOut(text: string | null): void {
    if (text === null) return this.notify(bubble('복사할 게 없어요'))
    this.deps.copy(text)
    this.notify(bubble('복사했어요'))
  }

  /** "글자 크게 해줘", "새 대화", "복사해줘": the sheet by voice. */
  private sheet(op: UiOp, source: SpeechSource): void {
    this.pending = null
    const l = this.deps.learning
    if (l) this.safely(() => l.record({ text: null, source, by: 'rule', kind: 'ui', result: 'ok' }))
    const ui = this.deps.ui
    if (op === 'copyAnswer') return this.copyOut(this.lastAnswer?.copyText ?? ui?.copyText('answer') ?? null)
    if (op === 'copyCode') return this.copyOut(ui?.copyText('code') ?? null)
    if (!ui) return this.notify(bubble('지금은 할 수 없어요'))
    if (op === 'newChat') {
      ui.newChat()
      return this.notify(bubble('새로 시작해요'))
    }
    this.notify(bubble(`글자 크기 ${ui.font(op === 'fontBigger' ? FONT_STEP : -FONT_STEP)}`))
  }

  /** Opens in the browser and leaves the card up so another source can be opened too. */
  private openSource(index: number): void {
    const url = this.lastAnswer?.urls[index]
    if (url && isWebUrl(url)) this.deps.openUrl(url)
  }

  /**
   * Learned phrases that fit the sentence, tried in order. True when one ran; otherwise the
   * first app/project miss they gave (or null), for the AI or the miss message.
   */
  /**
   * `heard`: the wake word was heard or the hotkey pressed. Without it a learned phrase of the kinds
   * transcriptRoute never runs without the wake word (closeApp's "○○ 꺼줘", Spotify's "○○ 틀어줘")
   * does not run either: it may be a video's speech.
   */
  private async viaLearned(u: Utterance, heard: boolean): Promise<true | ToolOutcome | null> {
    const l = this.deps.learning
    if (!l) return null
    let firstMiss: ToolOutcome | null = null
    for (const m of this.safely(() => l.match(u.text)) ?? []) {
      if (!heard && NEVER_WITHOUT_WAKE.has(m.intent.kind)) continue
      const o = await this.run(m.intent)
      if (isMiss(o)) {
        firstMiss ??= o
        // The name was fixed in the phrase, not said: the phrase itself is wrong (the AI may
        // learn the sentence again). A slot phrase only missed on the name said this time.
        if (m.key.startsWith('none|')) this.safely(() => l.forget(m.key))
        continue
      }
      this.safely(() => l.used(m.key))
      this.log(u, 'learned', resultOf(o), m.intent)
      this.showLearned(o, m)
      return true
    }
    return firstMiss
  }

  private showLearned(o: ToolOutcome, m: LearnedMatch): void {
    if ('confirm' in o) return this.showConfirmWithForget(o.confirm, m.key)
    const i = m.intent
    if (i.kind === 'launchApp' || i.kind === 'openProject') {
      // Correctable like an AI command: "아니, ○○" relearns the name said in the slot. A fixed
      // value was never said, so there is no spoken name to make an alias of.
      this.showCorrectable(o, i.kind === 'launchApp' ? 'app' : 'project', m.spoken)
    } else {
      this.show(o)
    }
    this.lastLearned = { key: m.key, at: this.now(), shown: o.present }
  }

  /** The usual confirm card, plus a way to say the learned phrase was misunderstood. */
  private showConfirmWithForget(confirm: PendingAction, key: string): void {
    const prompt = confirm.prompt
    const withForget: Presentation =
      prompt.kind === 'card'
        ? { ...prompt, actions: [...(prompt.actions ?? []), FORGET_BUTTON] }
        : prompt
    this.pending = { action: { ...confirm, prompt: withForget }, at: this.now(), learnedKey: key }
    this.notify(withForget)
  }

  private async viaAi(
    ai: NonNullable<Deps['ai']>,
    u: Utterance,
    miss: ToolOutcome | null,
    ruleKind?: string,
    bigFirst = false,
    force?: 'delegate'
  ): Promise<void> {
    const text = u.text
    const ctx = await ai.context()
    let r = await this.interpret(ai, u, text, ctx, bigFirst ? SONNET : undefined, force)
    // ① Haiku does not know: the bigger model gets one try before the candidate card
    const ruleRead = miss !== null || ruleKind !== undefined
    if (
      r.kind === 'unknown' &&
      !bigFirst &&
      !force &&
      shouldEscalate({ kind: 'haikuUnknown', text, ruleRead }, this.recent)
    ) {
      r = await this.interpret(ai, u, text, ctx, SONNET)
    }
    const unknown = async (fallback?: string): Promise<void> => {
      if (miss && ruleKind && NO_CANDIDATES_ON_MISS.has(ruleKind)) return this.showUnknown(u, miss)
      if (await this.offerCandidates(u)) return
      if (fallback) {
        this.log(u, 'none', 'error')
        return this.notify(bubble(fallback))
      }
      this.showUnknown(u, miss)
    }
    // Without the wake word (aiOnNameMiss) the AI may only fix the name of the command the rules
    // read: another kind, a screen question, an answer or a routine is not taken (ruling 14)
    if (u.noWake && (r.kind === 'answer' || r.kind === 'routine' || (r.kind === 'intent' && r.intent.kind !== ruleKind))) {
      return this.showUnknown(u, miss)
    }
    switch (r.kind) {
      case 'intent':
        if (r.intent.kind === 'askScreen') {
          u.recorded = true // screen() writes the one history line, with this AI call on it
          return this.screen(r.intent, true, u.source, null, 'ai', u.ai)
        }
        if (r.unsure && 'project' in r.intent && r.intent.project) {
          return this.askUnsure(u, r.intent, r.intent.project, r.spokenName)
        }
        return this.runAi(u, r.intent, r.spokenName, ruleKind)
      case 'answer':
        this.log(u, 'ai', 'question')
        return this.showAnswer(r)
      case 'routine':
        this.log(u, 'ai', 'asked')
        return this.defineRoutine({ kind: 'defineRoutine', days: r.days, time: r.time, steps: r.steps }, true, u.source)
      case 'unknown':
        return unknown()
      case 'error':
        if (r.reason === 'failed') {
          console.error('[haru] ai failed:', r.detail)
          return unknown('AI가 응답하지 않아요')
        }
        if (this.noKeyNoticed) return unknown()
        this.noKeyNoticed = true
        this.log(u, 'none', 'unknown')
        return this.notify(bubble(NO_KEY))
    }
  }

  /** One AI call; its cost goes on the sentence's history line. No model: the default (Haiku). */
  private async interpret(
    ai: NonNullable<Deps['ai']>,
    u: Utterance,
    text: string,
    ctx: AiContext,
    model?: string,
    force?: 'delegate'
  ): Promise<AiResult> {
    const at: AiContext = { ...ctx, now: this.now() }
    // Stage 3.5-8: the tools of the integrations this sentence names (at most two) ride along
    const m = this.deps.integrations
    const available = m ? (this.safely(() => m.available()) ?? []) : []
    if (available.length > 0) {
      const exposed = available.map((a) => exposeIntegration(a.spec, a.tools).exposed)
      const picked = integrationsFor(text, exposed, available.map((a) => a.spec))
      if (picked.length > 0) at.integrations = picked
    }
    const opts = { ...(model ? { model } : {}), ...(force ? { force } : {}) }
    const r = Object.keys(opts).length > 0 ? await ai.interpreter.interpret(text, at, opts) : await ai.interpreter.interpret(text, at)
    if (r.usage) (u.ai ??= []).push({ model: r.usage.model, ms: r.usage.ms, usd: r.usage.usd })
    if (model) console.log('[haru] escalated to', model, r.kind)
    // The API refused these integrations' tool schemas: they rest until restarted from the tray
    // (two on the request: which one was refused is not known, both rest saying so)
    const rejected = r.rejectedIntegrations ?? []
    if (m) for (const name of rejected) this.safely(() => m.markSchemaRejected(name, rejected.length > 1))
    // A call of an integration or tool not available now is like a sentence nobody understood
    if (r.kind === 'intent' && r.intent.kind === 'integrationCall' && !this.integrationTool(r.intent)) {
      return { kind: 'unknown' }
    }
    return r
  }

  /** The last sentence was turned down ("아니", "잘못 알아들었어", a correction). */
  private markNo(): void {
    const r = this.recent[this.recent.length - 1]
    if (r && this.now() - r.at <= REPEAT_WINDOW_MS) r.outcome = 'no'
  }

  private remember(u: Utterance, result: HistoryResult): void {
    const norm = normalizePhrase(u.text)
    if (norm === '') return
    this.recent.push({ norm, at: this.now(), outcome: OUTCOME[result] ?? 'other' })
    if (this.recent.length > MAX_RECENT) this.recent.shift()
  }

  /** Learns the sentence; never throws (a failed save must not hide what already ran). */
  private learnPhrase(text: string, intent: ExecIntent, spokenName?: string): string | null {
    const l = this.deps.learning
    if (!l || NOT_LEARNED.has(intent.kind)) return null
    return this.safely(() => l.learn(text, intent, spokenName)) ?? null
  }

  private safely<T>(fn: () => T): T | undefined {
    try {
      return fn()
    } catch (e) {
      console.error('[haru] learning failed:', e)
      return undefined
    }
  }

  private learnedNote(text: string): string {
    const s = said(text)
    return `'${s}'${eul(s)} 기억했어요`
  }

  private async runAi(
    u: Utterance,
    intent: ExecIntent,
    spokenName?: string,
    ruleKind?: string
  ): Promise<void> {
    // Never from speech without the wake word, whoever read it (transcriptRoute's own set)
    if (u.noWake && NEVER_WITHOUT_WAKE.has(intent.kind)) return this.showUnknown(u, null)
    const text = u.text
    // The rules read the same command and only missed the name: the alias is enough.
    const mayLearn = ruleKind !== intent.kind
    const learn = (): string | null =>
      mayLearn ? this.learnPhrase(text, intent, spokenName) : null
    if (intent.kind !== 'launchApp' && intent.kind !== 'openProject') {
      let o = await this.run(intent, { said: text }) // ports and servers: same cards as by rule
      this.log(u, 'ai', resultOf(o), intent)
      if ('confirm' in o) {
        this.show(o)
        if (this.pending && mayLearn) Object.assign(this.pending, { learn, learnText: text })
        return
      }
      const key = this.didWork(intent, o) ? learn() : null
      if (key) o = withNote(o, this.learnedNote(text))
      this.showLate(o)
      return this.justLearned(key, o)
    }
    const kind: AliasKind = intent.kind === 'launchApp' ? 'app' : 'project'
    const target = intent.kind === 'launchApp' ? intent.app : intent.project
    let o = await this.run(intent)
    this.log(u, 'ai', resultOf(o), intent)
    if ('present' in o && o.ok) {
      const key = learn()
      if (spokenName && target && normalizeAlias(spokenName) !== normalizeAlias(target)) {
        this.deps.learnAlias(kind, spokenName, target)
        o = withNote(o, `'${spokenName}'${eul(spokenName)} 기억했어요`)
      } else if (key) {
        o = withNote(o, this.learnedNote(text))
      } else {
        o = withNote(o, 'AI가 알아들었어요')
      }
      this.showCorrectable(o, kind, spokenName)
      return this.justLearned(key, o)
    }
    this.showCorrectable(o, kind, spokenName)
  }

  /**
   * The AI picked a project by its description, not its name: "'blog' 말하는 거죠?" first.
   * Yes runs it and, if it worked, remembers what was said as the project's alias.
   */
  private askUnsure(u: Utterance, intent: ExecIntent, project: string, spokenName?: string): void {
    const run = async (): Promise<ToolOutcome> => {
      let o = await this.run(intent)
      const alias =
        spokenName !== undefined && normalizeAlias(spokenName) !== normalizeAlias(project)
      if (alias && this.didWork(intent, o)) {
        this.deps.learnAlias('project', spokenName, project)
        o = withNote(o, `'${spokenName}'${eul(spokenName)} 기억했어요`)
      }
      return o
    }
    const prompt: Presentation = {
      kind: 'card',
      title: `'${project}' 말하는 거죠?`,
      rows: [],
      actions: [
        { id: 'yes', label: '네' },
        { id: 'no', label: '아니요' }
      ]
    }
    this.log(u, 'ai', 'asked', intent)
    this.show({ confirm: { prompt, run } })
  }

  /**
   * Whether a command really ran: not a miss, and a project command found its project
   * ("어느 프로젝트인지 모르겠어요" is no success to learn from).
   */
  private didWork(intent: ExecIntent, o: ToolOutcome): boolean {
    if (isMiss(o)) return false
    return NO_PROJECT.has(intent.kind) || this.lastRunProject !== null
  }

  /** A phrase just learned can be forgotten like a learned phrase just used. Call after showing. */
  private justLearned(key: string | null, o: ToolOutcome): void {
    if (key && 'present' in o) this.lastLearned = { key, at: this.now(), shown: o.present }
  }

  /**
   * Nobody understood: a card of commands the user may have meant. Picking one runs it and
   * learns the sentence. False when there is nothing to offer.
   */
  private async offerCandidates(u: Utterance): Promise<boolean> {
    const l = this.deps.learning
    if (!l) return false
    let cands: Candidate[]
    try {
      cands = await l.candidates(u.text)
    } catch (e) {
      console.error('[haru] candidates failed:', e)
      return false
    }
    if (cands.length === 0) return false
    const text = u.text
    const choices = cands.map((c) => async (): Promise<ToolOutcome> => {
      const o = await this.run(c.intent)
      if (!this.didWork(c.intent, o)) return o
      const entry = { text, source: u.source, by: 'card' as const, kind: c.intent.kind }
      this.safely(() => l.record({ ...entry, ...this.detail(c.intent), result: resultOf(o) }))
      const key = this.learnPhrase(text, c.intent)
      this.learnedByChoice = key
      return key && 'present' in o ? withNote(o, this.learnedNote(text)) : o
    })
    const shown = said(text)
    const card: Presentation = {
      kind: 'card',
      title: `'${shown}'${eul(shown)} 못 알아들었어요`,
      rows: cands.map((c, i) => ({ label: `${i + 1}번`, value: c.label })),
      actions: [
        ...cands.map((_, i) => ({ id: `pick:${i}` as const, label: `${i + 1}번` })),
        { id: 'no', label: '취소' }
      ]
    }
    this.log(u, 'none', 'unknown')
    // "응" says nothing about which one: only a number (or its button) picks.
    const run = async (): Promise<Presentation> => bubble('몇 번인지 골라 주세요')
    this.pending = { action: { prompt: card, run, choices }, at: this.now() }
    this.notify(card)
    return true
  }

  /** "기억해: …": saved without a card; "잘못 알아들었어" within 5 minutes takes it back. */
  private keepRule(text: string): void {
    this.pending = null
    const saved = this.deps.rules ? this.safely(() => this.deps.rules!.add(text)) : null
    if (!saved) return this.notify(bubble('이건 기억하지 않았어요'))
    const shown = bubble(`기억할게요: ${saved}`)
    this.notify(shown)
    this.lastRule = { text: saved, at: this.now(), shown }
  }

  private showRules(): void {
    const list = this.deps.rules ? (this.safely(() => this.deps.rules!.list()) ?? []) : []
    if (list.length === 0) return this.notify(bubble('기억한 게 없어요'))
    this.notify({
      kind: 'card',
      title: `기억한 것 ${list.length}개`,
      rows: list.map((value, i) => ({ label: `${i + 1}번`, value })),
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    })
  }

  private forgetRule(i: { index: number } | { text: string }): void {
    const r = this.deps.rules
    const gone = r
      ? this.safely(() => ('index' in i ? r.removeAt(i.index) : r.removeText(i.text)))
      : null
    if (gone) return this.notify(bubble(`'${gone}' 잊었어요`))
    if ('index' in i) return this.notify(bubble(`${i.index + 1}번 기억은 없어요`))
    this.notify(bubble(`'${i.text}'에 대한 기억은 없어요`))
  }

  /**
   * "'집중 모드'라고 하면 A하고 B": each step read by the rules, else by the AI alone (Haiku), then a
   * card listing the steps; yes saves. Steps that ask first (port kill, event) are refused.
   */
  private async defineMacro(name: string, steps: string[], allowAi: boolean, source: SpeechSource): Promise<void> {
    this.pending = null
    const m = this.deps.macros
    if (!m) return this.notify(bubble('묶음을 만들 수 없어요'))
    if (this.deps.match(name)) {
      return this.notify(bubble(`'${name}'${name.endsWith('켜') ? '는' : eun(name)} 다른 명령과 겹쳐서 이름으로 쓸 수 없어요`))
    }
    const intents = await this.readSteps(name, 'defineMacro', steps, allowAi, source)
    if (typeof intents === 'string') {
      return this.notify(bubble(`'${intents}'${eul(intents)} 알아듣지 못해서 묶음을 만들지 않았어요`))
    }
    const asks = confirmSteps(intents, (i) => this.integrationReads(i))
    if (asks) return this.notify(bubble(`확인이 필요한 명령(${asks})은 묶을 수 없어요`))
    if (fixedReminder(intents)) return this.notify(bubble('시각을 정한 알림은 묶을 수 없어요'))
    const prompt: Presentation = {
      kind: 'card',
      title: `'${name}'${euro(name)} 이렇게 할까요?`,
      rows: intents.map((i, n) => ({ label: `${n + 1}`, value: stepLabel(i) })),
      actions: [
        { id: 'yes', label: '만들기' },
        { id: 'no', label: '취소' }
      ]
    }
    const run = async (): Promise<Presentation> => {
      m.save(name, intents)
      return bubble(`'${name}' 묶음을 만들었어요. '${name}'라고 하면 돼요`)
    }
    this.show({ confirm: { prompt, run } })
  }

  /** Runs every step in order; one that misses or asks first does not stop the rest. */
  private async runMacro(macro: Macro, source: SpeechSource, allowAi: boolean): Promise<void> {
    this.pending = null
    const rows = await this.runSteps(macro.steps, allowAi)
    const l = this.deps.learning
    if (l) this.safely(() => l.record({ text: macro.name, source, by: 'rule', kind: 'macro', result: 'ok' }))
    this.notify({ kind: 'card', title: `'${macro.name}' 실행했어요`, rows })
  }

  /**
   * Reads each step sentence by the rules, then the AI (when allowed). The commands, or the
   * first step neither could read. AI calls go into the history like any other.
   */
  private async readSteps(
    name: string,
    kind: 'defineMacro' | 'defineRoutine',
    steps: string[],
    allowAi: boolean,
    source: SpeechSource
  ): Promise<ExecIntent[] | string> {
    const intents: ExecIntent[] = []
    const u: Utterance = { text: name, source, recorded: false }
    const keep = (): void => {
      const l = this.deps.learning
      if (!u.ai || !l) return
      this.safely(() => l.record({ text: name, source: u.source, by: 'ai', kind, result: 'ok', ai: u.ai }))
    }
    for (const step of steps) {
      const read = this.matchRule(step)
      let intent: ExecIntent | null = read && isExec(read) ? read : null
      // "물 마시라고 알려줘" in a routine: a reminder at the routine's own time
      const notice = !intent && kind === 'defineRoutine' ? parseNotice(step) : null
      if (notice) intent = { kind: 'setReminder', at: 0, label: notice.label, inMs: 0 }
      const ai = this.deps.ai
      if (!intent && allowAi && ai) {
        const r = await this.interpret(ai, u, step, await ai.context())
        if (r.kind === 'intent') intent = r.intent
      }
      if (!intent) {
        keep()
        return step
      }
      intents.push(intent)
    }
    keep()
    return intents
  }

  /** Runs every step in order; one that misses or asks first does not stop the rest. */
  /** `allowAi`: false for a macro heard without the wake word (no AI call at all). */
  private async runSteps(steps: ExecIntent[], allowAi = true): Promise<CardRow[]> {
    const rows: CardRow[] = []
    for (const [n, step] of steps.entries()) {
      let result: string
      try {
        const o = await this.run(step, allowAi ? { step: true } : { step: true, noAi: true })
        result =
          'confirm' in o
            ? STEP_SKIPPED
            : // an integration's answer is in the card's rows; its title is only the label
              step.kind === 'integrationCall' && o.present.kind === 'card'
              ? o.present.rows.map((r) => r.value).join(' ')
              : presentationText(o.present)
      } catch (e) {
        result = `문제가 생겼어요: ${e instanceof Error ? e.message : String(e)}`
      }
      rows.push({ label: `${n + 1}`, value: `${stepLabel(step)} — ${result}` })
    }
    return rows
  }

  /** "평일 8시마다 일정 요약해줘": a card of the steps; saved on yes (like a macro). */
  private async defineRoutine(
    r: Extract<Intent, { kind: 'defineRoutine' }>,
    allowAi: boolean,
    source: SpeechSource
  ): Promise<void> {
    this.pending = null
    const book = this.deps.routines
    if (!book) return this.notify(bubble('루틴을 만들 수 없어요'))
    const label = routineLabel(r.days, r.time)
    const intents = await this.readSteps(label, 'defineRoutine', r.steps, allowAi, source)
    if (typeof intents === 'string') {
      return this.notify(bubble(`'${intents}'${eul(intents)} 알아듣지 못해서 루틴을 만들지 않았어요`))
    }
    const asks = confirmSteps(intents, (i) => this.integrationReads(i))
    if (asks) return this.notify(bubble(`확인이 필요한 명령(${asks})은 루틴에 넣을 수 없어요`))
    if (fixedReminder(intents)) return this.notify(bubble('시각을 정한 알림은 루틴에 넣을 수 없어요'))
    const prompt: Presentation = {
      kind: 'card',
      title: `${label}마다 이렇게 할까요?`,
      rows: intents.map((i, n) => ({ label: `${n + 1}`, value: stepLabel(i) })),
      actions: [
        { id: 'yes', label: '만들기' },
        { id: 'no', label: '취소' }
      ]
    }
    const run = async (): Promise<Presentation> => {
      const saved = book.add({ days: r.days, time: r.time, steps: intents, label })
      return bubble(saved === 'full' ? '루틴이 20개라 더 만들 수 없어요' : `${label} 루틴을 만들었어요`)
    }
    this.show({ confirm: { prompt, run } })
  }

  private showRoutines(): void {
    const list = this.deps.routines ? (this.safely(() => this.deps.routines!.list()) ?? []) : []
    if (list.length === 0) return this.notify(bubble('만든 루틴이 없어요'))
    this.notify({
      kind: 'card',
      title: `루틴 ${list.length}개`,
      rows: list.map((r, i) => ({ label: `${i + 1}번`, value: `${r.label} · ${r.steps.map(stepLabel).join(', ')}` })),
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    })
  }

  private forgetRoutine(index: number): void {
    const gone = this.deps.routines ? this.safely(() => this.deps.routines!.remove(index)) : null
    this.notify(bubble(gone ? `${gone.label} 루틴을 지웠어요` : `${index}번 루틴은 없어요`))
  }

  /** Called every second (Scheduler): routines whose time has come run now, no AI. */
  async checkRoutines(): Promise<void> {
    const book = this.deps.routines
    if (!book) return
    const due = this.safely(() => book.due(new Date(this.now()))) ?? []
    for (const r of due) await this.runRoutine(r)
  }

  /** Runs a routine's steps; the result is one card, shown when no card waits for an answer. */
  async runRoutine(r: Routine): Promise<void> {
    const rows = await this.runSteps(r.steps)
    const l = this.deps.learning
    if (l) this.safely(() => l.record({ text: null, source: 'hotkey', by: 'rule', kind: 'routine', result: 'ok' }))
    this.notifyWhenFree({ kind: 'card', title: `'${r.label}' 루틴 실행했어요`, rows, holdMs: HOLD_MS })
  }

  private showMacros(): void {
    const list = this.deps.macros ? (this.safely(() => this.deps.macros!.list()) ?? []) : []
    if (list.length === 0) return this.notify(bubble('만든 묶음이 없어요'))
    this.notify({
      kind: 'card',
      title: `묶음 ${list.length}개`,
      rows: list.map((m) => ({ label: m.name, value: m.steps.map(stepLabel).join(', ') })),
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    })
  }

  private forgetMacro(name: string): void {
    const gone = this.deps.macros ? this.safely(() => this.deps.macros!.remove(name)) : null
    this.notify(bubble(gone ? `'${gone}' 묶음을 지웠어요` : `'${name}' 묶음은 없어요`))
  }

  /** "잘못 알아들었어", the forget button, or a bare "아니" right after a learned phrase. */
  private forgetLast(source: SpeechSource): void {
    const l = this.deps.learning
    const p = this.pending
    const rule = this.lastRule
    if (!p && rule && this.now() - rule.at < FORGET_TTL_MS && this.deps.rules) {
      this.lastRule = null
      this.safely(() => this.deps.rules!.removeText(rule.text))
      return this.notify(bubble(FORGOT))
    }
    if (p && !p.learnedKey) {
      // A card no learned phrase brought up: "잘못 알아들었어" is a no to it.
      void this.answer(false, source)
      return
    }
    const key = p ? p.learnedKey : this.freshLearned(FORGET_TTL_MS)?.key
    if (!l || !key || (p && this.now() - p.at >= CONFIRM_TTL_MS)) {
      this.pending = null
      return this.notify(bubble('잊을 게 없어요'))
    }
    this.pending = null
    this.lastLearned = null
    this.markNo()
    this.safely(() => l.forget(key))
    this.safely(() => l.record({ text: null, source, by: 'none', result: 'forgot' }))
    this.notify(bubble(FORGOT))
  }

  private freshLearned(ttl = CORRECTION_TTL_MS): LastLearned | null {
    const l = this.lastLearned
    return l && this.now() - l.at < ttl ? l : null
  }

  /** Game phrases: not learned, not sent to the AI, not recorded with a sentence. */
  private game(
    intent: Extract<Intent, { kind: 'markGame' | 'gameMode' }>,
    source: SpeechSource
  ): void {
    const g = this.deps.games
    const l = this.deps.learning
    const record = (result: HistoryResult): void => {
      if (l) this.safely(() => l.record({ text: null, source, by: 'rule', kind: intent.kind, result }))
    }
    if (!g) {
      record('miss')
      return this.notify(bubble('게임 모드를 쓸 수 없어요'))
    }
    if (intent.kind === 'gameMode') {
      record('ok')
      return this.safely(() => g.mode(intent.on))
    }
    const exe = this.safely(() => g.mark(intent.game))
    record(exe ? 'ok' : 'miss')
    if (!exe) return this.notify(bubble('어떤 프로그램인지 모르겠어요'))
    this.notify(
      bubble(intent.game ? `게임으로 기억할게요: ${exe}` : `게임이 아닌 걸로 기억할게요: ${exe}`)
    )
  }

  /**
   * "복사한 거 보여줘" / "복사한 거 영어로". The text goes to the AI only for this one sentence, said
   * with the wake word or hotkey; it is never kept, and the history has neither text nor instruction.
   */
  private async copied(
    c: Extract<Intent, { kind: 'clipboard' }>,
    allowAi: boolean,
    source: SpeechSource
  ): Promise<void> {
    this.pending = null
    let text = ''
    try {
      text = this.deps.clipboard ? await this.deps.clipboard.read() : ''
    } catch (e) {
      console.error('[haru] clipboard read failed:', e)
    }
    const l = this.deps.learning
    const record = (by: HandledBy, result: HistoryResult): void => {
      if (l) this.safely(() => l.record({ text: null, source, by, kind: 'clipboard', result }))
    }
    if (text.trim() === '') {
      record('rule', 'miss')
      return this.notify(bubble('복사한 글이 없어요'))
    }
    const card = (lines: string[], copyText: string): void => {
      const p: Presentation = {
        kind: 'card',
        title: '복사한 글',
        rows: lines.map((value) => ({ label: '', value })),
        actions: [{ id: 'copy', label: '복사' }],
        holdMs: ANSWER_HOLD_MS,
        dismiss: true
      }
      this.notify(p)
      this.lastAnswer = { copyText, urls: [], shown: p }
    }
    if (c.op === 'show') {
      record('rule', 'ok')
      const shown = text.length > CLIPBOARD_SHOW_CHARS ? text.slice(0, CLIPBOARD_SHOW_CHARS) + '…' : text
      return card([shown], text)
    }
    const ask = this.deps.askText
    if (!allowAi || !ask) {
      record('none', 'unknown')
      return this.notify(bubble(allowAi ? NO_KEY : '이 말은 "하루야"라고 부르고 말해 주세요'))
    }
    const sent = text.slice(0, CLIPBOARD_MAX_CHARS)
    const answer = await ask(CLIPBOARD_SYSTEM, `지시: ${c.instruction}\n\n글:\n${sent}`, 2_000)
    if (answer === null) {
      record('none', 'error')
      return this.notify(bubble(this.deps.noAiKey?.() ? NO_KEY : 'AI가 답하지 못했어요'))
    }
    record('ai', 'ok')
    const result = plainText(answer)
    const lines = result
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '')
    card(text.length > CLIPBOARD_MAX_CHARS ? [...lines, '앞부분만 봤어요'] : lines, result)
  }

  /** Reminders and timers (stage 3.5-4): set, show, cancel; a command for later is refused. */
  private timer(intent: Extract<ExecIntent, { kind: 'setReminder' | 'showTimers' | 'cancelTimer' | 'laterCommand' }>): ToolOutcome {
    const say = (text: string): ToolOutcome => ({ present: bubble(text) })
    if (intent.kind === 'laterCommand') return say("나중에 하는 명령은 아직 못 해요. '10분 뒤에 알려줘'는 돼요")
    const book = this.deps.timers
    if (!book) return say(NO_TIMERS)
    switch (intent.kind) {
      case 'setReminder': {
        if (intent.tooFar) return say('일주일 안의 알림만 맞출 수 있어요. 더 먼 것은 일정으로 넣어 주세요')
        const t = book.add(intent.inMs !== undefined ? this.now() + intent.inMs : intent.at, intent.label)
        if (t === 'full') return say('알림이 20개라 더 맞출 수 없어요')
        return { present: bubble(`${this.clock(t.at)}에 알려 드릴게요${t.label ? `: ${t.label}` : ''}`), ok: true }
      }
      case 'showTimers': {
        const list = book.list()
        if (list.length === 0) return say('맞춰 둔 알림이 없어요')
        return {
          present: {
            kind: 'card',
            title: `알림 ${list.length}개`,
            rows: list.map((t, i) => ({
              label: `${i + 1}번`,
              value: `${this.clock(t.at)}${t.label ? ` ${t.label}` : ''} · ${spanText(t.at - this.now())} 남음`
            }))
          }
        }
      }
      case 'cancelTimer': {
        const t = book.cancel(intent.index)
        if (!t) return say('취소할 알림이 없어요')
        return say(`${this.clock(t.at)}${t.label ? ` ${t.label}` : ''} 알림을 취소했어요`)
      }
    }
  }

  /** Watching (stage 3.5-4): a download, a window, a text; a build or Claude Code is told apart. */
  private async watch(intent: Extract<ExecIntent, { kind: 'watch' | 'showWatches' | 'stopWatch' }>): Promise<ToolOutcome> {
    const say = (text: string, ok?: true): ToolOutcome => ({ present: bubble(text), ...(ok ? { ok } : {}) })
    const w = this.deps.watchers
    if (intent.kind === 'watch') {
      const s = intent.spec
      if (s.kind === 'build') {
        return this.deps.tasksRunning?.()
          ? say('끝나면 알려 드릴게요', true)
          : say("하루가 돌린 빌드·테스트만 알 수 있어요. 터미널에 뜨는 글로 볼까요? 예: '완료 뜨면 알려줘'")
      }
      if (s.kind === 'claude') {
        return this.deps.claudeNotifyOn?.()
          ? say('끝나면 알려 드릴게요', true)
          : say("Claude Code 알림이 꺼져 있어요. 트레이에서 'Claude Code 알림'을 켜 주세요")
      }
      if (s.kind === 'codex') return say('Codex는 아직 못 봐요')
      if (!w) return say(NO_WATCH)
      const target = s.kind === 'download' ? null : (this.safely(() => this.deps.watchTarget?.() ?? null) ?? null)
      if (s.kind !== 'download' && !target) return say('어느 창인지 모르겠어요. 그 창을 앞에 두고 다시 말해 주세요')
      return say(await w.add(s, target))
    }
    if (!w) return say(NO_WATCH)
    if (intent.kind === 'showWatches') {
      const list = w.list()
      if (list.length === 0) return say('지켜보는 게 없어요')
      return {
        present: {
          kind: 'card',
          title: `지켜보는 것 ${list.length}개`,
          rows: list.map((x, i) => ({ label: `${i + 1}번`, value: `${x.label} · ${spanText(this.now() - x.since)}째` }))
        }
      }
    }
    const n = w.stop(intent.index)
    if (n === 0) return say(intent.index === null ? '지켜보는 게 없어요' : `${intent.index}번은 지켜보고 있지 않아요`)
    return say(`${n}개 그만 볼게요`)
  }

  /** "10:10", or "12/8 09:00" when not today. */
  private clock(at: number): string {
    const d = new Date(at)
    const today = new Date(this.now())
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    return d.toDateString() === today.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
  }

  /**
   * Called every second (Scheduler): reminders whose time has come. Those shown late (Haru was
   * off or asleep) are gathered in one bubble; a day-old one is dropped. Held and pushed past
   * an open card (priority), like a verification code.
   */
  checkTimers(): void {
    const book = this.deps.timers
    if (!book) return
    const now = this.now()
    const due = book.due().filter((t) => now - t.at <= MISSED_MAX_MS)
    if (due.length === 0) return
    const late = due.some((t) => now - t.at > LATE_MS)
    let text: string
    if (late) text = `놓친 알림: ${due.map((t) => `${t.label || '알림'}(${this.clock(t.at)})`).join(', ')}`
    else if (due.length > 1) text = `알림: ${due.map((t) => t.label || '시간 됐어요').join(', ')}`
    else text = this.reminderText(due[0])
    this.notifyWhenFree({ kind: 'bubble', text, holdMs: HOLD_MS }, { priority: true })
  }

  private reminderText(t: TimerEntry): string {
    if (t.label) return `알림: ${t.label} (${this.clock(t.createdAt)}에 맞춤)`
    const span = t.at - t.createdAt
    // a timer says how long; a clock-time reminder set hours before says the time
    return span < 3 * 3_600_000 ? `${spanText(span)} 됐어요` : `알림 시간이에요 (${this.clock(t.at)})`
  }

  /** "16 곱하기 5는?": a card with a copy button. The history keeps neither the sentence nor the sum. */
  private showCalc(c: Extract<Intent, { kind: 'calc' }>, source: SpeechSource): void {
    this.pending = null
    const l = this.deps.learning
    if (l) this.safely(() => l.record({ text: null, source, by: 'rule', kind: 'calc', result: 'ok' }))
    if (c.value === null) return this.notify(bubble('0으로 나눌 수 없어요'))
    const result = String(c.value)
    const card: Presentation = {
      kind: 'card',
      title: `${c.expr} = ${result}`,
      rows: [],
      actions: [{ id: 'copy', label: '복사' }],
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    }
    this.notify(card)
    this.lastAnswer = { copyText: result, urls: [], shown: card }
  }

  private showStats(): void {
    const l = this.deps.learning
    const s = l?.stats() ?? { phrases: 0, noAiRate: null }
    const rate =
      s.noAiRate === null ? '' : `, 최근 7일 AI 없이 처리한 비율 ${Math.round(s.noAiRate * 100)}%`
    // what the commands handled without AI would have cost with it (the AI's median time and price)
    const b = l?.budget?.()
    const n = s.local7d ?? 0
    const saved =
      n > 0 && b && b.calls > 0 && b.medianMs !== null && b.medianUsd !== null
        ? `, 아낀 시간 약 ${duration(n * b.medianMs)} · 약 ${dollars(n * b.medianUsd)}`
        : ''
    this.notify(bubble(`배운 표현 ${s.phrases}개${rate}${saved}`))
  }

  /** "얼마나 빨라?" and the tray's "음성 상태 보기": the last 7 days' speed and ear stats. */
  showVoiceStats(): void {
    const v = this.deps.voiceStats ? this.safely(() => this.deps.voiceStats!.summary(7)) : null
    if (!v || v.recordings === 0) return this.notify(bubble('아직 잰 기록이 없어요'))
    const times = (m: { firstMs: number | null; doneMs: number | null }): string =>
      m.firstMs === null && m.doneMs === null
        ? '기록 없음'
        : `첫 반응 ${secs(m.firstMs)} · 끝 ${secs(m.doneMs)}`
    const same = v.early > 0 ? ` (같게 들음 ${Math.round((v.earlySame / v.early) * 100)}%)` : ''
    const empty = v.emptyRate === null ? '-' : `${Math.round(v.emptyRate * 100)}%`
    const rows = [
      { label: '빠른 길', value: times(v.fast) },
      { label: 'AI', value: times(v.ai) },
      { label: '미리 실행', value: `${v.early}번${same}` },
      { label: '빈 받아쓰기', value: `${empty} (목표 3%)` },
      { label: '걸러 낸 환각', value: `${v.hallucinations}번` }
    ]
    if (v.ignored > 0) rows.push({ label: '넘긴 말', value: `${v.ignored}개` })
    this.notify({
      kind: 'card',
      title: '음성 상태 (최근 7일)',
      rows,
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    })
  }

  private showBudget(): void {
    const b = this.deps.learning?.budget?.()
    if (!b || b.calls === 0 || b.medianUsd === null || b.medianMs === null) {
      return this.notify(bubble('아직 AI를 쓴 기록이 없어요'))
    }
    const slow = b.medianMs > TARGET_MS
    const dear = b.medianUsd > TARGET_USD
    const over =
      slow && dear ? ' (목표보다 느리고 비싸요)' : slow ? ' (목표보다 느려요)' : dear ? ' (목표보다 비싸요)' : ''
    const secs = (b.medianMs / 1000).toFixed(1)
    this.notify(
      bubble(`최근 ${b.calls}번 중앙값 ${dollars(b.medianUsd)} · ${secs}초, 이번 달 ${dollars(b.monthUsd)}${over}`)
    )
  }

  /** History fields for a command: its value and the project it ran on. */
  private detail(intent: ExecIntent): Pick<HistoryEntry, 'value' | 'project' | 'integration'> {
    if (intent.kind === 'integrationCall') return { integration: intent.integration }
    const value = valueOf(intent)
    const project = NO_PROJECT.has(intent.kind) ? null : this.lastRunProject
    return { ...(value !== undefined ? { value } : {}), ...(project ? { project } : {}) }
  }

  private screenFollowUp(text: string, last: { at: number } | null): boolean {
    if (!last || this.now() - last.at > SCREEN_FOLLOW_MS) return false
    if (text.trim().length > SCREEN_FOLLOW_MAX_CHARS) return false
    if (!isScreenFollowUp(text)) return false
    const l = this.deps.learning
    return !(l && (this.safely(() => l.match(text)) ?? []).length > 0)
  }

  /**
   * A question about the screen (stage 3.5-6): one photo of the mouse's monitor, one AI call, an
   * answer card and, for "where", a ring on screen. Only with the wake word or hotkey. The photo
   * stays in memory; the history gets the kind, never the question.
   */
  private async screen(
    q: { question: string; where: boolean },
    allowAi: boolean,
    source: SpeechSource,
    previous: { question: string; answer: string; at: number } | null,
    by: HandledBy = 'rule',
    spent: AiSpend[] = []
  ): Promise<void> {
    this.pending = null
    const ai = [...spent]
    const l = this.deps.learning
    const record = (who: HandledBy, result: HistoryResult): void => {
      if (l)
        this.safely(() =>
          l.record({ text: null, source, by: who, kind: 'askScreen', result, ...(ai.length ? { ai } : {}) })
        )
    }
    if (!allowAi) {
      record('none', 'unknown')
      return this.notify(bubble(SAY_WAKE_WORD))
    }
    const tools = this.deps.screen
    const ask = this.deps.askScreen
    let shot: Shot | null = null
    try {
      shot = tools ? await tools.capture() : null
    } catch (e) {
      console.error('[haru] screen capture failed:', e)
    }
    if (!tools || !shot) {
      record('none', 'error')
      return this.notify(bubble(SCREEN_SHOT_FAILED))
    }
    if (!ask) {
      record('none', 'error')
      return this.notify(bubble(SCREEN_NO_KEY))
    }
    const fresh = previous && this.now() - previous.at <= SCREEN_FOLLOW_MS ? previous : null
    const reply = await ask({
      image: shot.image,
      mediaType: shot.mediaType,
      width: shot.width,
      height: shot.height,
      question: q.question,
      mouse: shot.mouse,
      where: q.where,
      ...(fresh ? { previous: { question: fresh.question, answer: fresh.answer } } : {})
    })
    if (reply.usage) ai.push({ model: reply.usage.model, ms: reply.usage.ms, usd: reply.usage.usd })
    if (reply.kind === 'error') {
      record('none', 'error')
      return this.notify(bubble(reply.reason === 'noKey' ? SCREEN_NO_KEY : SCREEN_FAILED))
    }
    const answer = plainText(reply.text)
    const card: Presentation = {
      kind: 'card',
      title: '화면',
      rows: answer
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s !== '')
        .map((value) => ({ label: '', value })),
      actions: [{ id: 'copy', label: '복사' }],
      holdMs: ANSWER_HOLD_MS,
      dismiss: true
    }
    record(by, 'ok')
    this.notify(card)
    this.lastAnswer = { copyText: answer, urls: [], shown: card }
    this.lastScreen = { question: q.question, answer, at: this.now() }
    // after the card: the card's own notify would clear the ring
    const taken = shot
    if (reply.point) this.safely(() => tools.point(taken, reply.point!))
  }

  /** Records the sentence once, by whoever handled it. */
  private log(u: Utterance, by: HandledBy, result: HistoryResult, intent?: ExecIntent): void {
    if (u.recorded) return
    u.recorded = true
    this.logged = { by, at: this.now() }
    this.remember(u, result)
    const l = this.deps.learning
    if (!l) return
    this.safely(() =>
      l.record({
        // A Google command's sentence holds an event title or date: like questions, kept out
        text: u.secret || (intent && NOT_LEARNED.has(intent.kind)) ? null : u.text,
        source: u.source,
        by,
        ...(intent ? { kind: intent.kind, ...this.detail(intent) } : {}),
        result,
        ...(u.ai ? { ai: u.ai } : {})
      })
    )
  }

  /** "아니, ○○": run the same kind of command on the corrected name, and relearn the alias. */
  private async correct(
    last: LastAi,
    name: string,
    source: SpeechSource,
    allowAi = true
  ): Promise<void> {
    this.markNo()
    // A phrase learned with the name fixed in it ran the wrong target: forget it.
    const fixedLearned = this.freshLearned()?.key.startsWith('none|') ? this.freshLearned() : null
    let o: ToolOutcome
    let target: string
    if (last.kind === 'app') {
      o = await this.deps.launchApp(name)
      target = name
    } else {
      const r = await this.deps.resolveProject(name)
      if ('error' in r) {
        o = { present: bubble(r.error), miss: true }
        target = name
      } else {
        this.deps.rememberProject(r.project)
        o = await this.deps.openProject(r.project)
        target = r.project.name
      }
    }
    if ('present' in o && o.miss) {
      // ③ the rules and aliases cannot find the corrected name: the bigger model reads it
      if (allowAi && this.deps.ai && (await this.correctWithAi(this.deps.ai, last, name, source))) return
      return this.notify(bubble(`'${name}'${eul(name)} 못 찾았어요`))
    }
    const l = this.deps.learning
    if (l) this.safely(() => l.record({ text: null, source, by: 'none', result: 'corrected' }))
    if (l && fixedLearned) this.safely(() => l.forget(fixedLearned.key))
    const spoken = last.spokenName
    if ('present' in o && o.ok && spoken) {
      this.deps.learnAlias(last.kind, spoken, target)
      o = withNote(o, `'${spoken}'${eul(spoken)} ${name}${euro(name)} 고쳤어요`)
    }
    this.showCorrectable(o, last.kind, spoken)
  }

  /**
   * "아니, ○○" with a name nobody knows: Sonnet reads "○○ 켜줘/열어줘" against the real app and
   * project lists. True when it found the same kind of command (run, and its alias learned).
   */
  private async correctWithAi(
    ai: NonNullable<Deps['ai']>,
    last: LastAi,
    name: string,
    source: SpeechSource
  ): Promise<boolean> {
    const want = last.kind === 'app' ? 'launchApp' : 'openProject'
    const u: Utterance = { text: `${name} ${last.kind === 'app' ? '켜줘' : '열어줘'}`, source, recorded: false }
    const r = await this.interpret(ai, u, u.text, await ai.context(), SONNET)
    if (r.kind !== 'intent' || r.intent.kind !== want) {
      if (r.usage) this.log(u, 'none', 'miss')
      return false
    }
    // Same kind as the rules would read: an alias is enough, no phrase is learned.
    await this.runAi(u, r.intent, r.spokenName ?? name, want)
    return true
  }

  private showCorrectable(o: ToolOutcome, kind: AliasKind, spokenName?: string): void {
    this.show(o)
    if ('present' in o) {
      this.lastAi = {
        kind,
        ...(spokenName ? { spokenName } : {}),
        at: this.now(),
        shown: o.present
      }
    }
  }

  private showAnswer(answer: Extract<AiResult, { kind: 'answer' }>): void {
    // The model writes markdown; Haru shows (and copies) plain text
    const a = { ...answer, text: plainText(answer.text), copyText: plainText(answer.copyText) }
    if (a.sources.length === 0 && !a.command && a.text.length <= ANSWER_BUBBLE_MAX) {
      // holdMs makes the bubble take clicks: it stays to be read and a click closes it.
      return this.notify({ kind: 'bubble', text: a.text, holdMs: ANSWER_HOLD_MS })
    }
    const rows: CardRow[] = a.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .map((value) => ({ label: '', value }))
    if (a.sources.length > 0) {
      rows.push({ label: '', value: `출처: ${a.sources.map((s) => s.host).join(', ')}` })
    }
    const card: Presentation = {
      kind: 'card',
      title: a.title,
      rows,
      actions: [
        { id: 'copy', label: '복사' },
        ...a.sources.map((s, i) => ({ id: `open:${i}` as const, label: s.host }))
      ],
      dismiss: true
    }
    this.notify(card)
    this.lastAnswer = { copyText: a.copyText, urls: a.sources.map((s) => s.url), shown: card }
  }

  /** A file card's folder button: show that file in its folder; the card is done. */
  private revealPick(index: number): void {
    const pending = this.pending
    const reveal = pending?.action.reveal?.[index]
    if (!pending || !reveal || this.now() - pending.at >= CONFIRM_TTL_MS) return
    this.pending = null
    try {
      reveal()
    } catch (e) {
      this.notify(bubble(`폴더를 열지 못했어요: ${e instanceof Error ? e.message : String(e)}`))
    }
  }

  /** Run the index-th choice of the pending card. Anything else closes the card. */
  private async choose(index: number): Promise<void> {
    const pending = this.pending
    const choices = pending?.action.choices
    if (!pending || !choices) {
      this.notify(bubble('고를 게 없어요'))
      return
    }
    if (this.now() - pending.at >= CONFIRM_TTL_MS) {
      this.notify(bubble('확인 시간이 지났어요'))
      return
    }
    this.pending = null
    const choice = choices[index]
    if (!choice) {
      this.notify(bubble(`${choices.length}번까지만 있어요. 처음부터 다시 말해 주세요`))
      return
    }
    this.learnedByChoice = null
    await this.guarded(async () => this.accepted(pending, await choice()))
  }

  /**
   * Shows what accepting a card gave. An AI command that needed confirming is learned here:
   * picking from a first card (a server script) already says the command was meant.
   */
  private accepted(pending: Pending, r: Presentation | ToolOutcome): void {
    const key = pending.learn ? pending.learn() : null
    const byChoice = this.learnedByChoice
    this.learnedByChoice = null
    // A choice may lead to another card (a candidate that needs confirming).
    let o: ToolOutcome = 'kind' in r ? { present: r } : r
    if (key && pending.learnText) o = withNote(o, this.learnedNote(pending.learnText))
    // A picked candidate that needs confirming: its card can forget what the pick taught.
    if (byChoice && 'confirm' in o) return this.showConfirmWithForget(o.confirm, byChoice)
    this.showLate(o)
    this.justLearned(key ?? byChoice, o)
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async answer(yes: boolean, source: SpeechSource = 'hotkey'): Promise<void> {
    const pending = this.pending
    this.pending = null
    if (!pending) {
      this.notify(bubble('확인할 게 없어요'))
      return
    }
    if (this.now() - pending.at >= CONFIRM_TTL_MS) {
      this.notify(bubble('확인 시간이 지났어요'))
      return
    }
    if (!yes) {
      this.markNo()
      const l = this.deps.learning
      if (l) this.safely(() => l.record({ text: null, source, by: 'none', result: 'cancel' }))
      this.notify(bubble('취소했어요'))
      return
    }
    this.learnedByChoice = null
    await this.guarded(async () => this.accepted(pending, await pending.action.run()))
  }

  /** `u`: the sentence being handled; an error it ends in is recorded if nothing else was. */
  private async guarded(fn: () => Promise<void>, u?: Utterance): Promise<void> {
    this.deps.setState('working')
    try {
      await fn()
    } catch (e) {
      if (u) this.log(u, 'none', 'error')
      const message = e instanceof Error ? e.message : String(e)
      this.notify({ kind: 'bubble', text: `문제가 생겼어요: ${message}`, tone: 'danger' })
    } finally {
      this.deps.setState('idle')
    }
  }

  /** Runs the intent and returns what to show; nothing is shown yet. */
  /**
   * `how.said`: the sentence the user said just now; an integration's answer is fitted to it.
   * `how.step`: a macro or routine step, run unattended (stage 3.5-8): an integration call that
   * is no longer a read is skipped, its waiting bubble never replaces a card, and with `noAi`
   * (a macro heard without the wake word) its result is shown without the AI summary.
   */
  private async run(intent: ExecIntent, how: RunHow = {}): Promise<ToolOutcome> {
    const d = this.deps
    this.lastRunProject = null
    switch (intent.kind) {
      case 'launchApp':
        return d.launchApp(intent.app)
      case 'checkPort':
        return d.checkPort(intent.port)
      case 'killPort':
        return d.killPort(intent.port)
      case 'showClaude':
        return d.showClaude()
      case 'addEvent':
        return d.google ? d.google.addEvent(intent.event) : { present: bubble(NOT_CONNECTED) }
      case 'showSchedule':
        return d.google ? d.google.showSchedule(intent.day) : { present: bubble(NOT_CONNECTED) }
      case 'moveEvent':
        return d.google
          ? d.google.moveEvent(intent.words, intent.date, intent.time, intent.shiftMinutes, intent.on)
          : { present: bubble(NOT_CONNECTED) }
      case 'deleteEvent':
        return d.google ? d.google.deleteEvent(intent.words, intent.on) : { present: bubble(NOT_CONNECTED) }
      case 'showMail':
        return d.google ? d.google.showMail() : { present: bubble(NOT_CONNECTED) }
      case 'addTask':
        return d.google ? d.google.addTask(intent.title) : { present: bubble(NOT_CONNECTED) }
      case 'showTasks':
        return d.google ? d.google.showTasks() : { present: bubble(NOT_CONNECTED) }
      case 'arrangeWindows':
        return d.desktop ? d.desktop.arrange(intent.placements) : { present: bubble(NO_DESKTOP) }
      case 'closeApp':
        return d.desktop ? d.desktop.closeApp(intent.app) : { present: bubble(NO_DESKTOP) }
      case 'volume':
        return d.desktop ? d.desktop.volume(intent.op, intent.level) : { present: bubble(NO_DESKTOP) }
      case 'media':
        return d.desktop ? d.desktop.media(intent.op) : { present: bubble(NO_DESKTOP) }
      case 'docker': {
        const k = d.docker
        if (!k) return { present: bubble('Docker가 없거나 꺼져 있어요') }
        return intent.op === 'list' ? k.list() : intent.op === 'start' ? k.start(intent.name) : k.stop(intent.name)
      }
      case 'findFiles':
        return d.files ? d.files.find(intent.query) : { present: bubble(NO_FILES) }
      case 'openFolder':
        return d.files ? d.files.openFolder(intent.folder, intent.name) : { present: bubble(NO_FILES) }
      case 'recentFiles':
        return d.files ? d.files.recent() : { present: bubble(NO_FILES) }
      case 'setReminder':
      case 'showTimers':
      case 'cancelTimer':
      case 'laterCommand':
        return this.timer(intent)
      case 'watch':
      case 'showWatches':
      case 'stopWatch':
        return this.watch(intent)
      case 'delegate':
        return d.agent ? d.agent.delegate(intent.task, intent.folders) : { present: bubble(NO_AGENT) }
      case 'agentStatus':
        return d.agent ? d.agent.status() : { present: bubble(NO_AGENT) }
      case 'agentCancel':
        return d.agent ? d.agent.cancel() : { present: bubble(NO_AGENT) }
      // App control: one flow at a time, a second is answered busy (final review, ruling 13)
      case 'typeText': {
        const typeText = d.typeText
        if (!typeText) return { present: bubble(NO_TYPING) }
        return this.appControl.tryRun<ToolOutcome>(async () => {
          const r = await typeText(intent.text)
          const present = typeResultPresentation(r)
          // the card's copy button copies the text that was not typed
          if (!r.ok && r.typed !== undefined) this.lastAnswer = { copyText: r.typed, urls: [], shown: present }
          return { present }
        }, appBusy)
      }
      case 'chatMessage': {
        const chatMessage = d.chatMessage
        if (!chatMessage) return { present: bubble(NO_CHAT) }
        return this.appControl.tryRun<ToolOutcome>(async () => {
          const present = await chatMessage(intent)
          // the card's copy button copies the message that was not typed
          if (present.kind === 'card' && present.actions?.some((a) => a.id === 'copy')) {
            this.lastAnswer = { copyText: present.rows[0]?.value ?? '', urls: [], shown: present }
          }
          return { present }
        }, appBusy)
      }
      case 'pressControl': {
        // Spotify's shuffle or repeat: the API when connected (no window flashes); without Premium
        // or a device it misses and the button is pressed as before (stage 3.5-8)
        const op = spotifyToggle(intent)
        if (op && d.spotify?.connected()) {
          const o = await d.spotify.set(op, intent.action === 'on')
          if (!isMiss(o)) return o
        }
        return this.press(intent)
      }
      case 'spotifyPlay': {
        const sp = d.spotify
        if (!sp) return { present: bubble(SPOTIFY_NOT_CONNECTED) }
        // never set up: play() says so (a miss) without the Start-menu walk below
        if (!this.safely(() => sp.configured())) return sp.play(intent.query, intent.want)
        // "넷플릭스 틀어줘" with that app installed: the app, no search
        if (d.appNamed && (await d.appNamed(intent.query))) return d.launchApp(intent.query)
        return sp.play(intent.query, intent.want)
      }
      case 'spotifyNow': {
        const o = d.spotify ? await d.spotify.nowPlaying() : null
        // not connected or nothing playing: the next stage answers (a screen question on a video)
        if (!o) return { present: bubble(SONG_UNKNOWN), miss: true }
        if ('present' in o && o.present.kind === 'card' && !how.step) {
          const [song, artist] = o.present.rows
          const copyText = artist ? `${artist.value} - ${song?.value ?? ''}` : (song?.value ?? '')
          this.lastAnswer = { copyText, urls: [], shown: o.present }
        }
        return o
      }
      case 'spotifySet': {
        const o = d.spotify ? await d.spotify.set(intent.op, intent.on) : null
        if (o && !isMiss(o)) return o
        // a routine step never presses a window's button (it may not be Spotify's moment)
        if (how.step) return o ?? { present: bubble(SPOTIFY_NOT_CONNECTED) }
        return this.press({
          kind: 'pressControl',
          app: 'Spotify',
          control: intent.op === 'shuffle' ? '셔플' : '반복',
          action: intent.on ? 'on' : 'off'
        })
      }
      case 'integrationCall':
        // never under the app-control lock: other sentences are heard while a server answers
        return this.integrationCall(intent, how)
      case 'dictate':
        if (!d.dictate || !d.typeText) return { present: bubble(NO_DICTATION) }
        return d.dictate() ? { present: bubble(DICTATING), ok: true } : { present: bubble('듣고 있어요') }
      case 'askScreen':
        // asked by voice it goes to screen() before run(); nothing else runs it (no macro, no routine)
        return { present: bubble(SCREEN_SHOT_FAILED) }
      case 'openSite':
        if (!isWebUrl(intent.url)) return { present: bubble('열 수 없는 주소예요') }
        d.openUrl(intent.url)
        return { present: bubble(`${intent.label} 열었어요`), ok: true }
      case 'openProject':
      case 'startServer':
      case 'stopServer':
      case 'restartServer':
      case 'showLogs':
      case 'runTests':
      case 'runBuild':
      case 'showTestLogs':
      case 'stopTests': {
        const r = await d.resolveProject(intent.project)
        if ('error' in r) return { present: bubble(r.error), ...(r.miss ? { miss: true } : {}) }
        d.rememberProject(r.project)
        const p = r.project
        this.lastRunProject = p.name
        switch (intent.kind) {
          case 'openProject':
            return d.openProject(p)
          case 'startServer':
            return intent.reselect ? d.servers.start(p, { reselect: true }) : d.servers.start(p)
          case 'stopServer':
            return d.servers.stop(p)
          case 'restartServer':
            return d.servers.restart(p)
          case 'showLogs':
            return d.servers.logs(p)
          case 'runTests':
            return d.tasks.run(p, 'test')
          case 'runBuild':
            return d.tasks.run(p, 'build')
          case 'showTestLogs':
            return d.tasks.logs(p)
          case 'stopTests':
            return d.tasks.stop(p)
        }
      }
    }
  }

  /** A control pressed with UI Automation: one app-control flow at a time (final review, ruling 13). */
  private press(intent: PressIntent): Promise<ToolOutcome> {
    const pressControl = this.deps.pressControl
    if (!pressControl) return Promise.resolve({ present: bubble(NO_PRESSING) })
    // a card's yes or choice presses later: it takes the lock then
    return this.appControl.tryRun(
      async () => this.appControl.guardOutcome(await pressControl(intent), appBusy),
      appBusy
    )
  }

  /** The integration and its cached tool an AI call names; null when not available now. */
  private integrationTool(i: IntegrationCall): { spec: IntegrationSpec; tool: CachedTools['tools'][number] } | null {
    const m = this.deps.integrations
    const entry = m ? this.safely(() => m.available())?.find((a) => a.spec.name === i.integration) : undefined
    if (!entry || (entry.spec.tools && !entry.spec.tools.includes(i.tool))) return null
    const tool = entry.tools.find((t) => t.name === i.tool)
    return tool ? { spec: entry.spec, tool } : null
  }

  /** Whether a macro or routine may hold this integration call: only a read (design 3.6). */
  private integrationReads(i: IntegrationCall): boolean {
    const found = this.integrationTool(i)
    return found !== null && judgeTool(found.tool, found.spec) === 'read'
  }

  /**
   * An integration's tool (stage 3.5-8, design 3.4/3.5): blocked ones never run, reads run at
   * once, the rest ask first (safe mode). The result goes to one AI call without tools for a
   * short answer, never back to the interpreter, and is kept nowhere.
   */
  private async integrationCall(i: IntegrationCall, how: RunHow): Promise<ToolOutcome> {
    const said = how.said
    const m = this.deps.integrations
    const found = this.integrationTool(i)
    if (!m || !found) return { present: bubble(`${i.integration} 연동을 쓸 수 없어요`), miss: true }
    const { spec, tool } = found
    const verdict = judgeTool(tool, spec)
    if (verdict === 'block') {
      return { present: bubble(`보내기·결제는 하루가 하지 않아요. ${spec.label}에서 직접 해 주세요`) }
    }
    // A step was a read when it was saved; hints or readOnlyTools may have changed since. Nobody
    // is there to answer a card, and with safe mode off askOrRun would change something unasked.
    if (how.step && verdict !== 'read') return { present: bubble(STEP_SKIPPED) }
    const exec = async (): Promise<ToolOutcome> => {
      const waiting = bubble(`${spec.label} 연동을 켜는 중이에요`)
      // unattended (a macro or routine step): a confirm card on screen must not be replaced
      const onWaiting = (): void => (how.step ? this.notifyWhenFree(waiting) : this.notify(waiting))
      const r = await m.call(spec.name, i.tool, i.args, onWaiting)
      const log = this.deps.logAction
      if (verdict !== 'read' && log) {
        const entry: McpAction = {
          op: 'mcp',
          integration: spec.name,
          tool: i.tool,
          keys: Object.keys(i.args),
          result: r.ok ? 'ok' : 'fail'
        }
        this.safely(() => log(entry))
      }
      if (!r.ok) return { present: bubble(r.message) }
      // no AI for a macro heard without the wake word: the result's beginning as it is
      const ask = how.noAi ? null : (this.deps.askText ?? null)
      const answer = plainText(await summarizeResult(ask, said ?? stepLabel(i), spec.label, r.text))
      const card: Presentation = {
        kind: 'card',
        title: spec.label,
        rows: answer
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l !== '')
          .map((value) => ({ label: '', value })),
        actions: [{ id: 'copy', label: '복사' }],
        holdMs: ANSWER_HOLD_MS,
        dismiss: true
      }
      if (!how.step) this.lastAnswer = { copyText: answer, urls: [], shown: card }
      return { present: card, ok: true }
    }
    if (verdict === 'read') return exec()
    const prompt: Presentation = {
      kind: 'card',
      title: `${spec.label}: ${i.tool}을(를) 실행할까요?`,
      rows: [{ label: '값', value: [...JSON.stringify(i.args)].slice(0, INTEGRATION_ARGS_SHOWN).join('') }],
      actions: [
        { id: 'yes', label: '실행' },
        { id: 'no', label: '취소' }
      ]
    }
    return askOrRun(verdict === 'askDelete' ? 'delete' : 'integrationChange', this.deps.safeMode?.() ?? true, prompt, exec)
  }

  /**
   * A result that took a while (an integration call may take 40 seconds): when a card came up
   * meanwhile and waits for an answer, the result waits for it instead of cancelling it.
   */
  private showLate(o: ToolOutcome): void {
    if ('present' in o && !this.isFree()) return this.notifyWhenFree(o.present)
    this.show(o)
  }

  private show(o: ToolOutcome): void {
    if ('confirm' in o) {
      this.pending = { action: o.confirm, at: this.now() }
      this.notify(o.confirm.prompt)
    } else {
      this.notify(o.present)
    }
  }
}
