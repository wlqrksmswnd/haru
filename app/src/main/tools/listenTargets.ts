import type { ListenTarget } from './uiTypes'

/**
 * The window in front when listening started (stage 3.5-7): where "답장 …" is typed and where a
 * button is pressed when no app is named. A target counts only for the listen it was captured
 * for (final review): a failed capture leaves none, and an hour-old one is never used. When
 * Haru itself is in front (a card was clicked), the previous target is carried over, but only if
 * it was first captured within CARRY_OVER_MS. A dictation recording starts no new listen, so
 * its words go to the target of the "받아써줘" listen however long it ran.
 */
export const CARRY_OVER_MS = 120_000

type Kept = { target: ListenTarget; listen: number; at: number }

export class ListenTargets {
  private listen = 0
  private kept: Kept | null = null

  constructor(private readonly now: () => number = Date.now) {}

  /** F8 or the wake word: a new listen. Its id goes with the front window's answer. */
  begin(): number {
    this.listen += 1
    return this.listen
  }

  /** The helper's front window for listen `id`; null when the helper could not say. */
  captured(id: number, front: ListenTarget | null, isHaru: (t: ListenTarget) => boolean): void {
    if (id !== this.listen) return // a late answer for an earlier listen
    if (front && !isHaru(front)) {
      this.kept = { target: front, listen: id, at: this.now() }
    } else if (front && this.kept && this.now() - this.kept.at <= CARRY_OVER_MS) {
      // Haru in front: the previous target, keeping its first capture time
      this.kept = { ...this.kept, listen: id }
    } else {
      this.kept = null
    }
  }

  /** The target of the current listen, or null. */
  current(): ListenTarget | null {
    return this.kept && this.kept.listen === this.listen ? this.kept.target : null
  }
}
