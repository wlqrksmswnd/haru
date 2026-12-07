import path from 'node:path'
import { pickId, type CardRow, type Presentation, type ToolOutcome } from '../commands/types'
import { CALENDAR_URL, classifyEvent, type CalEvent, type Calendar, type NewEvent } from './calendar'
import { matchEvents } from './eventEdit'
import { askOrRun } from '../safety/policy'
import type { Tasks } from './tasks'
import type { GoogleState } from './client'
import { PRIMARY_QUERY, type Gmail } from './gmail'
import { GMAIL_INBOX, type Notices } from './notices'

export const NOT_CONNECTED = "Google에 연결되지 않았어요. 트레이에서 'Google 연결'을 눌러 주세요"
export const EXPIRED = 'Google 연결이 끊겼어요. 트레이에서 다시 연결해 주세요'
const MAIL_LIST_MAX = 5

export type GoogleTools = {
  addEvent(e: NewEvent): Promise<ToolOutcome>
  showSchedule(day: 'today' | 'tomorrow'): Promise<ToolOutcome>
  showMail(): Promise<ToolOutcome>
  /** "치과 일정 4시로 옮겨줘": date YYYY-MM-DD and time HH:MM, either may be null (kept). */
  /** on: only events on that day ("YYYY-MM-DD"), when the user said one. */
  moveEvent(words: string[], date: string | null, time: string | null, shiftMinutes?: number, on?: string): Promise<ToolOutcome>
  deleteEvent(words: string[], on?: string): Promise<ToolOutcome>
  /** Google Tasks, when the permission was granted. */
  addTask(title: string): Promise<ToolOutcome>
  showTasks(): Promise<ToolOutcome>
  /** A `google:<n>` click; null when there is nothing to show (a link was opened). */
  action(n: number): Promise<ToolOutcome | null>
}

export type GoogleToolDeps = {
  state: () => GoogleState
  calendar: Calendar
  gmail: Gmail
  notices: Notices
  now: () => Date
  tz: string
  copy(text: string): void
  openUrl(url: string): void
  saveAttachments(msgId: string): Promise<{ saved: string[]; skipped: number }>
  /** Shows the file in Explorer (never opens it). */
  reveal(file: string): void
  /** An event was saved: read the calendar again. */
  afterInsert(): void
  /** Safe mode (config): moving and deleting ask first while it is on. */
  safeMode: () => boolean
  tasks: Tasks
  /** The Tasks permission was granted at sign-in. */
  tasksGranted: () => boolean
}

const say = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })
/** Events looked for when moving or deleting: from today, this many days. */
const EDIT_DAYS = 30
const EDIT_CHOICES_MAX = 5
export const NO_TASKS = "할 일 권한이 없어요. 트레이에서 Google을 다시 연결하고 '할 일' 항목도 체크해 주세요"
/** A 403: the permission was not granted (the connection itself is fine). */
const isForbidden = (e: unknown): boolean => e instanceof Error && e.message.includes('403')
const DAYS = '일월화수목금토'
const KIND_NAME = { meeting: '회의', deadline: '마감', todo: '할 일' } as const
const pad = (n: number): string => String(n).padStart(2, '0')

function dayOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const dayText = (d: Date): string => `${d.getMonth() + 1}월 ${d.getDate()}일`
/** 15:00 → "오후 3:00" */
function clock(h: number, m: number): string {
  const ampm = h < 12 ? '오전' : '오후'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${ampm} ${h12}:${pad(m)}`
}
/** 15:30 → "오후 3시 30분" */
function spokenClock(h: number, m: number): string {
  const ampm = h < 12 ? '오전' : '오후'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${ampm} ${h12}시${m ? ` ${m}분` : ''}`
}

/** "12/8(화) 15:00", or "12/9(수)" for an all-day event. */
function when(t: Date, allDay: boolean): string {
  const day = `${t.getMonth() + 1}/${t.getDate()}(${DAYS[t.getDay()]})`
  return allDay ? day : `${day} ${pad(t.getHours())}:${pad(t.getMinutes())}`
}

export function createGoogleTools(d: GoogleToolDeps): GoogleTools {
  /** The reason Google cannot be used now, or null when connected. */
  const blocked = (): ToolOutcome | null => {
    const s = d.state()
    if (s === 'connected') return null
    return say(s === 'expired' ? EXPIRED : NOT_CONNECTED)
  }
  /** The events matching the words within EDIT_DAYS, or what to say instead. */
  const findEvents = async (words: string[], on?: string): Promise<CalEvent[] | ToolOutcome> => {
    const no = blocked()
    if (no) return no
    const n = d.now()
    const from = new Date(n.getFullYear(), n.getMonth(), n.getDate())
    const to = new Date(n.getFullYear(), n.getMonth(), n.getDate() + EDIT_DAYS)
    let events: CalEvent[]
    try {
      events = matchEvents(await d.calendar.list(from, to), words)
    } catch {
      return say('일정을 읽지 못했어요')
    }
    if (on) {
      const day = dayOf(on).toDateString()
      events = events.filter((e) => e.start.toDateString() === day)
      if (events.length === 0) return say(`${when(dayOf(on), true)}에 '${words.join(' ')}' 일정이 없어요`)
    }
    if (events.length === 0) return say(`'${words.join(' ')}' 일정을 못 찾았어요(${EDIT_DAYS}일 안)`)
    return events
  }
  /** One event: its card; several: pick one first. */
  const pickThen = (
    events: CalEvent[],
    verb: string,
    one: (e: CalEvent) => Promise<ToolOutcome>
  ): Promise<ToolOutcome> => {
    if (events.length === 1) return one(events[0])
    const list = events.slice(0, EDIT_CHOICES_MAX)
    const runners = list.map((e) => () => one(e))
    return Promise.resolve({
      confirm: {
        prompt: {
          kind: 'card',
          title: `어느 일정을 ${verb}까요?`,
          rows: [
            ...list.map((e, i) => ({ label: `${i + 1}. ${e.title}`, value: when(e.start, e.allDay) })),
            { label: '', value: "'1번'처럼 말해도 돼요" }
          ],
          actions: [...list.map((_, i) => ({ id: pickId(i), label: `${i + 1}번` })), { id: 'no', label: '취소' }]
        },
        // "응" names no event (like the candidate card)
        run: async () => ({ kind: 'bubble', text: '몇 번인지 골라 주세요' }),
        choices: runners
      }
    })
  }
  const openButton = (label: string, url: string) => ({
    id: d.notices.add({ kind: 'open', url }),
    label
  })

  return {
    async addEvent(e) {
      const no = blocked()
      if (no) return no
      const day = dayOf(e.date)
      let timeText = '종일'
      let saved = `${dayText(day)} ${e.title}`
      if (e.time !== '') {
        const [h, m] = e.time.split(':').map(Number)
        const end = clock((h + 1) % 24, m)
        const start = clock(h, m)
        // "오후 3:00~4:00": the end repeats 오전/오후 only when it changes
        timeText = `${start}~${end.slice(0, 2) === start.slice(0, 2) ? end.slice(3) : end}`
        saved = `${dayText(day)} ${spokenClock(h, m)} ${e.title}`
      }
      const kind = classifyEvent({ title: e.title, allDay: e.time === '' })
      const prompt: Presentation = {
        kind: 'card',
        title: '일정을 저장할까요?',
        rows: [
          { label: '제목', value: e.title },
          { label: '날짜', value: `${dayText(day)} (${DAYS[day.getDay()]})` },
          { label: '시간', value: timeText },
          { label: '종류', value: KIND_NAME[kind] }
        ],
        actions: [
          { id: 'yes', label: '저장' },
          { id: 'no', label: '취소' }
        ]
      }
      const run = async (): Promise<ToolOutcome> => {
        try {
          await d.calendar.insert(e, d.tz)
        } catch (err) {
          console.error('[haru] calendar insert failed:', err instanceof Error ? err.message : err)
          return say('일정을 저장하지 못했어요')
        }
        d.afterInsert()
        return say(`저장했어요: ${saved}`)
      }
      return { confirm: { prompt, run } }
    },

    async showSchedule(day) {
      const no = blocked()
      if (no) return no
      const n = d.now()
      const add = day === 'today' ? 0 : 1
      const from = new Date(n.getFullYear(), n.getMonth(), n.getDate() + add)
      const to = new Date(n.getFullYear(), n.getMonth(), n.getDate() + add + 1)
      const name = day === 'today' ? '오늘' : '내일'
      let events
      try {
        events = await d.calendar.list(from, to)
      } catch {
        return say('일정을 읽지 못했어요')
      }
      if (events.length === 0) return say(`${name} 일정이 없어요`)
      const rows: CardRow[] = events.map((e) => ({
        label: e.allDay ? '종일' : `${pad(e.start.getHours())}:${pad(e.start.getMinutes())}`,
        value: e.title
      }))
      return {
        present: {
          kind: 'card',
          title: `${name} 일정`,
          rows,
          actions: [openButton('캘린더 열기', CALENDAR_URL)],
          dismiss: true
        }
      }
    },

    async showMail() {
      const no = blocked()
      if (no) return no
      let rows: CardRow[]
      try {
        const list = await d.gmail.listUnread(PRIMARY_QUERY, MAIL_LIST_MAX)
        const metas = await Promise.all(list.map((x) => d.gmail.meta(x.id)))
        rows = metas.map((m) => ({ label: '', value: `${m.fromName} — ${m.subject}` }))
      } catch {
        return say('메일을 읽지 못했어요')
      }
      if (rows.length === 0) return say('안 읽은 메일이 없어요')
      return {
        present: {
          kind: 'card',
          title: '안 읽은 메일',
          rows,
          actions: [openButton('Gmail 열기', GMAIL_INBOX)],
          dismiss: true
        }
      }
    },

    async moveEvent(words, date, time, shiftMinutes = 0, on) {
      const found = await findEvents(words, on)
      if (!Array.isArray(found)) return found
      return pickThen(found, '옮길', async (e) => {
        if (e.allDay && (time || shiftMinutes % 1440 !== 0)) return say('종일 일정은 날짜로만 옮길 수 있어요')
        const day = date ? dayOf(date) : e.start
        const [h, m] = time ? time.split(':').map(Number) : [e.start.getHours(), e.start.getMinutes()]
        const start = shiftMinutes
          ? e.allDay
            ? new Date(e.start.getFullYear(), e.start.getMonth(), e.start.getDate() + shiftMinutes / 1440)
            : new Date(e.start.getTime() + shiftMinutes * 60_000)
          : e.allDay
            ? new Date(day.getFullYear(), day.getMonth(), day.getDate())
            : new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m)
        const end = new Date(start.getTime() + (e.end.getTime() - e.start.getTime()))
        const prompt: Presentation = {
          kind: 'card',
          title: '일정을 옮길까요?',
          rows: [
            { label: '', value: `${e.title} · ${when(e.start, e.allDay)} → ${when(start, e.allDay)}` },
            ...(e.recurring ? [{ label: '', value: '반복 일정 중 이번 것만' }] : [])
          ],
          actions: [
            { id: 'yes', label: '옮기기' },
            { id: 'no', label: '취소' }
          ]
        }
        return askOrRun('fileChange', d.safeMode(), prompt, async () => {
          try {
            await d.calendar.move(e.id, start, end, e.allDay, d.tz)
          } catch (err) {
            console.error('[haru] calendar move failed:', err instanceof Error ? err.message : err)
            return say('일정을 옮기지 못했어요')
          }
          d.afterInsert()
          return say(`${e.title} 일정을 옮겼어요`)
        })
      })
    },

    async deleteEvent(words, on) {
      const found = await findEvents(words, on)
      if (!Array.isArray(found)) return found
      return pickThen(found, '지울', async (e) => {
        const prompt: Presentation = {
          kind: 'card',
          title: '일정을 지울까요?',
          rows: [
            { label: '', value: `${e.title} · ${when(e.start, e.allDay)}` },
            ...(e.recurring ? [{ label: '', value: '반복 일정 중 이번 것만' }] : [])
          ],
          actions: [
            { id: 'yes', label: '지우기' },
            { id: 'no', label: '취소' }
          ]
        }
        return askOrRun('delete', d.safeMode(), prompt, async () => {
          try {
            await d.calendar.remove(e.id)
          } catch (err) {
            console.error('[haru] calendar delete failed:', err instanceof Error ? err.message : err)
            return say('일정을 지우지 못했어요')
          }
          d.afterInsert()
          return say(`${e.title} 일정을 지웠어요`)
        })
      })
    },

    async addTask(title) {
      const no = blocked()
      if (no) return no
      if (!d.tasksGranted()) return say(NO_TASKS)
      const prompt: Presentation = {
        kind: 'card',
        title: '할 일에 넣을까요?',
        rows: [{ label: '', value: title }],
        actions: [
          { id: 'yes', label: '넣기' },
          { id: 'no', label: '취소' }
        ]
      }
      const run = async (): Promise<ToolOutcome> => {
        try {
          await d.tasks.add(title)
        } catch (err) {
          if (isForbidden(err)) return say(NO_TASKS)
          console.error('[haru] tasks add failed:', err instanceof Error ? err.message : err)
          return say('할 일에 넣지 못했어요')
        }
        return say('할 일에 넣었어요')
      }
      return { confirm: { prompt, run } }
    },

    async showTasks() {
      const no = blocked()
      if (no) return no
      if (!d.tasksGranted()) return say(NO_TASKS)
      let items
      try {
        items = await d.tasks.list()
      } catch (err) {
        if (isForbidden(err)) return say(NO_TASKS)
        return say('할 일을 읽지 못했어요')
      }
      if (items.length === 0) return say('남은 할 일이 없어요')
      return {
        present: {
          kind: 'card',
          title: `할 일 ${items.length}개`,
          rows: items.map((t) => {
            const [, m, day] = t.due ? t.due.split('-').map(Number) : []
            return { label: t.due ? `${m}/${day}` : '', value: t.title }
          }),
          dismiss: true
        }
      }
    },

    async action(n) {
      const a = d.notices.get(n)
      if (!a) return say('이미 지난 알림이에요')
      switch (a.kind) {
        case 'copy':
          d.copy(a.text)
          return say('복사했어요')
        case 'open':
          if (a.url.startsWith('https://')) d.openUrl(a.url)
          return null
        case 'save': {
          const no = blocked()
          if (no) return no
          let r: { saved: string[]; skipped: number }
          try {
            r = await d.saveAttachments(a.msgId)
          } catch (err) {
            console.error('[haru] saving attachments failed:', err instanceof Error ? err.message : err)
            return say('첨부를 저장하지 못했어요')
          }
          if (r.saved.length === 0) return say('저장할 첨부가 없어요')
          d.reveal(r.saved[0])
          const more = r.saved.length > 1 ? ` 외 ${r.saved.length - 1}개` : ''
          const skipped = r.skipped > 0 ? ` (25MB가 넘어 ${r.skipped}개는 건너뜀)` : ''
          return say(`다운로드 폴더에 저장했어요: ${path.basename(r.saved[0])}${more}${skipped}`)
        }
      }
    }
  }
}
