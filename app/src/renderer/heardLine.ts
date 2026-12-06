import type { Heard } from '../main/voice/heard'

/** A sentence with no result after it (an ignored or slow command) goes this long after it came. */
const UNANSWERED_FINAL_MS = 8_000

export type HeardView = { text: string; mode: 'live' | 'final' }

/**
 * When the "heard" line shows what (pure, so it can be tested without a DOM).
 * Live text while recording → the final sentence → kept while that sentence's result is on
 * screen, gone with it. A sentence no result follows goes 8 seconds after it came.
 */
export class HeardLine {
  private line: HeardView | null = null
  /** The final sentence belongs to the result on screen: it goes when that closes. */
  private pinned = false
  /** When an unpinned final sentence came (for its 8-second expiry). */
  private finalAt: number | null = null
  /** Live text after a final sentence is a late piece of that recording until a result shows. */
  private acceptLive = true

  constructor(private readonly now: () => number) {}

  heard(h: Heard | null): void {
    if (h === null) {
      this.line = null
      this.pinned = false
      this.finalAt = null
      this.acceptLive = true
    } else if (!h.final) {
      if (!this.acceptLive) return
      this.line = { text: h.text, mode: 'live' }
      this.pinned = false
      this.finalAt = null
    } else {
      this.line = { text: h.text, mode: 'final' }
      this.pinned = false
      this.finalAt = this.now()
      this.acceptLive = false
    }
  }

  /** A bubble, card or log is shown. */
  presented(): void {
    if (this.line?.mode !== 'final' || this.pinned) return
    this.pinned = true
    this.finalAt = null
    this.acceptLive = true
  }

  /** The bubble, card or log on screen closed (also just before a new one replaces it). */
  closed(): void {
    this.acceptLive = true
    if (!this.pinned) return
    this.line = null
    this.pinned = false
  }

  view(): HeardView | null {
    if (this.finalAt !== null && this.now() - this.finalAt >= UNANSWERED_FINAL_MS) {
      this.line = null
      this.finalAt = null
    }
    return this.line
  }

  /** Milliseconds until the line may change by itself, or null if it will not. */
  nextCheckMs(): number | null {
    return this.finalAt === null ? null : Math.max(0, this.finalAt + UNANSWERED_FINAL_MS - this.now())
  }
}

/** One line: whitespace collapsed, and when longer than `max` the end is kept after "…". */
export function fitTail(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length <= max ? chars.join('') : '…' + chars.slice(chars.length - (max - 1)).join('')
}
