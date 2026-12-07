import type { ExecIntent } from '../ai/types'

/** Routines in memory.json (`routines`): commands run on chosen days at a time (stage 3.5-4). */

export const ROUTINES_MAX = 20
/** Haru off or asleep at the time: started within this long after, it still runs. */
export const ROUTINE_GRACE_MS = 10 * 60_000

/**
 * days: 0 (Sunday) … 6. time: "HH:MM". lastRun: the day ("YYYY-MM-DD") it last ran or was
 * skipped, so it never runs twice a day. at: when it was made (a time already past that day is
 * not run).
 */
export type Routine = {
  days: number[]
  time: string
  steps: ExecIntent[]
  label: string
  lastRun: string | null
  at: number
}

const pad = (n: number): string => String(n).padStart(2, '0')
const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export class RoutineBook {
  constructor(
    private readonly store: { get(): Routine[]; set(r: Routine[]): void },
    private readonly now: () => number
  ) {}

  add(r: Pick<Routine, 'days' | 'time' | 'steps' | 'label'>): Routine | 'full' {
    const all = this.store.get()
    if (all.length >= ROUTINES_MAX) return 'full'
    const routine: Routine = { ...r, lastRun: null, at: this.now() }
    this.store.set([...all, routine])
    return routine
  }

  /** Oldest first (the numbers "N번 루틴" refers to). */
  list(): Routine[] {
    return [...this.store.get()]
  }

  remove(index: number): Routine | null {
    const all = this.store.get()
    const target = all[index - 1]
    if (!target) return null
    this.store.set(all.filter((_, i) => i !== index - 1))
    return target
  }

  /**
   * The routines to run now; each is marked as run today. One whose time passed more than
   * ROUTINE_GRACE_MS ago (Haru was off) is marked too, without running: skipped for the day.
   */
  due(now: Date): Routine[] {
    const today = dayOf(now)
    const out: Routine[] = []
    let changed = false
    const all = this.store.get().map((r) => {
      if (r.lastRun === today || !r.days.includes(now.getDay())) return r
      const [h, m] = r.time.split(':').map(Number)
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).getTime()
      if (now.getTime() < at) return r
      changed = true
      const next = { ...r, lastRun: today }
      if (at >= r.at && now.getTime() - at <= ROUTINE_GRACE_MS) out.push(next)
      return next
    })
    if (changed) this.store.set(all)
    return out
  }
}
