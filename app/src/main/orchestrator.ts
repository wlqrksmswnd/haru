import type { Intent, PendingAction, Presentation, ToolOutcome } from './commands/types'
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
  servers: Pick<DevServerManager, 'start' | 'stop' | 'restart' | 'logs'>
  rememberProject: (p: Project) => void
  present: (p: Presentation) => void
  setState: (s: HaruState) => void
}

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })

export class Orchestrator {
  private pending: PendingAction | null = null

  constructor(private readonly deps: Deps) {}

  async handleTranscript(text: string): Promise<void> {
    if (text.trim() === '') {
      this.deps.present(bubble('잘 못 들었어요'))
      return
    }
    const intent = this.deps.match(text)
    if (!intent) {
      this.deps.present(bubble(`아직 모르는 명령이에요: ${text}`))
      return
    }
    if (intent.kind === 'confirm') {
      await this.answer(intent.yes)
      return
    }
    this.pending = null // a new command cancels any pending confirmation
    await this.guarded(() => this.dispatch(intent))
  }

  async handleAction(id: 'yes' | 'no'): Promise<void> {
    await this.answer(id === 'yes')
  }

  private async answer(yes: boolean): Promise<void> {
    const pending = this.pending
    this.pending = null
    if (!pending) {
      this.deps.present(bubble('확인할 게 없어요'))
      return
    }
    if (!yes) {
      this.deps.present(bubble('취소했어요'))
      return
    }
    await this.guarded(async () => this.deps.present(await pending.run()))
  }

  private async guarded(fn: () => Promise<void>): Promise<void> {
    this.deps.setState('working')
    try {
      await fn()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.deps.present(bubble(`문제가 생겼어요: ${message}`))
    } finally {
      this.deps.setState('idle')
    }
  }

  private async dispatch(intent: Exclude<Intent, { kind: 'confirm' }>): Promise<void> {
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
          d.present(bubble(r.error))
          return
        }
        d.rememberProject(r.project)
        const p = r.project
        switch (intent.kind) {
          case 'openProject':
            return this.outcome(await d.openProject(p))
          case 'startServer':
            return this.outcome(await d.servers.start(p))
          case 'stopServer':
            return this.outcome(await d.servers.stop(p))
          case 'restartServer':
            return this.outcome(await d.servers.restart(p))
          case 'showLogs':
            return this.outcome(d.servers.logs(p))
        }
      }
    }
  }

  private outcome(o: ToolOutcome): void {
    if ('confirm' in o) {
      this.pending = o.confirm
      this.deps.present(o.confirm.prompt)
    } else {
      this.deps.present(o.present)
    }
  }
}
