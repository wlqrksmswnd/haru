import {
  CONFIRM_TTL_MS,
  type ActionId,
  type CardRow,
  type Intent,
  type PendingAction,
  type Presentation,
  type ToolOutcome
} from './commands/types'
import { CORRECTION_TTL_MS, matchCorrection } from './ai/correction'
import type { AiContext, AiResult, ExecIntent, Interpreter } from './ai/types'
import { normalizeAlias, type Project, type Resolution } from './context/projects'
import type { DevServerManager } from './tools/devServer'
import type { TaskRunner } from './tools/taskRunner'

export type HaruState = 'idle' | 'listening' | 'working'
export type AliasKind = 'app' | 'project'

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
  learnAlias: (kind: AliasKind, spoken: string, target: string) => void
  copy: (text: string) => void
  openUrl: (url: string) => void
  /** Brings the Claude app window to the front (a Claude Code notice was clicked). */
  showClaude: () => Promise<ToolOutcome>
  present: (p: Presentation) => void
  setState: (s: HaruState) => void
  now?: () => number
  /** Timer for deferred notices; setTimeout by default. */
  schedule?: (fn: () => void, ms: number) => void
}

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const NO_KEY = 'AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)'
/** A deferred notice shows this long after the card it waited for was answered. */
export const FLUSH_DELAY_MS = 5_000
/** Answers longer than this, with sources, or with a command go on a card. */
const ANSWER_BUBBLE_MAX = 40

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
/** The AI answer card on screen, whose copy/open buttons still work. */
type LastAnswer = { copyText: string; urls: string[]; shown: Presentation }

export class Orchestrator {
  private pending: { action: PendingAction; at: number } | null = null
  private lastAi: LastAi | null = null
  private lastAnswer: LastAnswer | null = null
  private noKeyNoticed = false
  /** A notice waiting for the pending card to finish; only the latest is kept. */
  private deferred: Presentation | null = null

  constructor(private readonly deps: Deps) {}

  /**
   * The single way anything reaches the overlay. Showing something other than the pending
   * prompt replaces the confirm card on screen, so the pending action is dropped with it:
   * a later stray "네" can then never run an action whose card the user no longer sees.
   * The same goes for a correctable AI command and an answer card's buttons.
   */
  notify(p: Presentation): void {
    if (this.pending && p !== this.pending.action.prompt) this.pending = null
    if (this.lastAi && p !== this.lastAi.shown) this.lastAi = null
    if (this.lastAnswer && p !== this.lastAnswer.shown) this.lastAnswer = null
    this.deps.present(p)
    // Whatever ended the pending card (answer, choice, new command) has just been shown:
    // the waiting notice follows a little later so that result can be read first.
    if (this.deferred && !this.pending) this.schedule(() => this.flushDeferred(), FLUSH_DELAY_MS)
  }

  /**
   * For notices nobody asked for (Claude Code, finished tests): a confirm or choice card
   * waiting for an answer is never replaced, so its action is not silently cancelled. The
   * notice shows after the card is answered or expires; of several, only the latest.
   */
  notifyWhenFree(p: Presentation): void {
    if (this.isFree()) {
      this.deferred = null
      return this.notify(p)
    }
    this.deferred = p
    this.scheduleAtExpiry()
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
    this.deferred = null
    this.notify(p)
  }

  private schedule(fn: () => void, ms: number): void {
    if (this.deps.schedule) this.deps.schedule(fn, ms)
    else setTimeout(fn, ms)
  }

  /** `ai: false` for speech that may be a false wake: rules only, never an AI call. */
  async handleTranscript(text: string, opts: { ai?: boolean } = {}): Promise<void> {
    if (text.trim() === '') {
      this.notify(bubble('잘 못 들었어요'))
      return
    }
    const intent = this.deps.match(text)
    if (intent?.kind === 'confirm') {
      await this.answer(intent.yes)
      return
    }
    if (intent?.kind === 'choose') {
      await this.choose(intent.index)
      return
    }
    if (intent?.kind === 'misheard' || intent?.kind === 'learningStats') {
      this.notify(bubble('아직 준비 중이에요'))
      return
    }
    const correction = matchCorrection(text)
    if (correction && this.pending) {
      // A confirm card is waiting: "아니, …" is a no before it is anything else.
      await this.answer(false)
      return
    }
    const last = this.lastAi
    if (correction && last && this.now() - last.at < CORRECTION_TTL_MS) {
      await this.guarded(() => this.correct(last, correction.name))
      return
    }
    this.pending = null // a new command cancels any pending confirmation
    const ai = opts.ai !== false ? this.deps.ai : undefined
    await this.guarded(async () => {
      let miss: ToolOutcome | null = null
      if (intent) {
        const o = await this.run(intent)
        if (!ai || !('present' in o) || !o.miss) return this.show(o)
        miss = o // the AI may know the name the rules could not find
      }
      if (!ai) return this.notify(bubble(`아직 모르는 명령이에요: ${text}`))
      await this.viaAi(ai, text, miss)
    })
  }

  async handleAction(id: ActionId): Promise<void> {
    if (id === 'copy') return this.copyAnswer()
    if (id === 'showClaude')
      return this.guarded(async () => this.show(await this.deps.showClaude()))
    if (id.startsWith('open:')) return this.openSource(Number(id.slice(5)))
    if (id.startsWith('pick:')) await this.choose(Number(id.slice(5)))
    else await this.answer(id === 'yes')
  }

  private copyAnswer(): void {
    const a = this.lastAnswer
    if (!a) return this.notify(bubble('복사할 게 없어요'))
    this.deps.copy(a.copyText)
    this.notify(bubble('복사했어요'))
  }

  /** Opens in the browser and leaves the card up so another source can be opened too. */
  private openSource(index: number): void {
    const url = this.lastAnswer?.urls[index]
    if (url && isWebUrl(url)) this.deps.openUrl(url)
  }

  private async viaAi(
    ai: NonNullable<Deps['ai']>,
    text: string,
    miss: ToolOutcome | null
  ): Promise<void> {
    const r = await ai.interpreter.interpret(text, await ai.context())
    const unknown = (): void =>
      miss ? this.show(miss) : this.notify(bubble(`아직 모르는 명령이에요: ${text}`))
    switch (r.kind) {
      case 'intent':
        return this.runAi(r.intent, r.spokenName)
      case 'answer':
        return this.showAnswer(r)
      case 'unknown':
        return unknown()
      case 'error':
        if (r.reason === 'failed') {
          console.error('[haru] ai failed:', r.detail)
          return this.notify(bubble('AI가 응답하지 않아요'))
        }
        if (this.noKeyNoticed) return unknown()
        this.noKeyNoticed = true
        return this.notify(bubble(NO_KEY))
    }
  }

  private async runAi(intent: ExecIntent, spokenName?: string): Promise<void> {
    if (intent.kind !== 'launchApp' && intent.kind !== 'openProject') {
      return this.show(await this.run(intent)) // ports and servers: same cards as by rule
    }
    const kind: AliasKind = intent.kind === 'launchApp' ? 'app' : 'project'
    const target = intent.kind === 'launchApp' ? intent.app : intent.project
    let o = await this.run(intent)
    if ('present' in o && o.ok) {
      if (spokenName && target && normalizeAlias(spokenName) !== normalizeAlias(target)) {
        this.deps.learnAlias(kind, spokenName, target)
        o = withNote(o, `'${spokenName}'${eul(spokenName)} 기억했어요`)
      } else {
        o = withNote(o, 'AI가 알아들었어요')
      }
    }
    this.showCorrectable(o, kind, spokenName)
  }

  /** "아니, ○○": run the same kind of command on the corrected name, and relearn the alias. */
  private async correct(last: LastAi, name: string): Promise<void> {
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
    if ('present' in o && o.miss) return this.notify(bubble(`'${name}'${eul(name)} 못 찾았어요`))
    const spoken = last.spokenName
    if ('present' in o && o.ok && spoken) {
      this.deps.learnAlias(last.kind, spoken, target)
      o = withNote(o, `'${spoken}'${eul(spoken)} ${name}${euro(name)} 고쳤어요`)
    }
    this.showCorrectable(o, last.kind, spoken)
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

  private showAnswer(a: Extract<AiResult, { kind: 'answer' }>): void {
    if (a.sources.length === 0 && !a.command && a.text.length <= ANSWER_BUBBLE_MAX) {
      return this.notify(bubble(a.text))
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
      ]
    }
    this.notify(card)
    this.lastAnswer = { copyText: a.copyText, urls: a.sources.map((s) => s.url), shown: card }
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
    await this.guarded(async () => {
      const r = await choice()
      // A choice may lead to another card (a candidate that needs confirming).
      if ('kind' in r) this.notify(r)
      else this.show(r)
    })
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async answer(yes: boolean): Promise<void> {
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
      this.notify(bubble('취소했어요'))
      return
    }
    await this.guarded(async () => this.notify(await pending.action.run()))
  }

  private async guarded(fn: () => Promise<void>): Promise<void> {
    this.deps.setState('working')
    try {
      await fn()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.notify(bubble(`문제가 생겼어요: ${message}`))
    } finally {
      this.deps.setState('idle')
    }
  }

  /** Runs the intent and returns what to show; nothing is shown yet. */
  private async run(intent: ExecIntent): Promise<ToolOutcome> {
    const d = this.deps
    switch (intent.kind) {
      case 'launchApp':
        return d.launchApp(intent.app)
      case 'checkPort':
        return d.checkPort(intent.port)
      case 'killPort':
        return d.killPort(intent.port)
      case 'showClaude':
        return d.showClaude()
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

  private show(o: ToolOutcome): void {
    if ('confirm' in o) {
      this.pending = { action: o.confirm, at: this.now() }
      this.notify(o.confirm.prompt)
    } else {
      this.notify(o.present)
    }
  }
}
