import { classifyEvent, type CalEvent } from './calendar'

export type ReminderKind = 'meetingSoon' | 'meetingNow' | 'deadlineEve' | 'deadlineDay'
export type Reminder = { key: string; kind: ReminderKind; event: CalEvent }

const MIN = 60_000
const HOUR = 60 * MIN
const SOON_MS = 10 * MIN
/** "지금 회의" still shows this long after the start (Haru may have been asleep). */
const NOW_GRACE_MS = 5 * MIN
const EVE_HOUR = 18
const MORNING_HOUR = 9
const DIGEST_HOUR = 6

const pad = (n: number): string => String(n).padStart(2, '0')
export const localDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const midnight = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const hhmm = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/**
 * The reminders whose window `now` is in and that were not shown yet. A window that passed
 * while the PC slept is skipped, never shown late.
 */
export function dueReminders(
  events: CalEvent[],
  now: Date,
  fired: Record<string, number>
): Reminder[] {
  const t = now.getTime()
  const out: Reminder[] = []
  const add = (event: CalEvent, kind: ReminderKind, from: number, to: number): void => {
    const key = `${event.id}|${kind}|${event.start.toISOString()}`
    if (t >= from && t < to && !(key in fired)) out.push({ key, kind, event })
  }
  for (const e of events) {
    const start = e.start.getTime()
    switch (classifyEvent(e)) {
      case 'meeting':
        add(e, 'meetingSoon', start - SOON_MS, start)
        add(e, 'meetingNow', start, start + NOW_GRACE_MS)
        break
      case 'deadline': {
        const day = midnight(e.start)
        const dayMs = day.getTime()
        add(e, 'deadlineEve', dayMs - (24 - EVE_HOUR) * HOUR, dayMs)
        const until = e.allDay ? addDays(day, 1).getTime() : start
        add(e, 'deadlineDay', dayMs + MORNING_HOUR * HOUR, until)
        break
      }
      case 'todo':
        break
    }
  }
  return out
}

/** Today's to-dos when the day's digest is due (from 06:00, once a day), else null. */
export function todoDigest(events: CalEvent[], now: Date, lastDate: string | null): CalEvent[] | null {
  if (now.getHours() < DIGEST_HOUR) return null
  const today = localDate(now)
  if (lastDate === today) return null
  return events.filter((e) => classifyEvent(e) === 'todo' && localDate(e.start) === today)
}

export function reminderText(r: Reminder): string {
  const e = r.event
  switch (r.kind) {
    case 'meetingSoon':
      return `10분 뒤 회의: ${e.title} (${hhmm(e.start)})`
    case 'meetingNow':
      return `지금 회의: ${e.title}`
    case 'deadlineEve':
      return `내일 마감: ${e.title}`
    case 'deadlineDay':
      return e.allDay ? `오늘 마감: ${e.title}` : `오늘 마감: ${e.title} (${hhmm(e.start)})`
  }
}

const LIST_MAX = 3
export function todoText(todos: CalEvent[]): string {
  const names = todos.slice(0, LIST_MAX).map((t) => t.title).join(', ')
  const more = todos.length > LIST_MAX ? ` 외 ${todos.length - LIST_MAX}개` : ''
  return `오늘 할 일: ${names}${more}`
}
