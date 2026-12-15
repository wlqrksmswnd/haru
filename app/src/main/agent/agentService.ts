import type { ActionId, Presentation, ProgressP, ToolOutcome } from '../commands/types'
import { approveCard, opensSafely, resultCard, short, type CardAct } from './agentCards'
import type { AgentResult, AgentRunner, Skipped } from './agentRunner'

/**
 * Stage 3.5-5: what the orchestrator calls for delegate / agentStatus / agentCancel and the
 * result card's `agent:<n>` buttons. "모두 해줘" always goes through a confirm card listing the
 * exact commands (safe mode or not: the agent never gets a permission bypass).
 */
export type AgentTools = {
  delegate(task: string, folders: string[]): Promise<ToolOutcome>
  status(): ToolOutcome
  cancel(): ToolOutcome
  /** An `agent:<n>` button; null when nothing needs showing (a file was opened). */
  act(n: number): Promise<ToolOutcome | null>
}

type Stored =
  | { kind: 'open'; file: string }
  | { kind: 'reveal'; file: string }
  | { kind: 'approve'; skipped: Skipped[]; sessionId?: string }

const MAX_ACTIONS = 50
const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const said = (text: string): ToolOutcome => ({ present: bubble(text) })
const NO_HOOK = '판정 창구가 안 열려서 지금은 맡길 수 없어요. 하루를 다시 켜 주세요'

/** 을/를 after the last syllable. */
function eul(word: string): string {
  const c = word.trim().slice(-1).charCodeAt(0)
  if (!(c >= 0xac00 && c <= 0xd7a3)) return '을(를)'
  return (c - 0xac00) % 28 !== 0 ? '을' : '를'
}

export type AgentServiceDeps = {
  runner: Pick<AgentRunner, 'start' | 'resume' | 'status' | 'cancel' | 'sessionId'>
  resolveFolders: (names: string[]) => Promise<string[]>
  now: () => number
  /** Electron's shell.openPath: '' on success, else the error */
  openPath: (p: string) => Promise<string>
  reveal: (p: string) => void
  /** orchestrator.notifyWhenFree */
  notify: (p: Presentation) => void
  /** orchestrator.progress */
  progress: (p: ProgressP) => void
}

export class AgentService implements AgentTools {
  private actions = new Map<number, Stored>()
  private next = 1
  /** The progress card on screen: its work and what it says now. */
  private card: { task: string; detail: string } | null = null

  constructor(private readonly d: AgentServiceDeps) {}

  async delegate(task: string, folders: string[]): Promise<ToolOutcome> {
    const dirs = folders.length > 0 ? await this.d.resolveFolders(folders) : []
    const r = this.d.runner.start(task, dirs)
    if (r === 'noClaude') return said('맡기는 일은 Claude Code가 있어야 해요')
    if (r === 'noHook') return said(NO_HOOK)
    if (r !== 'started') return said(`지금 '${short(r.busy)}'${eul(short(r.busy))} 하고 있어요. 끝나면 맡겨 주세요`)
    this.showProgress(task, '뒤에서')
    return { present: bubble(`맡았어요: ${short(task)}. 끝나면 알려 드릴게요`), ok: true }
  }

  status(): ToolOutcome {
    const s = this.d.runner.status()
    if (!s) return said('맡긴 일이 없어요')
    const min = Math.floor((this.d.now() - s.startedAt.getTime()) / 60_000)
    const when = min >= 1 ? `${min}분째` : '방금 시작했어요'
    return said(`'${short(s.task)}' ${when}, ${s.doing}이에요`)
  }

  cancel(): ToolOutcome {
    return said(this.d.runner.cancel() ? '그만뒀어요' : '맡긴 일이 없어요')
  }

  /** Every second while work runs: what it does now and for how long. */
  tick(): void {
    if (!this.card) return
    const s = this.d.runner.status()
    if (!s) return
    const min = Math.floor((this.d.now() - s.startedAt.getTime()) / 60_000)
    this.showProgress(this.card.task, min >= 1 ? `${s.doing} · ${min}분째` : s.doing)
  }

  private showProgress(task: string, detail: string): void {
    if (this.card?.task === task && this.card.detail === detail) return
    this.card = { task, detail }
    this.d.progress({ kind: 'progress', id: 'agent', title: `맡긴 일: ${short(task)}`, detail, cancel: 'agentCancel' })
  }

  /** The runner finished: the result card, when the user is free. */
  onDone(r: AgentResult, task: string): void {
    this.card = null
    this.d.progress({ kind: 'progress', id: 'agent', title: '', done: true })
    if (r.status === 'cancelled' && r.files.length === 0) return // "그만뒀어요" was said already
    const sessionId = r.sessionId
    const card = resultCard(r, task, (a: CardAct) =>
      this.remember(a.kind === 'approve' ? { kind: 'approve', skipped: r.skipped, sessionId } : a)
    )
    this.d.notify(card)
  }

  async act(n: number): Promise<ToolOutcome | null> {
    const a = this.actions.get(n)
    if (!a) return null
    if (a.kind === 'reveal' || (a.kind === 'open' && !opensSafely(a.file))) {
      this.d.reveal(a.file)
      return null
    }
    if (a.kind === 'open') {
      const err = await this.d.openPath(a.file)
      return err ? said(`열지 못했어요: ${err}`) : null
    }
    if (a.sessionId === undefined || a.sessionId !== this.d.runner.sessionId()) {
      return said('지난 일이라 이어서 할 수 없어요')
    }
    const keys = a.skipped.map((s) => s.key)
    const run = async (): Promise<Presentation> => {
      switch (this.d.runner.resume(keys)) {
        case 'started':
          this.showProgress(this.d.runner.status()?.task ?? '허락한 일', '뒤에서')
          return bubble('허락한 일을 마저 하라고 했어요. 끝나면 알려 드릴게요')
        case 'busy':
          return bubble('지금 다른 일을 하고 있어요. 끝나면 다시 눌러 주세요')
        case 'tooMany':
          return bubble('해줘는 한 일에 3번까지예요')
        case 'none':
          return bubble('이어서 할 일이 없어요')
        case 'noHook':
          return bubble(NO_HOOK)
      }
    }
    return { confirm: { prompt: approveCard(a.skipped), run } }
  }

  private remember(s: Stored): ActionId {
    const n = this.next++
    this.actions.set(n, s)
    if (this.actions.size > MAX_ACTIONS) this.actions.delete(this.actions.keys().next().value!)
    return `agent:${n}`
  }
}
