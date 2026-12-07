import type { Presentation, ToolOutcome } from '../commands/types'

/**
 * One app-control flow at a time (stage 3.5-7, final review): typing, a chat room, a button
 * press, a dictation's words. Two flows that overlap could put one's keys between the other's
 * checks and its Enter (a Discord room is the main window, so the helper cannot tell). A second
 * request while one runs is not queued: it is answered at once with BUSY_TEXT.
 */
export const BUSY_TEXT = '하던 일을 끝내는 중이에요'

type Step = () => Promise<Presentation | ToolOutcome>

export class OneAtATime {
  private running = false

  get busy(): boolean {
    return this.running
  }

  /** Runs `fn`, or returns `busy()` without calling `fn` when another flow is running. */
  async tryRun<T>(fn: () => Promise<T>, busy: () => T): Promise<T> {
    if (this.running) return busy()
    this.running = true
    try {
      return await fn()
    } finally {
      this.running = false
    }
  }

  /**
   * A confirm card's yes and choices press later, after the flow that made the card ended:
   * they take the lock then (a card that leads to another card is wrapped again).
   */
  guardOutcome(o: ToolOutcome, busy: () => ToolOutcome): ToolOutcome {
    if (!('confirm' in o)) return o
    const wrap =
      (f: Step): Step =>
      () =>
        this.tryRun<Presentation | ToolOutcome>(async () => {
          const r = await f()
          return 'kind' in r ? r : this.guardOutcome(r, busy)
        }, busy)
    const c = o.confirm
    return {
      confirm: { ...c, run: wrap(c.run), ...(c.choices ? { choices: c.choices.map(wrap) } : {}) }
    }
  }
}
