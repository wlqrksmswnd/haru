import fs from 'node:fs'
import path from 'node:path'
import type { HandledBy } from './history'
import type { EmptyReason, TranscriptSource } from '../voice/voiceClient'

/**
 * One line of voiceStats.jsonl (stage 3.6 ①): times, kinds and reasons only. **No sentence**:
 * not the transcript, not the live text, not the command's value.
 */
export type VoiceStat = {
  at: number
  source: TranscriptSource
  /** Who handled the sentence (from the history line written for it), when one was written. */
  by?: HandledBy
  /** speechEnd → transcript (Whisper's time). */
  asrMs?: number
  /** Start → the first thing shown. */
  firstMs?: number
  /** Start → handling finished. */
  doneMs?: number
  /** A command was run early on the live text: Whisper read the same / another / nothing. */
  early?: 'same' | 'diff' | 'ignored'
  empty?: EmptyReason
  /** A short card answer: taken from sherpa, or the two recognizers disagreed. */
  ear?: 'sherpa' | 'conflict'
  /**
   * A line of its own: this many utterances were passed over (said to nobody). It has no
   * recording, so it counts in none of the numbers but `ignored`, and it holds no text.
   */
  ignored?: number
}

type Medians = { firstMs: number | null; doneMs: number | null }
/** "얼마나 빨라?": the last `days` days. fast = rules and learned phrases, ai = AI and cards. */
export type VoiceSummary = {
  recordings: number
  fast: Medians
  ai: Medians
  /** Share of recordings with an empty transcript; null when there are none. */
  emptyRate: number | null
  hallucinations: number
  early: number
  earlySame: number
  /** Utterances passed over beside the user (the sum of the ignored lines). */
  ignored: number
}

export const MAX_VOICE_STATS = 2000
const TRIM_AT = Math.ceil(MAX_VOICE_STATS * 1.25)
const DAY_MS = 86_400_000

function median(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function isStat(v: unknown): v is VoiceStat {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.source === 'string'
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

function medians(rows: VoiceStat[]): Medians {
  return {
    firstMs: median(rows.map((r) => r.firstMs).filter(num)),
    doneMs: median(rows.map((r) => r.doneMs).filter(num))
  }
}

/** Speed and ear stats, kept on this PC only. Never throws: the stats are optional. */
export class VoiceStatsLog {
  private lines: number | null = null

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now
  ) {}

  record(e: Omit<VoiceStat, 'at'>): void {
    // only the known fields: nothing else (a sentence) can slip into the file
    const entry: VoiceStat = { at: this.now(), source: e.source }
    if (num(e.ignored) && e.ignored >= 1) {
      entry.ignored = Math.floor(e.ignored) // a line of its own: nothing else goes with it
    } else {
      if (e.by) entry.by = e.by
      if (num(e.asrMs)) entry.asrMs = e.asrMs
      if (num(e.firstMs)) entry.firstMs = e.firstMs
      if (num(e.doneMs)) entry.doneMs = e.doneMs
      if (e.early) entry.early = e.early
      if (e.empty) entry.empty = e.empty
      if (e.ear) entry.ear = e.ear
    }
    try {
      if (this.lines === null) this.lines = this.readLines().length
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8')
      this.lines += 1
      if (this.lines > TRIM_AT) this.trim()
    } catch (err) {
      this.lines = null
      console.error('[haru] could not write voice stats:', err)
    }
  }

  recent(): VoiceStat[] {
    const out: VoiceStat[] = []
    for (const line of this.readLines()) {
      try {
        const v: unknown = JSON.parse(line)
        if (isStat(v)) out.push(v)
      } catch {
        // a broken line (cut off by a crash) is skipped
      }
    }
    return out
  }

  summary(days = 7): VoiceSummary {
    const since = this.now() - days * DAY_MS
    const all = this.recent().filter((r) => r.at >= since)
    const rows = all.filter((r) => r.ignored === undefined)
    const empty = rows.filter((r) => r.empty !== undefined).length
    return {
      recordings: rows.length,
      fast: medians(rows.filter((r) => r.by === 'rule' || r.by === 'learned')),
      ai: medians(rows.filter((r) => r.by === 'ai' || r.by === 'card')),
      emptyRate: rows.length === 0 ? null : empty / rows.length,
      hallucinations: rows.filter((r) => r.empty === 'hallucination').length,
      early: rows.filter((r) => r.early !== undefined).length,
      earlySame: rows.filter((r) => r.early === 'same').length,
      ignored: all.reduce((n, r) => n + (num(r.ignored) ? r.ignored : 0), 0)
    }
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
    const keep = this.readLines().slice(-MAX_VOICE_STATS)
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, keep.join('\n') + '\n', 'utf8')
    fs.renameSync(tmp, this.file)
    this.lines = keep.length
  }
}
