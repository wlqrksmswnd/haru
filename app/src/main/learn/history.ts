import fs from 'node:fs'
import path from 'node:path'

/** Who understood the sentence: rules, a learned phrase, the AI, a candidate card, or nobody. */
export type HandledBy = 'rule' | 'learned' | 'ai' | 'card' | 'none'
export type HistoryResult =
  | 'ok'
  | 'miss'
  | 'asked'
  | 'cancel'
  | 'corrected'
  | 'forgot'
  | 'error'
  | 'unknown'
  | 'question'
/**
 * One line of history.jsonl. Names only (command kind, port, app or project name): never
 * paths, mail or file contents. Questions keep no sentence (`text: null`).
 */
export type HistoryEntry = {
  at: number
  text: string | null
  source: 'hotkey' | 'wake' | 'followup' | 'session'
  by: HandledBy
  kind?: string
  value?: string | number
  project?: string
  /** An integration call (stage 3.5-8): the integration's name only, never the tool's values. */
  integration?: string
  result: HistoryResult
  /** The AI calls this sentence took (two when escalated to a bigger model). */
  ai?: AiSpend[]
}
/** One AI call in the history: which model, how long, what it cost (list price). */
export type AiSpend = { model: string; ms: number; usd: number }
/** "AI 얼마나 썼어?": medians over the latest calls, and sums for today and this month. */
export type AiBudget = {
  calls: number
  medianUsd: number | null
  medianMs: number | null
  todayUsd: number
  monthUsd: number
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export const MAX_HISTORY = 2000
/** The file is cut back to MAX_HISTORY lines only once it grows past this. */
const TRIM_AT = Math.ceil(MAX_HISTORY * 1.25)
const DAY_MS = 86_400_000
/** Results that mean the command was really used (for ordering by frequency). */
const USED: ReadonlySet<HistoryResult> = new Set(['ok', 'asked', 'corrected'])

function isEntry(v: unknown): v is HistoryEntry {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.by === 'string' && typeof e.result === 'string'
}

/** What Haru heard and did, kept on this PC only. Never throws: history is optional. */
export class HistoryLog {
  private lines: number | null = null

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now
  ) {}

  record(e: Omit<HistoryEntry, 'at'>): void {
    const entry: HistoryEntry = {
      at: this.now(),
      ...e,
      text: e.result === 'question' ? null : e.text
    }
    try {
      if (this.lines === null) this.lines = this.readLines().length
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8')
      this.lines += 1
      if (this.lines > TRIM_AT) this.trim()
    } catch (err) {
      this.lines = null
      console.error('[haru] could not write history:', err)
    }
  }

  recent(): HistoryEntry[] {
    const out: HistoryEntry[] = []
    for (const line of this.readLines()) {
      try {
        const v: unknown = JSON.parse(line)
        if (isEntry(v)) out.push(v)
      } catch {
        // a broken line (cut off by a crash) is skipped
      }
    }
    return out
  }

  /** Share of understood commands in the last `days` days that needed no AI; null if none. */
  noAiRate(days: number): number | null {
    const { local, all } = this.noAiCounts(days)
    return all === 0 ? null : local / all
  }

  /** How many understood commands in the last `days` days needed no AI (noAiRate's numerator). */
  noAiCount(days: number): number {
    return this.noAiCounts(days).local
  }

  private noAiCounts(days: number): { local: number; all: number } {
    const since = this.now() - days * DAY_MS
    let local = 0
    let all = 0
    for (const e of this.recent()) {
      // Only commands count: questions and speech nobody understood can never be learned.
      if (e.at < since || e.result === 'question' || e.result === 'unknown') continue
      if (e.by === 'rule' || e.by === 'learned') local++
      else if (e.by !== 'ai' && e.by !== 'card') continue
      all++
    }
    return { local, all }
  }

  /** Medians over the latest `n` AI calls; sums of today's and this month's (local time). */
  aiBudget(n = 50): AiBudget {
    const now = new Date(this.now())
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const calls: (AiSpend & { at: number })[] = []
    for (const e of this.recent()) {
      for (const c of Array.isArray(e.ai) ? e.ai : []) {
        if (typeof c?.usd === 'number' && typeof c.ms === 'number') calls.push({ ...c, at: e.at })
      }
    }
    const latest = calls.slice(-n)
    const sum = (since: number): number =>
      calls.filter((c) => c.at >= since).reduce((s, c) => s + c.usd, 0)
    return {
      calls: latest.length,
      medianUsd: median(latest.map((c) => c.usd)),
      medianMs: median(latest.map((c) => c.ms)),
      todayUsd: sum(day),
      monthUsd: sum(month)
    }
  }

  /** How often each command kind, project and app was used (misses and errors not counted). */
  frequency(): {
    kinds: Map<string, number>
    projects: Map<string, number>
    apps: Map<string, number>
  } {
    const kinds = new Map<string, number>()
    const projects = new Map<string, number>()
    const apps = new Map<string, number>()
    const add = (m: Map<string, number>, k: string): void => {
      m.set(k, (m.get(k) ?? 0) + 1)
    }
    for (const e of this.recent()) {
      if (!USED.has(e.result)) continue
      if (e.kind) add(kinds, e.kind)
      if (e.project) add(projects, e.project)
      if (e.kind === 'launchApp' && typeof e.value === 'string') add(apps, e.value)
    }
    return { kinds, projects, apps }
  }

  private readLines(): string[] {
    let text: string
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch {
      return []
    }
    return text.split('\n').filter((l) => l.trim() !== '')
  }

  private trim(): void {
    const keep = this.readLines().slice(-MAX_HISTORY)
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, keep.join('\n') + '\n', 'utf8')
    fs.renameSync(tmp, this.file)
    this.lines = keep.length
  }
}
