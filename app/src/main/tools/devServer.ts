import { spawn } from 'node:child_process'
import readline from 'node:readline'
import type { Exec } from '../shell'
import type { Presentation, ToolOutcome } from '../commands/types'
import type { JsonStore, Memory } from '../store/jsonStore'
import type { Project } from '../context/projects'
import { killProcessTree } from './ports'

export type ChildLike = {
  /** undefined when the process could not be spawned at all */
  pid: number | undefined
  onLine(cb: (l: string) => void): void
  onExit(cb: (code: number | null) => void): void
}
export type Spawner = (cmd: string, cwd: string) => ChildLike

const LOG_LIMIT = 500
const DEFAULT_LOG_LINES = 20
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

export function findDevCommand(pkgJson: unknown): string | null {
  const scripts = (pkgJson as { scripts?: Record<string, unknown> } | null)?.scripts
  if (!scripts || typeof scripts !== 'object') return null
  if (typeof scripts.dev === 'string') return 'npm run dev'
  if (typeof scripts.start === 'string') return 'npm run start'
  return null
}

export function extractUrl(line: string): string | null {
  return /https?:\/\/[^\s,;)\]'"]+/.exec(line)?.[0] ?? null
}

/** npm is npm.ps1 on many machines, which the default Restricted policy refuses to run. */
export function devServerArgs(cmd: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd]
}

export const realSpawner: Spawner = (cmd, cwd) => {
  const child = spawn('powershell.exe', devServerArgs(cmd), {
    cwd,
    windowsHide: true
  })
  const lineCbs: ((l: string) => void)[] = []
  const exitCbs: ((code: number | null) => void)[] = []
  let exited = false
  const reportExit = (code: number | null): void => {
    if (exited) return
    exited = true
    exitCbs.forEach((cb) => cb(code))
  }
  // Without an 'error' listener a failed spawn would be an uncaught exception in main.
  child.on('error', (err) => {
    console.error(`[haru] dev server spawn error: ${err.message}`)
    reportExit(null)
  })
  child.on('exit', (code) => reportExit(code))
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream }).on('line', (l) => lineCbs.forEach((cb) => cb(l)))
  }
  return {
    pid: child.pid,
    onLine: (cb) => void lineCbs.push(cb),
    onExit: (cb) => void exitCbs.push(cb)
  }
}

type Running = { child: ChildLike; pid: number; stopping: boolean }

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const say = (text: string): ToolOutcome => ({ present: bubble(text) })

export class DevServerManager {
  private running = new Map<string, Running>()
  private logBuffers = new Map<string, string[]>()

  constructor(
    private readonly spawnFn: Spawner,
    private readonly exec: Exec,
    private readonly memory: JsonStore<Memory>,
    private readonly notify: (p: Presentation) => void,
    private readonly readPkg: (dir: string) => unknown
  ) {}

  async start(project: Project): Promise<ToolOutcome> {
    if (this.running.has(project.path)) return say(`${project.name} 서버는 이미 켜져 있어요`)
    let pkg: unknown = null
    try {
      pkg = this.readPkg(project.path)
    } catch {
      // missing or invalid package.json: same as having no script
    }
    const cmd = findDevCommand(pkg)
    if (!cmd) return say(`${project.name}에는 dev나 start 스크립트가 없어요`)

    const approved = this.memory.get().approvedCommands[project.path] ?? []
    if (approved.includes(cmd)) return say(this.launch(project, cmd))
    return {
      confirm: {
        prompt: {
          kind: 'card',
          title: `${project.name}에서 ${cmd} 실행할까요?`,
          rows: [],
          actions: [
            { id: 'yes', label: '예' },
            { id: 'no', label: '아니오' }
          ]
        },
        run: async () => {
          if (this.running.has(project.path))
            return bubble(`${project.name} 서버는 이미 켜져 있어요`)
          this.memory.update((m) => {
            const list = (m.approvedCommands[project.path] ??= [])
            if (!list.includes(cmd)) list.push(cmd)
          })
          return bubble(this.launch(project, cmd))
        }
      }
    }
  }

  async stop(project: Project): Promise<ToolOutcome> {
    const entry = this.running.get(project.path)
    if (!entry) return say(`${project.name} 켜진 서버가 없어요`)
    entry.stopping = true
    try {
      await killProcessTree(this.exec, entry.pid)
    } catch {
      entry.stopping = false
      return say(`${project.name} 서버를 끄지 못했어요`)
    }
    this.running.delete(project.path)
    return say(`${project.name} 서버 껐어요`)
  }

  async restart(project: Project): Promise<ToolOutcome> {
    if (this.running.has(project.path)) {
      const stopped = await this.stop(project)
      if (this.running.has(project.path)) return stopped // stop failed; do not start a second copy
    }
    return this.start(project)
  }

  /** Kill every Haru-owned server (used on quit). Failures are logged, not thrown. */
  async stopAll(): Promise<void> {
    const entries = [...this.running.values()]
    this.running.clear()
    entries.forEach((e) => (e.stopping = true))
    const results = await Promise.allSettled(
      entries.map((e) => killProcessTree(this.exec, e.pid))
    )
    for (const r of results) {
      if (r.status === 'rejected') console.error('[haru] failed to stop dev server:', r.reason)
    }
  }

  logs(project: Project, n = DEFAULT_LOG_LINES): ToolOutcome {
    const lines = this.logBuffers.get(project.path)
    if (!lines || lines.length === 0) return say(`${project.name} 로그가 아직 없어요`)
    return {
      present: {
        kind: 'card',
        title: `${project.name} 로그`,
        rows: lines.slice(-n).map((value) => ({ label: '', value }))
      }
    }
  }

  private launch(project: Project, cmd: string): string {
    const logs: string[] = []
    this.logBuffers.set(project.path, logs)
    const child = this.spawnFn(cmd, project.path)
    if (child.pid === undefined) return '서버를 시작하지 못했어요'
    const entry: Running = { child, pid: child.pid, stopping: false }
    this.running.set(project.path, entry)
    let urlSeen = false

    child.onLine((raw) => {
      const line = raw.replace(ANSI, '')
      logs.push(line)
      if (logs.length > LOG_LIMIT) logs.shift()
      if (urlSeen) return
      const url = extractUrl(line)
      if (!url) return
      urlSeen = true
      this.notify(bubble(`${project.name} 서버가 ${url} 에서 켜졌어요`))
    })
    child.onExit((code) => {
      if (entry.stopping) return
      if (this.running.get(project.path) === entry) this.running.delete(project.path)
      this.notify(
        bubble(
          code === 0
            ? `${project.name} 서버가 종료됐어요`
            : `${project.name} 서버가 꺼졌어요 (코드 ${code ?? '알 수 없음'}). 로그 보여줘 라고 하면 볼 수 있어요`
        )
      )
    })
    return `${project.name} 서버 켜는 중이에요`
  }
}
