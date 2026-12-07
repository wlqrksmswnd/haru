/** Reminders and timers, kept in memory.json (`timers`) so they survive a restart. */

export const TIMERS_MAX = 20

export type TimerEntry = { id: string; at: number; label: string; createdAt: number }

export class TimerBook {
  private seq = 0

  constructor(
    private readonly store: { get(): TimerEntry[]; set(t: TimerEntry[]): void },
    private readonly now: () => number
  ) {}

  add(at: number, label: string): TimerEntry | 'full' {
    const all = this.store.get()
    if (all.length >= TIMERS_MAX) return 'full'
    const createdAt = this.now()
    const entry = { id: `${createdAt}-${this.seq++}`, at, label, createdAt }
    this.store.set([...all, entry])
    return entry
  }

  /** By time, soonest first (the numbers "N번" refers to). */
  list(): TimerEntry[] {
    return [...this.store.get()].sort((a, b) => a.at - b.at)
  }

  /** null: the newest one made. A number: the Nth by time (1-based). */
  cancel(index: number | null): TimerEntry | null {
    const all = this.store.get()
    const target =
      index === null
        ? all.reduce<TimerEntry | null>((n, t) => (n === null || t.createdAt >= n.createdAt ? t : n), null)
        : (this.list()[index - 1] ?? null)
    if (!target) return null
    this.store.set(all.filter((t) => t.id !== target.id))
    return target
  }

  /** Takes the ones whose time has come out of the store, soonest first. */
  due(): TimerEntry[] {
    const now = this.now()
    const all = this.store.get()
    const due = all.filter((t) => t.at <= now)
    if (due.length) this.store.set(all.filter((t) => t.at > now))
    return due.sort((a, b) => a.at - b.at)
  }
}
