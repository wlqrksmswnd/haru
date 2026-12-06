import type { GoogleClient } from './client'

export type CalEvent = {
  id: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  /** The event page (https only) */
  link?: string
  /** The Meet link (https only) */
  meet?: string
  /** One of a repeating series (moving or deleting it changes only this one). */
  recurring?: true
}
export type EventKind = 'meeting' | 'deadline' | 'todo'
/** date: YYYY-MM-DD; time: HH:MM, or '' for an all-day event */
export type NewEvent = { title: string; date: string; time: string }
export type Calendar = {
  list(from: Date, to: Date): Promise<CalEvent[]>
  insert(e: NewEvent, tz: string): Promise<void>
  /** Moves one event (one of a series: only that one). */
  move(id: string, start: Date, end: Date, allDay: boolean, tz: string): Promise<void>
  remove(id: string): Promise<void>
}

const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
export const CALENDAR_URL = 'https://calendar.google.com/calendar/r'
const NO_TITLE = '(제목 없음)'

/** "마감" in the title is a deadline; otherwise timed = meeting, all-day = to-do. */
export function classifyEvent(e: { title: string; allDay: boolean }): EventKind {
  if (e.title.includes('마감')) return 'deadline'
  return e.allDay ? 'todo' : 'meeting'
}

type Time = { date?: string; dateTime?: string }
type Item = {
  id: string
  status?: string
  summary?: string
  start?: Time
  end?: Time
  htmlLink?: string
  hangoutLink?: string
  recurringEventId?: string
}

/** "2026-12-06" as local midnight. */
function localDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const https = (u?: string): string | undefined =>
  typeof u === 'string' && u.startsWith('https://') ? u : undefined
const pad = (n: number): string => String(n).padStart(2, '0')
const fmtDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function toEvent(i: Item): CalEvent | null {
  if (i.status === 'cancelled' || !i.start) return null
  const allDay = !i.start.dateTime
  const start = allDay ? localDay(i.start.date ?? '') : new Date(i.start.dateTime!)
  if (Number.isNaN(start.getTime())) return null
  const endRaw = i.end?.dateTime ?? i.end?.date
  let end = endRaw ? (allDay ? localDay(endRaw) : new Date(endRaw)) : start
  if (Number.isNaN(end.getTime())) end = start
  const link = https(i.htmlLink)
  const meet = https(i.hangoutLink)
  return {
    id: i.id,
    title: i.summary?.trim() || NO_TITLE,
    start,
    end,
    allDay,
    ...(link ? { link } : {}),
    ...(meet ? { meet } : {}),
    ...(i.recurringEventId ? { recurring: true as const } : {})
  }
}

const local = (d: Date): string => `${fmtDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`

export function createCalendar(c: Pick<GoogleClient, 'get' | 'post' | 'patch' | 'delete'>): Calendar {
  return {
    async list(from, to) {
      const q = new URLSearchParams({
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '50'
      })
      const r = await c.get<{ items?: Item[] }>(`${EVENTS}?${q}`)
      return (r.items ?? []).map(toEvent).filter((e): e is CalEvent => e !== null)
    },
    async insert(e, tz) {
      const day = localDay(e.date)
      if (e.time === '') {
        const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
        await c.post(EVENTS, { summary: e.title, start: { date: e.date }, end: { date: fmtDay(next) } })
        return
      }
      const [h, mi] = e.time.split(':').map(Number)
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi)
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), h + 1, mi)
      await c.post(EVENTS, {
        summary: e.title,
        start: { dateTime: local(start), timeZone: tz },
        end: { dateTime: local(end), timeZone: tz }
      })
    },
    async move(id, start, end, allDay, tz) {
      const body = allDay
        ? { start: { date: fmtDay(start) }, end: { date: fmtDay(end) } }
        : { start: { dateTime: local(start), timeZone: tz }, end: { dateTime: local(end), timeZone: tz } }
      await c.patch(`${EVENTS}/${encodeURIComponent(id)}`, body)
    },
    async remove(id) {
      await c.delete(`${EVENTS}/${encodeURIComponent(id)}`)
    }
  }
}
