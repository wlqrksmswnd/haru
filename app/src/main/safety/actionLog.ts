import fs from 'node:fs'
import path from 'node:path'
import type { CommandClass } from './policy'

/**
 * actions.jsonl: the exact commands Haru (and later its agent) ran that change something, and
 * the ones it refused. Kept on this PC only; the tray opens it. Reads are not logged.
 */
export type ActionEntry = {
  at: number
  by: 'haru' | 'agent'
  command: string
  cwd?: string
  class: CommandClass
  result: 'ok' | 'fail' | 'blocked'
  code?: number
  /** Typing (stage 3.5-7): the kind, the program and the length only, never the text. */
  op?: string
  exe?: string
  chars?: number
  /** Pressing a button (stage 3.5-7): the name of the control. */
  control?: string
  /** An integration call (stage 3.5-8): which one and the argument names, never their values. */
  integration?: string
  tool?: string
  keys?: string[]
}

export const ACTION_LOG_MAX = 2000

function isEntry(v: unknown): v is ActionEntry {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.command === 'string' && typeof e.result === 'string'
}

export class ActionLog {
  private lines: number | null = null

  constructor(
    readonly file: string,
    private readonly now: () => number = Date.now
  ) {}

  /** Throws when the file cannot be written; the guards catch it (a log must not stop a command). */
  record(e: Omit<ActionEntry, 'at'>): void {
    const entry: ActionEntry = { at: this.now(), ...e }
    try {
      if (this.lines === null) this.lines = this.readLines().length
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8')
      this.lines += 1
      // Changing commands are rare, so a full file is simply rewritten each time
      if (this.lines > ACTION_LOG_MAX) this.trim()
    } catch (err) {
      this.lines = null
      throw err
    }
  }

  /** Newest first. */
  recent(n = ACTION_LOG_MAX): ActionEntry[] {
    const out: ActionEntry[] = []
    for (const line of this.readLines()) {
      try {
        const v: unknown = JSON.parse(line)
        if (isEntry(v)) out.push(v)
      } catch {
        // a line cut off by a crash
      }
    }
    return out.reverse().slice(0, n)
  }

  private readLines(): string[] {
    try {
      return fs
        .readFileSync(this.file, 'utf8')
        .split('\n')
        .filter((l) => l.trim() !== '')
    } catch {
      return []
    }
  }

  private trim(): void {
    const keep = this.readLines().slice(-ACTION_LOG_MAX)
    fs.writeFileSync(this.file, keep.join('\n') + '\n', 'utf8')
    this.lines = keep.length
  }
}
