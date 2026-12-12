/**
 * Times one spoken command (stage 3.6 ①): from the end of speech (speechEnd, before Whisper) to
 * the transcript, to the first thing shown, and to the end of handling. Without a speechEnd (no
 * live text) the transcript is the start.
 */
export type SpeechTimes = { asrMs?: number; firstMs?: number; doneMs: number }

export class SpeechTimer {
  private endedAt: number | null = null
  private heardAt: number | null = null
  private reactedAt: number | null = null
  private start: number | null = null

  constructor(private readonly now: () => number = Date.now) {}

  /** When this speech started being timed (speechEnd or transcript), or null. */
  get startedAt(): number | null {
    return this.start
  }

  /** speechEnd came: speech is over, Whisper is reading it. Starts a new timing. */
  ended(): void {
    const t = this.now()
    this.endedAt = t
    this.start = t
    this.heardAt = null
    this.reactedAt = null
  }

  /** The transcript came (the start when there was no speechEnd). */
  heard(): void {
    const t = this.now()
    this.heardAt = t
    if (this.start === null) this.start = t
  }

  /** Something was shown; only the first one counts, and nothing before ended/heard. */
  reacted(): void {
    if (this.start === null || this.reactedAt !== null) return
    this.reactedAt = this.now()
  }

  /** The times of this speech (null when nothing was timed); clears them. */
  done(): SpeechTimes | null {
    if (this.start === null) return null
    const out: SpeechTimes = { doneMs: this.now() - this.start }
    if (this.endedAt !== null && this.heardAt !== null) out.asrMs = this.heardAt - this.endedAt
    if (this.reactedAt !== null) out.firstMs = this.reactedAt - this.start
    this.endedAt = this.heardAt = this.reactedAt = this.start = null
    return out
  }
}
