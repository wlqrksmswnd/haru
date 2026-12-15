import type { Intent } from '../commands/types'
import type { ExposedIntegration } from '../integrations/toolExpose'

/** The Intents the AI may choose: everything that does something (no card answers). */
export type ExecIntent = Exclude<
  Intent,
  {
    kind:
      | 'confirm'
      | 'choose'
      | 'misheard'
      | 'learningStats'
      | 'voiceStats'
      | 'aiBudget'
      | 'remember'
      | 'showRules'
      | 'forgetRule'
      | 'defineMacro'
      | 'showMacros'
      | 'forgetMacro'
      | 'markGame'
      | 'gameMode'
      | 'calc'
      | 'ui'
      | 'clipboard'
      | 'defineRoutine'
      | 'showRoutines'
      | 'forgetRoutine'
  }
>

/** Everything the AI is told besides the spoken sentence: names only, never paths. */
export type AiContext = {
  apps: string[]
  projects: string[]
  /** Project name → one-line description (only those that have one). */
  descriptions?: Record<string, string>
  /** Google is connected: the event/mail tools are offered. today: "2026-12-05 토요일" */
  google?: { today: string }
  /** Spotify is connected: the `spotify` bundle may be offered (stage 3.5-8). */
  spotify?: boolean
  /** "기억해" rules, newest first, in the user's own words; the interpreter sends the relevant ones. */
  rules?: string[]
  /** When the sentence was said (ms): reminders count from it. Set by the orchestrator. */
  now?: number
  /** Integrations the sentence names (`integrationsFor`, at most 2): their tools go in the request. */
  integrations?: ExposedIntegration[]
}

export type AiSource = { host: string; url: string }

/** One interpret call: model, wall time, list-price cost and tokens (summed over a paused search). */
export type AiUsage = {
  model: string
  ms: number
  usd: number
  inputTokens: number
  outputTokens: number
  cacheWrite: number
  cacheRead: number
  searches: number
}

/**
 * `usage`: absent when no request was made (no key, or a fake interpreter in tests).
 * `rejectedIntegrations`: the API refused the request with these integrations' tools (400) and
 * took it without them; the orchestrator rests them (`markSchemaRejected`).
 */
export type AiResult = AiResultKind & { usage?: AiUsage; rejectedIntegrations?: string[] }

type AiResultKind =
  /** spokenName: the name as the user said it ("디코"), the raw material for an alias. */
  /** unsure: the project was picked from its description, not its name → ask first. */
  | { kind: 'intent'; intent: ExecIntent; spokenName?: string; unsure?: true }
  /** "평일 8시마다 메일 확인해줘": a routine to make (its card asks first). */
  | { kind: 'routine'; days: number[]; time: string; steps: string[] }
  | {
      kind: 'answer'
      title: string
      text: string
      /** First backtick command in the answer, or the whole answer. */
      copyText: string
      /** Whether copyText is a command taken from backticks. */
      command: boolean
      sources: AiSource[]
    }
  | { kind: 'unknown' }
  | { kind: 'error'; reason: 'noKey' | 'failed'; detail?: string }

/** Swappable AI back end (Claude API now; another API or a local model later). */
export type InterpretOptions = { model?: string; force?: 'delegate' }

export interface Interpreter {
  /**
   * `model`: a bigger model than the default (escalation); omitted means Haiku.
   * `force`: the one tool the answer must use (a long "맡아줘" sentence is a job to delegate).
   */
  interpret(text: string, ctx: AiContext, opts?: InterpretOptions): Promise<AiResult>
}
