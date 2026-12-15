import type { ListenTarget } from './uiTypes'

/**
 * The window in front when listening started (stage 3.5-7): where "답장 …" is typed and where a
 * button is pressed when no app is named. A target counts only for the listen it was captured
 * for (final review): a failed capture leaves none, and an hour-old one is never used. When
 * Haru itself is in front (a card was clicked), the previous target is carried over, but only if
 * it was first captured within CARRY_OVER_MS. A dictation recording starts no new listen, so
 * its words go to the target of the "받아써줘" listen however long it ran.
 *
 * While Haru stays beside the user (stage 3.6 ①-2) each utterance has its own id: begin(false)
 * only remembers the window for it, and use(id) makes it the one commands act on, so a command
 * queued behind another keeps its own window. The last KEEP ids are remembered.
 */
export const CARRY_OVER_MS = 120_000
const KEEP = 8

/** target null: the capture failed, or has not answered yet (`answered`). `at`: first capture time. */
type Kept = { target: ListenTarget | null; at: number; answered: boolean }

export class ListenTargets {
  private last = 0
  private currentId = 0
  private readonly kept = new Map<number, Kept>()

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * F8 or the wake word: a new listen. Its id goes with the front window's answer. With
   * `activate` false the id is only allocated; use(id) makes it current later.
   */
  begin(activate = true): number {
    this.last += 1
    this.kept.set(this.last, { target: null, at: 0, answered: false })
    // forget the oldest ids, answered or not: a capture that never answers must not pile up
    for (const id of this.kept.keys()) {
      if (id > this.last - KEEP) break
      if (id !== this.currentId) this.kept.delete(id) // the command under way keeps its window
    }
    if (activate) this.currentId = this.last
    return this.last
  }

  /** The command of utterance `id` is about to run: its window is the target from now on. */
  use(id: number): void {
    this.currentId = id
  }

  /** The helper's front window for listen `id`; null when the helper could not say. */
  captured(id: number, front: ListenTarget | null, isHaru: (t: ListenTarget) => boolean): void {
    const entry = this.kept.get(id)
    if (!entry || entry.answered) return // forgotten, or answered already
    entry.answered = true
    if (front && !isHaru(front)) {
      entry.target = front
      entry.at = this.now()
    } else if (front) {
      // Haru in front: the target of the most recent earlier id that has one (by id, not by
      // arrival order, so a later id that answered first is never taken), keeping its first
      // capture time
      for (let prev = id - 1; prev > this.last - KEEP && prev > 0; prev--) {
        const p = this.kept.get(prev)
        if (!p?.target) continue
        if (this.now() - p.at <= CARRY_OVER_MS) {
          entry.target = p.target
          entry.at = p.at
        }
        break
      }
    }
  }

  /** The target of the current listen, or null. */
  current(): ListenTarget | null {
    return this.kept.get(this.currentId)?.target ?? null
  }
}
