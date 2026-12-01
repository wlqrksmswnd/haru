import { spawn } from 'node:child_process'
import readline from 'node:readline'
import type { Exec } from '../shell'
import { pickId, type Presentation, type ToolOutcome } from '../commands/types'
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

const LOG_LIMIT = 2000
/** 'reset' = a new run started, so earlier lines belong to the previous run. */
export type LogEvent = { kind: 'reset' } | { kind: 'line'; line: string }
export type LogListener = (projectPath: string, e: LogEvent) => void
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

/** A package.json script that might start a server, with what it actually runs. */
export type ServerScript = { name: string; body: string }

const MAX_SCRIPTS = 6
const PREFERRED = ['dev', 'start', 'serve']
/** Scripts that build, check or tear down rather than serve. */
const NOT_A_SERVER =
  /^(pre|post)|build|lint|test|typecheck|type-check|tsc|compile|format|prettier|clean|zip|deploy|release|publish|prepare|install|eject|stop|storybook:build/i

/** Server-like scripts from package.json: dev, start, serve first, then the rest in file order. */
export function serverScripts(pkgJson: unknown): ServerScript[] {
  const scripts = (pkgJson as { scripts?: unknown } | null)?.scripts
  if (!scripts || typeof scripts !== 'object') return []
  const all = Object.entries(scripts as Record<string, unknown>)
    .filter((e): e is [string, string] => typeof e[1] === 'string')
    .filter(([name]) => PREFERRED.includes(name) || !NOT_A_SERVER.test(name))
    .map(([name, body]) => ({ name, body }))
  const rank = (s: ServerScript): number => {
    const i = PREFERRED.indexOf(s.name)
    return i === -1 ? PREFERRED.length : i
  }
  return all.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_SCRIPTS) // sort is stable
}

export const npmRun = (name: string): string => `npm run ${name}`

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
  private logListeners = new Set<LogListener>()

  constructor(
    private readonly spawnFn: Spawner,
    private readonly exec: Exec,
    private readonly memory: JsonStore<Memory>,
    private readonly notify: (p: Presentation) => void,
    private readonly readPkg: (dir: string) => unknown
  ) {}

  /** `reselect` ignores the remembered script and asks again. */
  async start(project: Project, opts: { reselect?: boolean } = {}): Promise<ToolOutcome> {
    if (this.running.has(project.path)) return say(`${project.name} 서버는 이미 켜져 있어요`)
    let pkg: unknown = null
    try {
      pkg = this.readPkg(project.path)
    } catch {
      // missing or invalid package.json: same as having no script
    }
    const scripts = serverScripts(pkg)
    if (scripts.length === 0) return say(`${project.name}의 package.json에 서버를 켤 스크립트가 없어요`)

    // The most recently chosen command comes first in the approved list.
    const approved = this.memory.get().approvedCommands[project.path] ?? []
    const remembered = approved.find((cmd) => scripts.some((s) => npmRun(s.name) === cmd))
    if (remembered && !opts.reselect) return say(this.launch(project, remembered))

    const runners = scripts.map((s) => () => this.approveAndLaunch(project, npmRun(s.name)))
    if (scripts.length === 1) {
      const only = scripts[0]
      return {
        confirm: {
          prompt: {
            kind: 'card',
            title: `${project.name}에서 ${npmRun(only.name)} 실행할까요?`,
            rows: [{ label: only.name, value: only.body }],
            actions: [
              { id: 'yes', label: '예' },
              { id: 'no', label: '아니오' }
            ]
          },
          run: runners[0]
        }
      }
    }
    return {
      confirm: {
        prompt: {
          kind: 'card',
          title: `${project.name} 서버를 어떤 스크립트로 켤까요?`,
          rows: [
            ...scripts.map((s, i) => ({ label: `${i + 1}. ${s.name}`, value: s.body })),
            { label: '', value: "'1번'처럼 말해도 돼요. 고른 건 기억해 둘게요" }
          ],
          actions: [
            ...scripts.map((s, i) => ({ id: pickId(i), label: s.name })),
            { id: 'no', label: '취소' }
          ]
        },
        run: runners[0],
        choices: runners
      }
    }
  }

  private async approveAndLaunch(project: Project, cmd: string): Promise<Presentation> {
    if (this.running.has(project.path)) return bubble(`${project.name} 서버는 이미 켜져 있어요`)
    this.memory.update((m) => {
      const rest = (m.approvedCommands[project.path] ?? []).filter((c) => c !== cmd)
      m.approvedCommands[project.path] = [cmd, ...rest]
    })
    return bubble(this.launch(project, cmd))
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

  /** Lines of the latest run (kept after it exits), or null if it never ran. */
  logLines(project: Project): string[] | null {
    const lines = this.logBuffers.get(project.path)
    return lines ? [...lines] : null
  }

  /** Live log events for every project; returns an unsubscribe function. */
  onLog(cb: LogListener): () => void {
    this.logListeners.add(cb)
    return () => void this.logListeners.delete(cb)
  }

  private emitLog(projectPath: string, e: LogEvent): void {
    this.logListeners.forEach((cb) => cb(projectPath, e))
  }

  private launch(project: Project, cmd: string): string {
    const logs: string[] = []
    this.logBuffers.set(project.path, logs)
    this.emitLog(project.path, { kind: 'reset' })
    const child = this.spawnFn(cmd, project.path)
    if (child.pid === undefined) return '서버를 시작하지 못했어요'
    const entry: Running = { child, pid: child.pid, stopping: false }
    this.running.set(project.path, entry)
    let urlSeen = false

    child.onLine((raw) => {
      const line = raw.replace(ANSI, '')
      logs.push(line)
      if (logs.length > LOG_LIMIT) logs.shift()
      this.emitLog(project.path, { kind: 'line', line })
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
