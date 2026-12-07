import {
  HOLD_MS,
  pickId,
  type CardRow,
  type Presentation,
  type ToolOutcome
} from '../commands/types'
import type { Project } from '../context/projects'
import type { Exec } from '../shell'
import type { JsonStore, Memory } from '../store/jsonStore'
import { ANSI, type ChildLike, type Spawner } from './devServer'
import { killProcessTree } from './ports'
import { findParts, type Part } from './projectParts'
import { readBuildResult, readTestResult, type TaskResult } from './testOutput'

export type TaskKind = 'test' | 'build'

/** A build or test that runs longer than this is stopped. */
export const TASK_TIMEOUT_MS = 600_000
/** CI=true keeps vitest/jest from staying in watch mode; no colours; UTF-8 from Python. */
export const TASK_ENV: Record<string, string> = {
  CI: 'true',
  FORCE_COLOR: '0',
  NO_COLOR: '1',
  PYTHONIOENCODING: 'utf-8'
}
/** PowerShell re-encodes what the command prints; UTF-8 keeps Korean test names readable. */
const UTF8_CONSOLE = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; '
const LOG_LIMIT = 500
const DEFAULT_LOG_LINES = 100

const WORD: Record<TaskKind, string> = { test: '테스트', build: '빌드' }
const LOG_HINT: CardRow = { label: '', value: "'테스트 로그 보여줘'로 전체를 볼 수 있어요" }

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const say = (text: string): ToolOutcome => ({ present: bubble(text) })
const held = (text: string): Presentation => ({ kind: 'bubble', text, holdMs: HOLD_MS })
const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`

/** What runs `kind` in this part, as shown on cards and remembered; null when it has none. */
export function taskCommand(part: Part, kind: TaskKind): string | null {
  if (part.npm && part.npm.scripts[kind] !== undefined) return `npm run ${kind}`
  if (kind === 'test' && part.pytest) return `& ${quote(part.pytest.python)} -m pytest -q`
  return null
}

type Target = { part: Part; cmd: string }
const keyOf = (t: Target): string => `${t.part.label}> ${t.cmd}`
/** `lines`: what the part printed, for the AI failure summary. */
type PartResult = TaskResult & { label: string; lines: string[]; startFailed?: true }

/** One build/test run of a project: its parts one after another. */
/** `currentExited`: the current part's process has ended (also while Haru was stopping it). */
type Run = { kind: TaskKind; current: ChildLike | null; currentExited: boolean; stopped: boolean }

export class TaskRunner {
  private running = new Map<string, Run>()

  /** A build or test Haru started is running (its result is shown when it ends). */
  busy(): boolean {
    return this.running.size > 0
  }
  private logBuffers = new Map<string, { kind: TaskKind; lines: string[] }>()

  constructor(
    private readonly spawnFn: Spawner,
    private readonly exec: Exec,
    private readonly memory: JsonStore<Memory>,
    /** Results arrive unasked, so index.ts passes the orchestrator's notifyWhenFree. */
    private readonly notify: (p: Presentation) => void,
    private readonly findPartsFn: (p: Project) => Part[] = findParts,
    private readonly schedule: (fn: () => void, ms: number) => void = (fn, ms) =>
      void setTimeout(fn, ms),
    /** One-line AI summary of a failure's output; null (or a rejection) means none. */
    private readonly summarize?: (lines: string[]) => Promise<string | null>
  ) {}

  /**
   * One place → run if remembered, else one confirm card. Several → a choice card with
   * "모두" last; choosing is the approval and is remembered.
   */
  run(project: Project, kind: TaskKind): ToolOutcome {
    const busy = this.running.get(project.path)
    if (busy) return say(`이미 ${WORD[busy.kind]} 중이에요`)
    const targets = this.findPartsFn(project)
      .map((part) => ({ part, cmd: taskCommand(part, kind) }))
      .filter((t): t is Target => t.cmd !== null)
    if (targets.length === 0) {
      return say(
        kind === 'test' ? `${project.name}에 테스트가 없어요` : `${project.name}에 빌드할 게 없어요`
      )
    }
    const go = (chosen: Target[]) => async (): Promise<Presentation> => {
      if (this.running.has(project.path))
        return bubble(`이미 ${WORD[this.running.get(project.path)!.kind]} 중이에요`)
      this.remember(project, chosen)
      return bubble(this.start(project, kind, chosen))
    }
    if (targets.length === 1) {
      const only = targets[0]
      const approved = this.memory.get().approvedCommands[project.path] ?? []
      if (approved.includes(keyOf(only))) return say(this.start(project, kind, targets))
      return {
        confirm: {
          prompt: {
            kind: 'card',
            title: `${project.name}에서 ${only.cmd} 실행할까요?`,
            rows: [{ label: only.part.label, value: only.cmd }],
            actions: [
              { id: 'yes', label: '예' },
              { id: 'no', label: '아니오' }
            ]
          },
          run: go(targets)
        }
      }
    }
    const choices = [...targets.map((t) => go([t])), go(targets)]
    const all = targets.length
    return {
      confirm: {
        prompt: {
          kind: 'card',
          title:
            kind === 'test'
              ? `${project.name} 어디서 테스트를 돌릴까요?`
              : `${project.name} 어디서 빌드할까요?`,
          rows: [
            ...targets.map((t, i) => ({ label: `${i + 1}. ${t.part.label}`, value: t.cmd })),
            { label: `${all + 1}. 모두`, value: '차례로 전부' },
            { label: '', value: "'2번'처럼 말해도 돼요" }
          ],
          actions: [
            ...targets.map((t, i) => ({ id: pickId(i), label: t.part.label })),
            { id: pickId(all), label: '모두' },
            { id: 'no', label: '취소' }
          ]
        },
        run: choices[0],
        choices
      }
    }
  }

  async stop(project: Project): Promise<ToolOutcome> {
    const run = this.running.get(project.path)
    if (!run) return say('돌고 있는 테스트나 빌드가 없어요')
    run.stopped = true
    this.running.delete(project.path)
    const pid = run.current?.pid
    if (pid !== undefined) {
      try {
        await killProcessTree(this.exec, pid)
      } catch {
        // Still running: keep tracking it, so its result still comes and no second copy starts.
        if (this.resume(project, run))
          return say(`${project.name} ${WORD[run.kind]}를 멈추지 못했어요`)
      }
    }
    return say(`${project.name} ${WORD[run.kind]} 멈췄어요`)
  }

  logs(project: Project, n = DEFAULT_LOG_LINES): ToolOutcome {
    const buf = this.logBuffers.get(project.path)
    if (!buf || buf.lines.length === 0) return say('테스트나 빌드 로그가 아직 없어요')
    return {
      present: {
        kind: 'log',
        title: `${project.name} ${WORD[buf.kind]} 로그`,
        lines: buf.lines.slice(-n),
        running: this.running.has(project.path)
      }
    }
  }

  /** Stops everything (on quit); failures are logged, not thrown. */
  async stopAll(): Promise<void> {
    const runs = [...this.running.values()]
    this.running.clear()
    runs.forEach((r) => (r.stopped = true))
    const pids = runs.map((r) => r.current?.pid).filter((p): p is number => p !== undefined)
    const results = await Promise.allSettled(pids.map((pid) => killProcessTree(this.exec, pid)))
    for (const r of results) {
      if (r.status === 'rejected') console.error('[haru] failed to stop task:', r.reason)
    }
  }

  /**
   * After a failed kill: track the run again unless its process ended anyway (taskkill then
   * fails too) or another run took its place. True when it was put back.
   */
  private resume(project: Project, run: Run): boolean {
    if (run.currentExited || this.running.has(project.path)) return false
    run.stopped = false
    this.running.set(project.path, run)
    return true
  }

  private remember(project: Project, chosen: Target[]): void {
    this.memory.update((m) => {
      const keys = chosen.map(keyOf)
      const rest = (m.approvedCommands[project.path] ?? []).filter((k) => !keys.includes(k))
      m.approvedCommands[project.path] = [...keys, ...rest]
    })
  }

  /** Starts the parts one after another; returns what to say now. */
  private start(project: Project, kind: TaskKind, targets: Target[]): string {
    const run: Run = { kind, current: null, currentExited: false, stopped: false }
    this.running.set(project.path, run)
    const log = { kind, lines: [] as string[] }
    this.logBuffers.set(project.path, log)
    const push = (line: string): void => {
      log.lines.push(line)
      if (log.lines.length > LOG_LIMIT) log.lines.shift()
    }
    const results: PartResult[] = []
    const isCurrent = (): boolean => !run.stopped && this.running.get(project.path) === run

    const finish = (): void => {
      if (!isCurrent()) return
      this.running.delete(project.path)
      const failed = results.filter((r) => !r.ok && !r.startFailed)
      if (failed.length === 0 || !this.summarize) {
        this.notify(this.summary(project, kind, results))
        return
      }
      // The result is told even if a new run of the project starts while the AI answers.
      void this.summarize(failed.flatMap((r) => r.lines))
        .catch(() => null)
        .then((ai) => this.notify(this.summary(project, kind, results, ai)))
    }
    const next = (i: number): void => {
      if (!isCurrent()) return
      if (i >= targets.length) return finish()
      const t = targets[i]
      push(`> ${t.part.label}: ${t.cmd}`)
      const child = this.spawnFn(UTF8_CONSOLE + t.cmd, t.part.dir, TASK_ENV)
      if (child.pid === undefined) {
        results.push({ label: t.part.label, ok: false, failures: [], lines: [], startFailed: true })
        return next(i + 1)
      }
      run.current = child
      run.currentExited = false
      const lines: string[] = []
      child.onLine((raw) => {
        const line = raw.replace(ANSI, '')
        lines.push(line)
        push(line)
      })
      child.onExit((code) => {
        if (run.current === child) run.currentExited = true
        if (!isCurrent()) return // stopped or timed out: already told
        const r = kind === 'test' ? readTestResult(lines, code) : readBuildResult(lines, code)
        results.push({ ...r, label: t.part.label, lines })
        next(i + 1)
      })
    }

    this.schedule(() => {
      if (!isCurrent()) return // finished, stopped, or a later run
      run.stopped = true
      this.running.delete(project.path)
      const pid = run.current?.pid
      const kill = pid !== undefined ? killProcessTree(this.exec, pid) : Promise.resolve()
      const stoppedText = `${project.name} ${WORD[kind]}가 10분이 넘어서 멈췄어요`
      void kill.then(
        () => this.notify(held(stoppedText)),
        (e) => {
          console.error('[haru] failed to stop timed-out task:', e)
          this.notify(
            held(
              this.resume(project, run)
                ? `${project.name} ${WORD[kind]}가 10분이 넘었는데 멈추지 못했어요`
                : stoppedText
            )
          )
        }
      )
    }, TASK_TIMEOUT_MS)

    next(0)
    const labels = targets.map((t) => t.part.label).join(', ')
    return kind === 'test' ? `${labels} 테스트 돌리는 중이에요` : `${labels} 빌드하는 중이에요`
  }

  private summary(
    project: Project,
    kind: TaskKind,
    results: PartResult[],
    ai: string | null = null
  ): Presentation {
    const word = WORD[kind]
    const passWord = kind === 'test' ? '통과' : '성공'
    const count = (r: PartResult): string => (r.count !== undefined ? ` (${r.count}개)` : '')
    if (results.every((r) => r.ok)) {
      return held(results.map((r) => `${r.label} ${word} ${passWord}${count(r)}`).join(' · '))
    }
    const rows: CardRow[] = results.map((r) => ({
      label: r.label,
      value: r.startFailed
        ? '실행하지 못했어요'
        : r.ok
          ? `${passWord}${count(r)}`
          : r.failed !== undefined
            ? `실패 ${r.failed}개`
            : '실패'
    }))
    const failures = results.flatMap((r) => r.failures).slice(0, 10)
    return {
      kind: 'card',
      title: `${project.name} ${word} 실패`,
      rows: [
        ...(ai ? [{ label: 'AI', value: ai }] : []),
        ...rows,
        ...failures.map((value) => ({ label: '', value })),
        LOG_HINT
      ],
      holdMs: HOLD_MS
    }
  }
}
