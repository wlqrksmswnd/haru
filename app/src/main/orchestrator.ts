import {
  CONFIRM_TTL_MS,
  type ActionId,
  type Intent,
  type PendingAction,
  type Presentation,
  type ToolOutcome
} from './commands/types'
import type { Project, Resolution } from './context/projects'
import type { DevServerManager } from './tools/devServer'

export type HaruState = 'idle' | 'listening' | 'working'

export type Deps = {
  match: (t: string) => Intent | null
  launchApp: (app: string) => Promise<ToolOutcome>
  checkPort: (p: number) => Promise<ToolOutcome>
  killPort: (p: number) => Promise<ToolOutcome>
  resolveProject: (spoken?: string) => Promise<Resolution>
  openProject: (p: Project) => Promise<ToolOutcome>
  servers: Pick<DevServerManager, 'start' | 'stop' | 'restart'>
  /** Opens the log window for the project (or says there is nothing to show). */
  showLogs: (p: Project) => ToolOutcome
  rememberProject: (p: Project) => void
  present: (p: Presentation) => void
  setState: (s: HaruState) => void
  now?: () => number
}

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })

export class Orchestrator {
  private pending: { action: PendingAction; at: number } | null = null

  constructor(private readonly deps: Deps) {}

  /**
   * The single way anything reaches the overlay. Showing something other than the pending
   * prompt replaces the confirm card on screen, so the pending action is dropped with it:
   * a later stray "네" can then never run an action whose card the user no longer sees.
   */
  notify(p: Presentation): void {
    if (this.pending && p !== this.pending.action.prompt) this.pending = null
    this.deps.present(p)
  }

  async handleTranscript(text: string): Promise<void> {
    if (text.trim() === '') {
      this.notify(bubble('잘 못 들었어요'))
      return
    }
    const intent = this.deps.match(text)
    if (!intent) {
      this.notify(bubble(`아직 모르는 명령이에요: ${text}`))
      return
    }
    if (intent.kind === 'confirm') {
      await this.answer(intent.yes)
      return
    }
    if (intent.kind === 'choose') {
      await this.choose(intent.index)
      return
    }
    this.pending = null // a new command cancels any pending confirmation
    await this.guarded(() => this.dispatch(intent))
  }

  async handleAction(id: ActionId): Promise<void> {
    if (id.startsWith('pick:')) await this.choose(Number(id.slice(5)))
    else await this.answer(id === 'yes')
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
    await this.guarded(async () => this.notify(await choice()))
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

  private async dispatch(intent: Exclude<Intent, { kind: 'confirm' | 'choose' }>): Promise<void> {
    const d = this.deps
    switch (intent.kind) {
      case 'launchApp':
        return this.outcome(await d.launchApp(intent.app))
      case 'checkPort':
        return this.outcome(await d.checkPort(intent.port))
      case 'killPort':
        return this.outcome(await d.killPort(intent.port))
      case 'openProject':
      case 'startServer':
      case 'stopServer':
      case 'restartServer':
      case 'showLogs': {
        const r = await d.resolveProject(intent.project)
        if ('error' in r) {
          this.notify(bubble(r.error))
          return
        }
        d.rememberProject(r.project)
        const p = r.project
        switch (intent.kind) {
          case 'openProject':
            return this.outcome(await d.openProject(p))
          case 'startServer':
            return this.outcome(
              await (intent.reselect ? d.servers.start(p, { reselect: true }) : d.servers.start(p))
            )
          case 'stopServer':
            return this.outcome(await d.servers.stop(p))
          case 'restartServer':
            return this.outcome(await d.servers.restart(p))
          case 'showLogs':
            return this.outcome(d.showLogs(p))
        }
      }
    }
  }

  private outcome(o: ToolOutcome): void {
    if ('confirm' in o) {
      this.pending = { action: o.confirm, at: this.now() }
      this.notify(o.confirm.prompt)
    } else {
      this.notify(o.present)
    }
  }
}
