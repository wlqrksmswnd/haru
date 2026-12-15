import type { Heard } from '../main/voice/heard'

/** A sentence with no result after it (an ignored or slow command) goes this long after it came. */
const UNANSWERED_FINAL_MS = 8_000
/** A note from Haru (listening notices) goes this long after it came. */
const NOTE_MS = 4_000
/** Live text that never ended (the voice paused for a game, or hung) goes this long after it last changed. */
const STALE_LIVE_MS = 20_000

export type HeardView = { text: string; mode: 'live' | 'final' }

/**
 * When the "heard" line shows what (pure, so it can be tested without a DOM).
 * Live text while recording → the final sentence → kept while that sentence's result is on
 * screen, gone with it. A sentence no result follows goes 8 seconds after it came (or after Haru
 * stopped working on it). Live text that never ends goes 20 seconds after it last changed.
 * A note (Haru's own short notice) is separate: noteView() gives it, shown as its own row beside
 * the sentence for 4 seconds. A newer note replaces an older one; it never pins, clears or extends
 * the sentence.
 */
export class HeardLine {
  private line: HeardView | null = null
  /** The final sentence belongs to the result on screen: it goes when that closes. */
  private pinned = false
  /** Since when the line may expire (an unpinned final sentence, or live text), and after how long. */
  private since: number | null = null
  private limit = UNANSWERED_FINAL_MS
  /** Haru is working (AI, a slow tool): an unpinned sentence waits for the result. */
  private busy = false
  /** Live text after a final sentence is a late piece of that recording until a result shows. */
  private acceptLive = true
  private note: { text: string; since: number } | null = null

  constructor(private readonly now: () => number) {}

  heard(h: Heard | null): void {
    if (h?.note) {
      this.note = { text: h.text, since: this.now() }
      return
    }
    if (h === null) {
      this.line = null
      this.pinned = false
      this.since = null
      this.acceptLive = true
    } else if (!h.final) {
      if (!this.acceptLive) return
      this.line = { text: h.text, mode: 'live' }
      this.pinned = false
      this.expireFrom(STALE_LIVE_MS)
    } else {
      this.line = { text: h.text, mode: 'final' }
      this.pinned = false
      this.expireFrom(UNANSWERED_FINAL_MS)
      this.acceptLive = false
    }
  }

  /** The character's working state (haru:state). The 8 seconds of an unpinned sentence start when it ends. */
  working(on: boolean): void {
    this.busy = on
    if (!on && this.line?.mode === 'final' && !this.pinned) this.expireFrom(UNANSWERED_FINAL_MS)
  }

  private expireFrom(limit: number): void {
    this.since = this.now()
    this.limit = limit
  }

  /** A bubble, card or log is shown. */
  presented(): void {
    if (this.line?.mode !== 'final' || this.pinned) return
    this.pinned = true
    this.since = null
    this.acceptLive = true
  }

  /** The bubble, card or log on screen closed (also just before a new one replaces it). */
  closed(): void {
    this.acceptLive = true
    if (!this.pinned) return
    this.line = null
    this.pinned = false
    this.since = null
  }

  view(): HeardView | null {
    if (this.since !== null && !this.waiting() && this.now() - this.since >= this.limit) {
      this.line = null
      this.since = null
    }
    return this.line
  }

  /** The note still on screen, if any. */
  noteView(): { text: string } | null {
    if (this.note && this.now() - this.note.since >= NOTE_MS) this.note = null
    return this.note ? { text: this.note.text } : null
  }

  /** Milliseconds until the line may change by itself, or null if it will not. */
  nextCheckMs(): number | null {
    const own = this.since === null || this.waiting() ? null : Math.max(0, this.since + this.limit - this.now())
    const note = this.note ? Math.max(0, this.note.since + NOTE_MS - this.now()) : null
    return own === null ? note : note === null ? own : Math.min(own, note)
  }

  /** An unpinned sentence while Haru works on it does not expire. */
  private waiting(): boolean {
    return this.busy && this.line?.mode === 'final'
  }
}

/** One line: whitespace collapsed, and when longer than `max` the end is kept after "…". */
export function fitTail(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length <= max ? chars.join('') : '…' + chars.slice(chars.length - (max - 1)).join('')
}
