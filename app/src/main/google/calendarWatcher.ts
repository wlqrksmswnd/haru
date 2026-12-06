import { HOLD_MS, type Presentation } from '../commands/types'
import { CALENDAR_URL, type CalEvent, type Calendar } from './calendar'
import type { Notices } from './notices'
import { dueReminders, localDate, reminderText, todoDigest, todoText } from './reminders'

export type CalState = { firedReminders: Record<string, number>; todoDigestDate: string | null }

const FIRED_KEEP_MS = 3 * 24 * 60 * 60_000

/**
 * Reads the calendar now and then (refresh) and checks often (tick) which reminders are due,
 * so a sleeping laptop never fires a pile of stale timers.
 */
export class CalendarWatcher {
  private list: CalEvent[] = []
  private loaded = false

  constructor(
    private readonly deps: {
      calendar: Calendar
      now: () => Date
      state: () => CalState
      save: (s: CalState) => void
      notices: Notices
      notify: (p: Presentation) => void
    }
  ) {}

  events(): CalEvent[] {
    return this.list
  }

  /** Today 00:00 to the day after tomorrow. False on failure (the last good list stays). */
  async refresh(): Promise<boolean> {
    const now = this.deps.now()
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2)
    try {
      this.list = await this.deps.calendar.list(from, to)
      this.loaded = true
      return true
    } catch (e) {
      console.error('[haru] calendar read failed:', e instanceof Error ? e.message : e)
      return false
    }
  }

  tick(): void {
    if (!this.loaded) return // an empty list before the first read would mark the day done
    const d = this.deps
    const now = d.now()
    const st = d.state()
    const fired: Record<string, number> = {}
    for (const [k, at] of Object.entries(st.firedReminders)) {
      if (now.getTime() - at < FIRED_KEEP_MS) fired[k] = at
    }
    let digestDate = st.todoDigestDate
    const due = dueReminders(this.list, now, fired)
    for (const r of due) fired[r.key] = now.getTime()
    const todos = todoDigest(this.list, now, digestDate)
    if (todos) digestDate = localDate(now)
    const pruned = Object.keys(fired).length !== Object.keys(st.firedReminders).length
    if (due.length > 0 || pruned || digestDate !== st.todoDigestDate) {
      d.save({ firedReminders: fired, todoDigestDate: digestDate }) // not every 30 seconds
    }

    for (const r of due) {
      const e = r.event
      const url = (r.kind.startsWith('meeting') ? e.meet : undefined) ?? e.link ?? CALENDAR_URL
      this.tell(reminderText(r), url)
    }
    if (todos && todos.length > 0) this.tell(todoText(todos), CALENDAR_URL)
  }

  private tell(text: string, url: string): void {
    const onClick = this.deps.notices.add({ kind: 'open', url })
    this.deps.notify({ kind: 'bubble', text, holdMs: HOLD_MS, onClick })
  }
}
