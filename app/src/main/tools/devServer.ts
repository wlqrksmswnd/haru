import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { Exec } from '../shell'
import { pickId, type Presentation, type ToolOutcome } from '../commands/types'
import type { JsonStore, Memory } from '../store/jsonStore'
import type { Project } from '../context/projects'
import { killProcessTree } from './ports'
import { listSubfolders } from './projectParts'

export type ChildLike = {
  /** undefined when the process could not be spawned at all */
  pid: number | undefined
  onLine(cb: (l: string) => void): void
  onExit(cb: (code: number | null) => void): void
}
/** `env` is added to Haru's own environment (build/test runs set CI and colour switches). */
export type Spawner = (cmd: string, cwd: string, env?: Record<string, string>) => ChildLike

const LOG_LIMIT = 500
/** The log panel scrolls, so it can hold more than fits on screen at once. */
const DEFAULT_LOG_LINES = 100
// eslint-disable-next-line no-control-regex
export const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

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

export const realSpawner: Spawner = (cmd, cwd, env) => {
  const child = spawn('powershell.exe', devServerArgs(cmd), {
    cwd,
    windowsHide: true,
    ...(env ? { env: { ...process.env, ...env } } : {})
  })
  return wrapChild(child)
}

/**
 * Lines from stdout/stderr and one exit report. The exit is reported on 'close', after the
 * output streams have ended: on 'exit' the last lines (a test run's summary) may still be
 * on their way.
 */
export function wrapChild(child: ChildProcess): ChildLike {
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
  child.on('close', (code) => reportExit(code))
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue
    readline.createInterface({ input: stream }).on('line', (l) => lineCbs.forEach((cb) => cb(l)))
  }
  return {
    pid: child.pid,
    onLine: (cb) => void lineCbs.push(cb),
    onExit: (cb) => void exitCbs.push(cb)
  }
}

type Running = { child: ChildLike; pid: number; stopping: boolean; project: Project }

/**
 * A server script Haru can offer. `key` is what approvedCommands remembers: `npm run dev` for
 * the project folder (as before), `app> npm run dev` for a subfolder. `run` is what is spawned in `dir`.
 */
type Candidate = { label: string; key: string; run: string; dir: string; body: string }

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
    private readonly readPkg: (dir: string) => unknown,
    private readonly listSubdirs: (dir: string) => string[] = listSubfolders,
    /** does this folder have node_modules? (a fresh clone does not) */
    private readonly hasDeps: (dir: string) => boolean = (dir) =>
      fs.existsSync(path.join(dir, 'node_modules'))
  ) {}

  /** `reselect` ignores the remembered script and asks again. */
  async start(project: Project, opts: { reselect?: boolean } = {}): Promise<ToolOutcome> {
    if (this.running.has(project.path)) return say(`${project.name} 서버는 이미 켜져 있어요`)
    const candidates = this.candidates(project)
    if (candidates.length === 0) return say(`${project.name}에 서버를 켤 스크립트가 없어요`)

    // The most recently chosen command comes first in the approved list.
    const approved = this.memory.get().approvedCommands[project.path] ?? []
    const remembered = approved
      .map((key) => candidates.find((c) => c.key === key))
      .find((c) => c !== undefined)
    if (remembered && !opts.reselect) return say(this.launch(project, remembered))

    const runners = candidates.map((c) => () => this.approveAndLaunch(project, c))
    if (candidates.length === 1) {
      const only = candidates[0]
      return {
        confirm: {
          prompt: {
            kind: 'card',
            title: `${project.name}에서 ${only.key} 실행할까요?`,
            rows: [{ label: only.label, value: only.body }],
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
            ...candidates.map((c, i) => ({ label: `${i + 1}. ${c.label}`, value: c.body })),
            { label: '', value: "'1번'처럼 말해도 돼요. 고른 건 기억해 둘게요" }
          ],
          actions: [
            ...candidates.map((c, i) => ({ id: pickId(i), label: c.label })),
            { id: 'no', label: '취소' }
          ]
        },
        run: runners[0],
        choices: runners
      }
    }
  }

  /**
   * Server scripts of the project folder; only when it has none, those of its direct
   * subfolders ("app: dev"), at most MAX_SCRIPTS in all.
   */
  private candidates(project: Project): Candidate[] {
    const scriptsIn = (dir: string): ServerScript[] => {
      try {
        return serverScripts(this.readPkg(dir))
      } catch {
        return [] // missing or invalid package.json: same as having no script
      }
    }
    const top = scriptsIn(project.path)
    if (top.length > 0) {
      return top.map((s) => ({
        label: s.name,
        key: npmRun(s.name),
        run: npmRun(s.name),
        dir: project.path,
        body: s.body
      }))
    }
    const out: Candidate[] = []
    for (const sub of this.listSubdirs(project.path)) {
      const dir = path.join(project.path, sub)
      for (const s of scriptsIn(dir)) {
        out.push({
          label: `${sub}: ${s.name}`,
          key: `${sub}> ${npmRun(s.name)}`,
          run: npmRun(s.name),
          dir,
          body: s.body
        })
      }
    }
    return out.slice(0, MAX_SCRIPTS)
  }

  private async approveAndLaunch(project: Project, c: Candidate): Promise<Presentation> {
    if (this.running.has(project.path)) return bubble(`${project.name} 서버는 이미 켜져 있어요`)
    this.memory.update((m) => {
      const rest = (m.approvedCommands[project.path] ?? []).filter((k) => k !== c.key)
      m.approvedCommands[project.path] = [c.key, ...rest]
    })
    return bubble(this.launch(project, c))
  }

  /** Root PID of each running Haru server → its project (for "who owns this port"). */
  ownedPids(): Map<number, Project> {
    return new Map([...this.running.values()].map((r) => [r.pid, r.project]))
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
    const results = await Promise.allSettled(entries.map((e) => killProcessTree(this.exec, e.pid)))
    for (const r of results) {
      if (r.status === 'rejected') console.error('[haru] failed to stop dev server:', r.reason)
    }
  }

  logs(project: Project, n = DEFAULT_LOG_LINES): ToolOutcome {
    const lines = this.logBuffers.get(project.path)
    if (!lines || lines.length === 0) return say(`${project.name} 로그가 아직 없어요`)
    return {
      present: {
        kind: 'log',
        title: `${project.name} 로그`,
        lines: lines.slice(-n),
        running: this.running.has(project.path)
      }
    }
  }

  private launch(project: Project, c: Candidate): string {
    const logs: string[] = []
    this.logBuffers.set(project.path, logs)
    // A fresh clone has no packages and the server would die at once: install first, same process.
    const install = c.run.startsWith('npm ') && !this.hasDeps(c.dir) && !this.hasDeps(project.path)
    const run = install ? `npm install; if ($LASTEXITCODE -eq 0) { ${c.run} }` : c.run
    const child = this.spawnFn(run, c.dir)
    if (child.pid === undefined) return '서버를 시작하지 못했어요'
    const entry: Running = { child, pid: child.pid, stopping: false, project }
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
    return install
      ? `${project.name}에 패키지가 없어서 npm install부터 하고 서버를 켜요`
      : `${project.name} 서버 켜는 중이에요`
  }
}
