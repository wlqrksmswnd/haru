/**
 * Whole-pipeline evaluation: a sentence goes into the real Orchestrator (real rules, project
 * resolution, name guessing and, in live mode, the real Claude interpreter); only the tools that
 * would touch the PC are fakes that write down what they were asked to do.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { Orchestrator, type Deps, type Learning, type SpeechSource } from '../src/main/orchestrator'
import { matchIntent } from '../src/main/commands/matcher'
import type { Presentation, ToolOutcome } from '../src/main/commands/types'
import { resolveProject, type Project } from '../src/main/context/projects'
import { APP_ALIASES, findShortcut } from '../src/main/tools/apps'
import { guessName } from '../src/main/commands/fuzzyName'
import { createClaudeInterpreter } from '../src/main/ai/claudeInterpreter'
import type { AiContext, AiResult, Interpreter } from '../src/main/ai/types'
import type { HandledBy, HistoryEntry } from '../src/main/learn/history'
import {
  APPS,
  CURRENT_PROJECT,
  DESCRIPTIONS,
  NOW,
  PROJECTS,
  PROJECT_NAMES,
  TODAY
} from './fixture'

type ProjectDo =
  | 'openProject'
  | 'startServer'
  | 'stopServer'
  | 'restartServer'
  | 'showLogs'
  | 'runTests'
  | 'runBuild'
  | 'showTestLogs'
  | 'stopTests'

/** What Haru did (or should do) about one sentence. */
export type Action =
  | { do: 'launchApp'; app: string }
  | { do: ProjectDo; project: string }
  | { do: 'checkPort' | 'killPort'; port: number }
  | { do: 'showClaude' | 'showMail' }
  | { do: 'markGame'; game: boolean }
  | { do: 'gameMode'; on: boolean }
  | { do: 'showSchedule'; day: 'today' | 'tomorrow' }
  /** time: checked only when given ("" for an all-day event) */
  | { do: 'addEvent'; date: string; time?: string }
  /** An AI answer card or bubble, and no tool run. */
  | { do: 'answer' }
  /** No tool run (an answer is fine too: small talk may get one). */
  | { do: 'nothing' }

export type EvalCase = {
  text: string
  expect: Action
  /**
   * Where it should be understood today. 'rule': without the AI too (checked in `npm test`).
   * 'ai': needs the AI; without it the rules must not do something else.
   */
  layer: 'rule' | 'ai'
  /** How the sentence arrived; 'wake' with ai:false is speech without the wake word. */
  opts?: { ai?: boolean; aiOnNameMiss?: boolean; source?: SpeechSource }
  note?: string
}

export type AiCall = {
  ms: number
  inputTokens: number
  outputTokens: number
  cacheWrite: number
  cacheRead: number
  searches: number
  usd: number
}

export type CaseResult = {
  text: string
  layer: EvalCase['layer']
  expect: Action
  /** Every tool call that did something, in order. */
  actions: Action[]
  /** The single thing Haru did: the tool call, an answer, or nothing. */
  actual: Action
  handledBy: HandledBy | null
  /** A confirm card came up first (the harness answered "응"). */
  asked: boolean
  /** The interpreter's result kinds (intent/answer/unknown/error), one per AI turn. */
  ai: AiResult['kind'][]
  aiCalls: AiCall[]
  correct: boolean
  /** Something was run that the sentence did not ask for. */
  wrongAction: boolean
  shown: string[]
}

/** Claude Haiku 5.5 list prices (USD per 1M tokens; 1h cache writes are 2x input). */
const PRICE = { input: 0.1, output: 0.5, cacheWrite1h: 0.2, cacheRead: 0.01, search: 0.01 }

export function costOf(u: Anthropic.Messages.Usage): number {
  const tokens =
    u.input_tokens * PRICE.input +
    u.output_tokens * PRICE.output +
    (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite1h +
    (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead
  return tokens / 1_000_000 + (u.server_tool_use?.web_search_requests ?? 0) * PRICE.search
}

let shortcutDir: string | null = null
/** Empty .lnk files named like the fixture apps, so the real findShortcut ranks them. */
function shortcuts(): string {
  if (shortcutDir) return shortcutDir
  shortcutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-eval-apps-'))
  for (const name of APPS) fs.writeFileSync(path.join(shortcutDir, `${name}.lnk`), '')
  return shortcutDir
}

export function aiContext(): AiContext {
  return { apps: APPS, projects: PROJECT_NAMES, descriptions: DESCRIPTIONS, google: { today: TODAY } }
}

/**
 * The live interpreter: the real one, on a client that times every request and keeps its usage.
 * `sink` receives each call; the harness points it at the case being run.
 */
export function liveInterpreter(
  makeClient: () => Pick<Anthropic, 'messages'>,
  sink: { calls: AiCall[] }
): Interpreter {
  return createClaudeInterpreter(() => {
    const real = makeClient()
    const messages = {
      create: async (body: unknown, opts: unknown) => {
        const started = Date.now()
        const create = real.messages.create.bind(real.messages) as (
          b: unknown,
          o: unknown
        ) => Promise<Anthropic.Message>
        const msg = await create(body, opts)
        const u = msg.usage
        sink.calls.push({
          ms: Date.now() - started,
          inputTokens: u.input_tokens,
          outputTokens: u.output_tokens,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
          searches: u.server_tool_use?.web_search_requests ?? 0,
          usd: costOf(u)
        })
        return msg
      }
    }
    return { messages } as unknown as Pick<Anthropic, 'messages'>
  })
}

const say = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })

function same(a: Action, b: Action): boolean {
  if (a.do !== b.do) return false
  if (a.do === 'addEvent' && b.do === 'addEvent') {
    return a.date === b.date && (a.time === undefined || b.time === undefined || a.time === b.time)
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

function textOf(p: Presentation): string {
  if (p.kind === 'bubble') return p.text
  if (p.kind === 'card') return [p.title, ...p.rows.map((r) => r.value)].join(' / ')
  return p.title
}

/** Runs one sentence through a fresh Orchestrator. Without `interpreter` there is no AI. */
export async function runCase(
  c: EvalCase,
  interpreter?: Interpreter,
  sink: { calls: AiCall[] } = { calls: [] }
): Promise<CaseResult> {
  sink.calls = []
  const actions: Action[] = []
  const presented: Presentation[] = []
  const records: Omit<HistoryEntry, 'at'>[] = []
  const aiKinds: AiResult['kind'][] = []
  const dir = shortcuts()
  const current = PROJECTS.find((p) => p.name === CURRENT_PROJECT) as Project
  const onProject = (kind: ProjectDo) => (p: Project) => {
    actions.push({ do: kind, project: p.name })
    return say(`${kind} ${p.name}`)
  }
  const learning: Learning = {
    match: () => [],
    learn: () => null,
    used: () => {},
    forget: () => {},
    candidates: async () => [],
    record: (e) => void records.push(e),
    stats: () => ({ phrases: 0, noAiRate: null })
  }
  const deps: Deps = {
    match: (t) => matchIntent(t, NOW),
    launchApp: async (name) => {
      const lnk = await findShortcut(name, [dir])
      if (!lnk) return { ...say(`'${name}' 바로가기를 못 찾았어요`), miss: true }
      const app = path.basename(lnk, '.lnk')
      actions.push({ do: 'launchApp', app })
      return { ...say(`${app} 켰어요`), ok: true }
    },
    checkPort: async (port) => {
      actions.push({ do: 'checkPort', port })
      return say(`포트 ${port}`)
    },
    killPort: async (port) => {
      actions.push({ do: 'killPort', port })
      return say(`포트 ${port} 껐어요`)
    },
    resolveProject: async (spoken) =>
      resolveProject(spoken, null, current.path, PROJECTS, {}, null),
    openProject: async (p) => ({ ...onProject('openProject')(p), ok: true }),
    servers: {
      start: async (p) => onProject('startServer')(p),
      stop: async (p) => onProject('stopServer')(p),
      restart: async (p) => onProject('restartServer')(p),
      logs: (p) => onProject('showLogs')(p)
    },
    tasks: {
      run: (p, kind) => onProject(kind === 'test' ? 'runTests' : 'runBuild')(p),
      stop: async (p) => onProject('stopTests')(p),
      logs: (p) => onProject('showTestLogs')(p)
    },
    rememberProject: () => {},
    learning,
    learnAlias: () => {},
    guessName: async (kind, spoken) =>
      guessName(spoken, kind === 'app' ? [...Object.keys(APP_ALIASES), ...APPS] : PROJECT_NAMES),
    copy: () => {},
    openUrl: () => {},
    showClaude: async () => {
      actions.push({ do: 'showClaude' })
      return say('Claude 창')
    },
    games: {
      mark: (game) => {
        actions.push({ do: 'markGame', game })
        return 'hades'
      },
      mode: (on) => {
        actions.push({ do: 'gameMode', on })
      }
    },
    google: {
      // Like the real one: a "일정을 저장할까요?" card first, saved on yes.
      addEvent: async (e) => ({
        confirm: {
          prompt: {
            kind: 'card',
            title: '일정을 저장할까요?',
            rows: [{ label: '', value: `${e.date} ${e.time} ${e.title}` }],
            actions: [
              { id: 'yes', label: '저장' },
              { id: 'no', label: '아니요' }
            ]
          },
          run: async () => {
            actions.push({ do: 'addEvent', date: e.date, time: e.time })
            return { kind: 'bubble', text: `일정 ${e.title}` }
          }
        }
      }),
      showSchedule: async (day) => {
        actions.push({ do: 'showSchedule', day })
        return say(`${day} 일정`)
      },
      showMail: async () => {
        actions.push({ do: 'showMail' })
        return say('메일')
      },
      action: async () => null
    },
    present: (p) => void presented.push(p),
    setState: () => {},
    now: () => NOW.getTime(),
    schedule: () => {}
  }
  if (interpreter) {
    deps.ai = {
      interpreter: {
        interpret: async (text, ctx) => {
          const r = await interpreter.interpret(text, ctx)
          aiKinds.push(r.kind)
          return r
        }
      },
      context: async () => aiContext()
    }
  }
  const orch = new Orchestrator(deps)
  await orch.handleTranscript(c.text, c.opts ?? {})
  // A confirm card ("'Path Mix' 말하는 거죠?", "일정을 저장할까요?"): answer yes, at most twice.
  let asked = false
  for (let i = 0; i < 2; i++) {
    const last = presented[presented.length - 1]
    if (last?.kind !== 'card' || !last.actions?.some((a) => a.id === 'yes')) break
    asked = true
    await orch.handleAction('yes')
  }
  const answered = records.some((r) => r.result === 'question')
  const actual: Action =
    actions.length > 0 ? actions[actions.length - 1] : answered ? { do: 'answer' } : { do: 'nothing' }
  let correct: boolean
  if (c.expect.do === 'nothing') correct = actions.length === 0
  else correct = actions.length === 1 ? same(c.expect, actions[0]) : same(c.expect, actual)
  if (actions.length > 1) correct = false
  const wrongAction = actions.length > 0 && !correct
  return {
    text: c.text,
    layer: c.layer,
    expect: c.expect,
    actions,
    actual,
    handledBy: records[0]?.by ?? null,
    asked,
    ai: aiKinds,
    aiCalls: [...sink.calls],
    correct,
    wrongAction,
    shown: presented.map(textOf)
  }
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export type Summary = {
  cases: number
  correct: number
  accuracy: number
  wrongActions: number
  asked: number
  byHandler: Record<string, number>
  /** Share of correctly handled sentences that needed no AI. */
  noAiShare: number | null
  aiErrors: number
  ai: { calls: number; totalUsd: number; medianUsd: number | null; medianMs: number | null; maxMs: number | null }
  byLayer: Record<string, { cases: number; correct: number }>
}

export function summarize(results: CaseResult[]): Summary {
  const byHandler: Record<string, number> = {}
  const byLayer: Record<string, { cases: number; correct: number }> = {}
  for (const r of results) {
    const h = r.handledBy ?? 'none'
    byHandler[h] = (byHandler[h] ?? 0) + 1
    const l = (byLayer[r.layer] ??= { cases: 0, correct: 0 })
    l.cases++
    if (r.correct) l.correct++
  }
  const calls = results.flatMap((r) => r.aiCalls)
  const good = results.filter((r) => r.correct)
  const correct = good.length
  return {
    cases: results.length,
    correct,
    accuracy: results.length ? correct / results.length : 0,
    wrongActions: results.filter((r) => r.wrongAction).length,
    asked: results.filter((r) => r.asked).length,
    byHandler,
    noAiShare: correct ? good.filter((r) => r.aiCalls.length === 0).length / correct : null,
    aiErrors: results.filter((r) => r.ai.includes('error')).length,
    ai: {
      calls: calls.length,
      totalUsd: calls.reduce((s, c) => s + c.usd, 0),
      medianUsd: median(calls.map((c) => c.usd)),
      medianMs: median(calls.map((c) => c.ms)),
      maxMs: calls.length ? Math.max(...calls.map((c) => c.ms)) : null
    },
    byLayer
  }
}

/** One line per case for the console: ✓/✗, who, what was expected and done. */
export function describe(a: Action): string {
  const { do: kind, ...rest } = a
  const v = Object.values(rest)
  return v.length ? `${kind}(${v.join(', ')})` : kind
}
