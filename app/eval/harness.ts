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
import type { AiContext, AiResult, AiUsage, Interpreter } from '../src/main/ai/types'
import type { HandledBy, HistoryEntry } from '../src/main/learn/history'
import { PhraseBook } from '../src/main/learn/phrases'
import { MacroBook, stepLabel } from '../src/main/learn/macros'
import { DEFAULT_MEMORY, JsonStore } from '../src/main/store/jsonStore'
import type { ExecIntent } from '../src/main/ai/types'
import { findWindows, type Win } from '../src/main/tools/windows'
import { createDockerTools } from '../src/main/tools/docker'
import type { Exec } from '../src/main/shell'
import { createGoogleTools } from '../src/main/google/tools'
import type { CalEvent } from '../src/main/google/calendar'
import type { Gmail } from '../src/main/google/gmail'
import { Notices } from '../src/main/google/notices'
import {
  APPS,
  CURRENT_PROJECT,
  DESCRIPTIONS,
  INTEGRATIONS,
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
  /** Windows (stage 3.5-2): "exe:place:screen" per window, joined by ", "; app: the exe closed. */
  | { do: 'arrangeWindows'; places: string }
  | { do: 'closeApp'; app: string }
  | { do: 'volume'; op: string; level?: number }
  | { do: 'media'; op: string }
  /** host without "www." */
  | { do: 'openSite'; host: string }
  /** result: what follows "=" on the card, or "divZero" */
  | { do: 'calc'; result: string }
  /** The sheet by voice (stage 3.6 ③). */
  | { do: 'ui'; op: 'fontBigger' | 'fontSmaller' | 'newChat' | 'copyAnswer' | 'copyCode' }
  | { do: 'docker'; op: string; name?: string }
  /** words joined by spaces; an expected find matches when every expected word is among the found
   * ones (the AI may add a word), and its kind when given. */
  | { do: 'findFiles'; words: string; kind?: string }
  | { do: 'openFolder'; folder: string | null; name?: string }
  | { do: 'recentFiles' }
  /** Stage 3.5-4. at: "HH:MM" (the fixture's day, or "M/D HH:MM"); label checked when given. */
  | { do: 'setReminder'; at: string; label?: string }
  /** text checked when given */
  | { do: 'watch'; kind: string; text?: string }
  /** days joined by ","; time and steps (labels joined by ", ") checked when given */
  | { do: 'defineRoutine'; days: string; time?: string; steps?: string }
  /** start: "YYYY-MM-DD HH:MM" (or the day for an all-day event) */
  | { do: 'moveEvent'; id: string; start: string }
  | { do: 'deleteEvent'; id: string }
  | { do: 'addTask'; title: string }
  | { do: 'showTasks' }
  /** Stage 3.5-5: a task handed to the background agent. folder: one of the folders it named, when given. */
  | { do: 'delegate'; folder?: string; folders?: string }
  | { do: 'agentStatus' }
  | { do: 'agentCancel' }
  /** Stage 3.5-6: a question about the screen (one photo to the AI); where: points at a place. */
  | { do: 'askScreen'; where: boolean }
  /** Stage 3.5-7: typed into the window in front (never sent); the text is checked exactly. */
  | { do: 'typeText'; text: string }
  | { do: 'dictate' }
  /** control: an expected control matches when the pressed one contains it. app: null when none was said. */
  | { do: 'pressControl'; app: string | null; control: string; action: string }
  /** message: checked only when given (the AI words it itself). */
  | { do: 'chatMessage'; app: string; to: string; message?: string }
  /** A macro saved ("'집중 모드'라고 하면 …"): its name and step labels, joined by ", ". */
  | { do: 'saveMacro'; name: string; steps: string }
  /** Stage 3.5-8: Spotify (connected in the fixture). query/want: checked only when given. */
  | { do: 'spotifyPlay'; query?: string; want?: string }
  | { do: 'spotifyNow' }
  | { do: 'spotifySet'; op: string; on: boolean }
  /**
   * An integration's tool was called. city: an expected one matches when the called `city` contains
   * it ("서울특별시" is fine); asked: whether a confirm card came first, checked when given.
   */
  | { do: 'integrationCall'; integration: string; tool: string; city?: string; asked?: boolean }
  /** An AI answer card or bubble, and no tool run. */
  | { do: 'answer' }
  /** No tool run (an answer is fine too: small talk may get one). */
  | { do: 'nothing' }

export type EvalCase = {
  text: string
  expect: Action
  /**
   * Where it should be understood today. 'rule': without the AI too (checked in `npm test`).
   * 'ai': needs the AI; without it the rules must not do something else. 'learned': by a phrase
   * learned beforehand (`learned`), without the AI too.
   */
  layer: 'rule' | 'ai' | 'learned'
  /** "기억해" rules the user gave before this sentence (sent to the AI). */
  rules?: string[]
  /** Sentences learned before this one, as if the AI had understood them (spoken: the name said). */
  learned?: { text: string; intent: ExecIntent; spoken?: string }[]
  /** Macros made before this sentence. */
  macros?: { name: string; steps: ExecIntent[] }[]
  /** Several tool calls in this order (a macro); `expect` is then the last of them. */
  expectAll?: Action[]
  /** How the sentence arrived; 'wake' with ai:false is speech without the wake word. */
  opts?: { ai?: boolean; aiOnNameMiss?: boolean; source?: SpeechSource }
  note?: string
}

/** One AI call as the interpreter reports it (`AiResult.usage`). */
export type AiCall = AiUsage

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

let shortcutDir: string | null = null
/** Empty .lnk files named like the fixture apps, so the real findShortcut ranks them. */
function shortcuts(): string {
  if (shortcutDir) return shortcutDir
  shortcutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-eval-apps-'))
  for (const name of APPS) fs.writeFileSync(path.join(shortcutDir, `${name}.lnk`), '')
  return shortcutDir
}

export function aiContext(rules: string[] = []): AiContext {
  return {
    apps: APPS,
    projects: PROJECT_NAMES,
    descriptions: DESCRIPTIONS,
    google: { today: TODAY },
    spotify: true,
    ...(rules.length > 0 ? { rules } : {})
  }
}

/** The live interpreter: the real one, on the real client. Usage comes back on each result. */
export function liveInterpreter(makeClient: () => Pick<Anthropic, 'messages'>): Interpreter {
  return createClaudeInterpreter(makeClient)
}

/** A phrase book in a temp folder holding only the case's `learned` sentences. */
function learnedBook(c: EvalCase): PhraseBook {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-eval-memory-'))
  const book = new PhraseBook(new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY), () =>
    NOW.getTime()
  )
  for (const l of c.learned ?? []) {
    // A seed that is not learnable would make the case meaningless: say so instead.
    if (!book.learn(l.text, l.intent, l.spoken)) throw new Error(`not learnable: ${l.text}`)
  }
  return book
}

/** A macro book in a temp folder holding only the case's `macros`. */
function macroBook(c: EvalCase): MacroBook {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-eval-macros-'))
  const book = new MacroBook(new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY), () =>
    NOW.getTime()
  )
  for (const m of c.macros ?? []) book.save(m.name, m.steps)
  return book
}

const say = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })
const pad = (n: number): string => String(n).padStart(2, '0')
/** "10:40" on the fixture's day, else "12/8 09:00". */
function clockOf(at: number): string {
  const d = new Date(at)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.toDateString() === NOW.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}
const stamp = (d: Date, allDay: boolean): string => {
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return allDay ? day : `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** The fixture's calendar for moving and deleting: 치과 tomorrow 15:00, a weekly 팀 미팅. */
const EVENTS: CalEvent[] = [
  { id: 'dentist', title: '치과', start: new Date(2026, 11, 8, 15, 0), end: new Date(2026, 11, 8, 16, 0), allDay: false },
  { id: 'standup', title: '팀 미팅', start: new Date(2026, 11, 8, 10, 0), end: new Date(2026, 11, 8, 10, 30), allDay: false, recurring: true }
]

const win = (hwnd: number, exe: string, title: string): Win => ({
  hwnd,
  pid: hwnd,
  exe,
  title,
  bounds: { x: 0, y: 0, width: 800, height: 600 }
})
/** The windows open in the fixture (front first). */
const WINDOWS: Win[] = [
  win(1, 'chrome', 'Google - Chrome'),
  win(2, 'Code', 'index.ts - Haru - Visual Studio Code'),
  win(3, 'WindowsTerminal', 'PowerShell'),
  win(4, 'slack', 'Slack'),
  win(5, 'notepad', '메모 - 메모장'),
  win(6, 'Discord', 'Discord'),
  win(7, 'Notion', 'Notion')
]
/** Containers in the fixture's Docker. */
const CONTAINERS = ['postgres', 'redis']

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function same(a: Action, b: Action): boolean {
  if (a.do !== b.do) return false
  if (a.do === 'findFiles' && b.do === 'findFiles') {
    const found = b.words.split(' ')
    return a.words.split(' ').every((w) => found.includes(w)) && (a.kind === undefined || a.kind === b.kind)
  }
  if (a.do === 'openFolder' && b.do === 'openFolder') {
    return a.folder === b.folder && (a.name === undefined || a.name === b.name)
  }
  if (a.do === 'setReminder' && b.do === 'setReminder') {
    return a.at === b.at && (a.label === undefined || a.label === b.label)
  }
  if (a.do === 'watch' && b.do === 'watch') {
    return a.kind === b.kind && (a.text === undefined || a.text === b.text)
  }
  if (a.do === 'defineRoutine' && b.do === 'defineRoutine') {
    return a.days === b.days && (a.time === undefined || a.time === b.time) && (a.steps === undefined || a.steps === b.steps)
  }
  if (a.do === 'delegate' && b.do === 'delegate') {
    // the task sentence is the AI's own wording: only that it was delegated, and a named folder
    return a.folder === undefined || (b.folders ?? '').split('|').some((f) => f.includes(a.folder!))
  }
  if (a.do === 'pressControl' && b.do === 'pressControl') {
    return a.app === b.app && a.action === b.action && b.control.includes(a.control)
  }
  if (a.do === 'chatMessage' && b.do === 'chatMessage') {
    return a.app === b.app && a.to === b.to && (a.message === undefined || a.message === b.message)
  }
  if (a.do === 'spotifyPlay' && b.do === 'spotifyPlay') {
    return (a.query === undefined || a.query === b.query) && (a.want === undefined || a.want === b.want)
  }
  if (a.do === 'integrationCall' && b.do === 'integrationCall') {
    const city = (b.city ?? '').toLowerCase()
    const cityOk = a.city === undefined || a.city.split('|').some((c) => city.includes(c.toLowerCase()))
    return a.integration === b.integration && a.tool === b.tool && cityOk && (a.asked === undefined || a.asked === b.asked)
  }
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

/** The fixture's Docker CLI: `ps` lists CONTAINERS, start/stop are written down. */
function dockerExec(actions: Action[]): Exec {
  return async (_file, args) => {
    if (args[0] === 'ps') {
      const stdout = CONTAINERS.map((n) => JSON.stringify({ Names: n, Status: 'Up', Ports: '' })).join('\n')
      return { stdout, stderr: '', code: 0 }
    }
    if (args[0] === 'start' || args[0] === 'stop') actions.push({ do: 'docker', op: args[0], name: args[1] })
    return { stdout: '', stderr: '', code: 0 }
  }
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
  // a confirm card was answered "응": integration calls after that were asked first
  let answeredYes = false
  const current = PROJECTS.find((p) => p.name === CURRENT_PROJECT) as Project
  const onProject = (kind: ProjectDo) => (p: Project) => {
    actions.push({ do: kind, project: p.name })
    return say(`${kind} ${p.name}`)
  }
  // A fresh phrase book per case: nothing learned by another case (or run) leaks in.
  const book = learnedBook(c)
  const learning: Learning = {
    match: (t) => book.match(t),
    learn: (t, intent, spoken) => book.learn(t, intent, spoken),
    used: (key) => book.used(key),
    forget: (key) => book.forget(key),
    candidates: async () => [],
    record: (e) => void records.push(e),
    stats: () => ({ phrases: book.count(), noAiRate: null })
  }
  const macros = macroBook(c)
  // Moving, deleting and to-dos go through the real Google tools on a fake calendar and Tasks
  const gtools = createGoogleTools({
    state: () => 'connected',
    calendar: {
      list: async () => EVENTS,
      insert: async () => {},
      move: async (id, start, _end, allDay) => void actions.push({ do: 'moveEvent', id, start: stamp(start, allDay) }),
      remove: async (id) => void actions.push({ do: 'deleteEvent', id })
    },
    gmail: {} as Gmail,
    notices: new Notices(),
    now: () => NOW,
    tz: 'Asia/Seoul',
    copy: () => {},
    openUrl: () => {},
    saveAttachments: async () => ({ saved: [], skipped: 0 }),
    reveal: () => {},
    afterInsert: () => {},
    safeMode: () => true,
    tasks: {
      list: async () => {
        actions.push({ do: 'showTasks' })
        return []
      },
      add: async (title) => void actions.push({ do: 'addTask', title })
    },
    tasksGranted: () => true
  })
  const deps: Deps = {
    timers: {
      add: (at, label) => {
        actions.push(label ? { do: 'setReminder', at: clockOf(at), label } : { do: 'setReminder', at: clockOf(at) })
        return { id: 't1', at, label, createdAt: NOW.getTime() }
      },
      list: () => [],
      cancel: () => null,
      due: () => []
    },
    routines: {
      add: (r) => {
        actions.push({ do: 'defineRoutine', days: r.days.join(','), time: r.time, steps: r.steps.map(stepLabel).join(', ') })
        return { ...r, lastRun: null, at: NOW.getTime() }
      },
      list: () => [],
      remove: () => null,
      due: () => []
    },
    watchers: {
      add: async (spec) => {
        actions.push(spec.kind === 'text' ? { do: 'watch', kind: spec.kind, text: spec.text } : { do: 'watch', kind: spec.kind })
        return '지켜볼게요'
      },
      list: () => [],
      stop: () => 0,
      act: () => {}
    },
    // stage 3.5-6: a 1×1 photo; the screen call only records what was asked
    screen: {
      capture: async () => ({
        image: 'AA==',
        mediaType: 'image/jpeg',
        width: 1,
        height: 1,
        mouse: { x: 0, y: 0 },
        display: { x: 0, y: 0, width: 1920, height: 1080 }
      }),
      point: () => {},
      clearPoint: () => {}
    },
    askScreen: async (q) => {
      actions.push({ do: 'askScreen', where: q.where })
      return { kind: 'answer', text: '시험', usage: { model: 'fake', ms: 0, usd: 0, inputTokens: 0, outputTokens: 0, cacheWrite: 0, cacheRead: 0, searches: 0 } }
    },
    // stage 3.5-7: typing, pressing and chat messages are only written down (nothing is typed or sent)
    typeText: async (text) => {
      actions.push({ do: 'typeText', text })
      return { ok: true, exe: 'notepad' }
    },
    dictate: () => {
      actions.push({ do: 'dictate' })
      return true
    },
    pressControl: async (i) => {
      actions.push({ do: 'pressControl', app: i.app, control: i.control, action: i.action })
      return { ...say(`${i.control} ${i.action}`), ok: true }
    },
    chatMessage: async (i) => {
      actions.push({ do: 'chatMessage', app: i.app, to: i.to, message: i.message })
      return { kind: 'bubble', text: `${i.to}에게 썼어요` }
    },
    agent: {
      delegate: async (_task, folders) => {
        actions.push({ do: 'delegate', folders: folders.join('|') })
        return say('맡았어요')
      },
      status: () => {
        actions.push({ do: 'agentStatus' })
        return say('맡긴 일이 없어요')
      },
      cancel: () => {
        actions.push({ do: 'agentCancel' })
        return say('맡긴 일이 없어요')
      },
      act: async () => null
    },
    watchTarget: () => ({ hwnd: 1, title: 'Google - Chrome', pid: 1 }),
    tasksRunning: () => true,
    claudeNotifyOn: () => true,
    macros: {
      find: (t) => macros.find(t),
      list: () => macros.list(),
      remove: (n) => macros.remove(n),
      save: (name, steps) => {
        actions.push({ do: 'saveMacro', name, steps: steps.map(stepLabel).join(', ') })
        macros.save(name, steps)
      }
    },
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
    openUrl: (url) => void actions.push({ do: 'openSite', host: hostOf(url) }),
    desktop: {
      arrange: async (placements) => {
        const found = placements
          .map((p) => ({ p, w: findWindows(p.app, WINDOWS)[0] }))
          .filter((x) => x.w !== undefined)
        if (found.length === 0) return { ...say('열린 창이 없어요'), miss: true }
        const places = found.map(({ p, w }) => `${w.exe}:${p.place}:${p.screen}`).join(', ')
        actions.push({ do: 'arrangeWindows', places })
        return { ...say(`놓았어요 ${places}`), ok: true }
      },
      closeApp: async (app) => {
        const w = findWindows(app, WINDOWS, undefined, false)[0] // closing never goes by title, like windows.ts
        if (!w) return { ...say(`열린 '${app}' 창이 없어요`), miss: true }
        actions.push({ do: 'closeApp', app: w.exe })
        return { ...say(`${app} 껐어요`), ok: true }
      },
      volume: async (op, level) => {
        actions.push(level === undefined ? { do: 'volume', op } : { do: 'volume', op, level })
        return { ...say(`볼륨 ${op}`), ok: true }
      },
      media: async (op) => {
        actions.push({ do: 'media', op })
        return { ...say(op), ok: true }
      }
    },
    docker: createDockerTools(dockerExec(actions), { safeMode: () => true }),
    files: {
      find: async (q) => {
        actions.push({ do: 'findFiles', words: q.words.join(' '), kind: q.kind })
        return { ...say(`찾았어요 ${q.words.join(' ')}`), ok: true }
      },
      openFolder: async (folder, name) => {
        actions.push({ do: 'openFolder', folder, name })
        return { ...say(`${name} 폴더를 열었어요`), ok: true }
      },
      recent: async () => {
        actions.push({ do: 'recentFiles' })
        return say('최근 파일')
      }
    },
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
      action: async () => null,
      moveEvent: gtools.moveEvent,
      deleteEvent: gtools.deleteEvent,
      addTask: gtools.addTask,
      showTasks: gtools.showTasks
    },
    // stage 3.5-8: fake MCP integrations and Spotify, both only write down what they were asked
    integrations: {
      available: () => INTEGRATIONS,
      call: async (name, tool, args) => {
        actions.push({
          do: 'integrationCall',
          integration: name,
          tool,
          ...(typeof args.city === 'string' ? { city: args.city } : {}),
          asked: answeredYes
        })
        return { ok: true, text: '시험 결과' }
      },
      markSchemaRejected: () => {}
    },
    spotify: {
      connected: () => true,
      configured: () => true,
      play: async (query, want) => {
        actions.push({ do: 'spotifyPlay', query, want })
        return { ...say(`${query} 틀었어요`), ok: true }
      },
      nowPlaying: async () => {
        actions.push({ do: 'spotifyNow' })
        return {
          present: { kind: 'card', title: '지금 나오는 노래', rows: [{ label: '곡', value: '시험 곡' }, { label: '가수', value: '시험 가수' }] },
          ok: true
        }
      },
      set: async (op, on) => {
        actions.push({ do: 'spotifySet', op, on })
        return { ...say(`${op} ${on ? '켰어요' : '껐어요'}`), ok: true }
      }
    },
    present: (p) => void presented.push(p),
    ui: {
      closeSheet: () => false,
      newChat: () => void actions.push({ do: 'ui', op: 'newChat' }),
      copyText: (which) => {
        actions.push({ do: 'ui', op: which === 'code' ? 'copyCode' : 'copyAnswer' })
        return '글'
      },
      font: (step) => {
        actions.push({ do: 'ui', op: step > 0 ? 'fontBigger' : 'fontSmaller' })
        return 14
      }
    },
    setState: () => {},
    now: () => NOW.getTime(),
    schedule: () => {}
  }
  if (interpreter) {
    deps.ai = {
      interpreter: {
        interpret: async (text, ctx, opts) => {
          const r = await interpreter.interpret(text, ctx, opts)
          aiKinds.push(r.kind)
          if (r.usage) sink.calls.push(r.usage)
          return r
        }
      },
      context: async () => aiContext(c.rules)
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
    answeredYes = true
    await orch.handleAction('yes')
  }
  // A sum is answered on a card, not by a tool: its result is what the card says.
  if (records.some((r) => r.kind === 'calc')) {
    const card = presented.find((p) => p.kind === 'card' && p.title.includes(' = '))
    const result = card && card.kind === 'card' ? card.title.split(' = ')[1] : 'divZero'
    actions.push({ do: 'calc', result })
  }
  const answered = records.some((r) => r.result === 'question')
  const actual: Action =
    actions.length > 0 ? actions[actions.length - 1] : answered ? { do: 'answer' } : { do: 'nothing' }
  let correct: boolean
  if (c.expectAll) {
    correct =
      actions.length === c.expectAll.length && c.expectAll.every((a, i) => same(a, actions[i]))
  } else if (c.expect.do === 'nothing') correct = actions.length === 0
  else {
    correct = actions.length === 1 ? same(c.expect, actions[0]) : same(c.expect, actual)
    if (actions.length > 1) correct = false
  }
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

export type AiStats = {
  calls: number
  totalUsd: number
  medianUsd: number | null
  medianMs: number | null
  maxMs: number | null
}

function aiStats(calls: AiCall[]): AiStats {
  return {
    calls: calls.length,
    totalUsd: calls.reduce((s, c) => s + c.usd, 0),
    medianUsd: median(calls.map((c) => c.usd)),
    medianMs: median(calls.map((c) => c.ms)),
    maxMs: calls.length ? Math.max(...calls.map((c) => c.ms)) : null
  }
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
  ai: AiStats
  /** The same, per model (Haiku, and Sonnet once escalation exists). */
  byModel: Record<string, AiStats>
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
    ai: aiStats(calls),
    byModel: Object.fromEntries(
      [...new Set(calls.map((c) => c.model))].map((m) => [m, aiStats(calls.filter((c) => c.model === m))])
    ),
    byLayer
  }
}

/** One line per case for the console: ✓/✗, who, what was expected and done. */
export function describe(a: Action): string {
  const { do: kind, ...rest } = a
  const v = Object.values(rest)
  return v.length ? `${kind}(${v.join(', ')})` : kind
}

export type RepeatSummary = {
  runs: number
  meanAccuracy: number
  minAccuracy: number
  maxAccuracy: number
  /** Sentences wrong at least once: how many runs got them right. */
  wobbly: { text: string; layer: EvalCase['layer']; correct: number; of: number }[]
}

/** Several runs of the same cases (same order): accuracy spread and the sentences that wobble. */
export function summarizeRuns(runs: CaseResult[][]): RepeatSummary {
  const acc = runs.map((r) => (r.length ? r.filter((x) => x.correct).length / r.length : 0))
  const wobbly: RepeatSummary['wobbly'] = []
  const n = runs[0]?.length ?? 0
  for (let i = 0; i < n; i++) {
    const correct = runs.filter((r) => r[i].correct).length
    if (correct < runs.length) {
      const first = runs[0][i]
      wobbly.push({ text: first.text, layer: first.layer, correct, of: runs.length })
    }
  }
  return {
    runs: runs.length,
    meanAccuracy: acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : 0,
    minAccuracy: acc.length ? Math.min(...acc) : 0,
    maxAccuracy: acc.length ? Math.max(...acc) : 0,
    wobbly
  }
}
