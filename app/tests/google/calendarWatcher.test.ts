import { describe, expect, it, vi } from 'vitest'
import { HOLD_MS, type Presentation } from '../../src/main/commands/types'
import { CALENDAR_URL, type CalEvent, type Calendar } from '../../src/main/google/calendar'
import { CalendarWatcher, type CalState } from '../../src/main/google/calendarWatcher'
import { Notices } from '../../src/main/google/notices'

const at = (d: number, h: number, mi = 0): Date => new Date(2026, 11, d, h, mi)
const meeting: CalEvent = {
  id: 'm',
  title: '스탠드업',
  start: at(5, 15),
  end: at(5, 16),
  allDay: false,
  link: 'https://calendar.google.com/m',
  meet: 'https://meet.google.com/x'
}
const todo: CalEvent = {
  id: 't',
  title: '장보기',
  start: new Date(2026, 11, 5),
  end: new Date(2026, 11, 6),
  allDay: true
}

function setup(events: CalEvent[], state: CalState = { firedReminders: {}, todoDigestDate: null }) {
  let now = at(5, 7)
  let st = state
  const shown: Presentation[] = []
  const calendar: Calendar = { list: vi.fn(async () => events), insert: vi.fn() }
  const notices = new Notices()
  const w = new CalendarWatcher({
    calendar,
    now: () => now,
    state: () => st,
    save: (s) => (st = s),
    notices,
    notify: (p) => shown.push(p)
  })
  return {
    w,
    shown,
    calendar,
    notices,
    state: () => st,
    setNow: (d: Date) => (now = d)
  }
}
const clickOf = (s: { notices: Notices }, p: Presentation) =>
  p.kind === 'bubble' && p.onClick ? s.notices.get(Number(p.onClick.slice(7))) : undefined

describe('CalendarWatcher', () => {
  it('reads today to the day after tomorrow', async () => {
    const s = setup([])
    await s.w.refresh()
    expect(s.calendar.list).toHaveBeenCalledWith(at(5, 0), at(7, 0))
  })

  it('nothing is told before the first read', () => {
    const s = setup([todo])
    s.w.tick()
    expect(s.shown).toEqual([])
    expect(s.state().todoDigestDate).toBe(null)
  })

  it('the to-do digest once a day, opening the calendar', async () => {
    const s = setup([todo])
    await s.w.refresh()
    s.w.tick()
    s.w.tick()
    expect(s.shown).toHaveLength(1)
    expect(s.shown[0]).toMatchObject({ kind: 'bubble', text: '오늘 할 일: 장보기', holdMs: HOLD_MS })
    expect(clickOf(s, s.shown[0])).toEqual({ kind: 'open', url: CALENDAR_URL })
    expect(s.state().todoDigestDate).toBe('2026-12-05')
  })

  it('no to-dos: the day is marked but nothing shown', async () => {
    const s = setup([])
    await s.w.refresh()
    s.w.tick()
    expect(s.shown).toEqual([])
    expect(s.state().todoDigestDate).toBe('2026-12-05')
  })

  it('a meeting reminder opens Meet, once', async () => {
    const s = setup([meeting], { firedReminders: {}, todoDigestDate: '2026-12-05' })
    await s.w.refresh()
    s.setNow(at(5, 14, 52))
    s.w.tick()
    s.w.tick()
    expect(s.shown).toHaveLength(1)
    expect(s.shown[0]).toMatchObject({ text: '10분 뒤 회의: 스탠드업 (15:00)' })
    expect(clickOf(s, s.shown[0])).toEqual({ kind: 'open', url: 'https://meet.google.com/x' })
  })

  it('without Meet the event link, without either the calendar', async () => {
    const s = setup([{ ...meeting, meet: undefined }, { ...meeting, id: 'n', start: at(5, 15, 1), meet: undefined, link: undefined }], {
      firedReminders: {},
      todoDigestDate: '2026-12-05'
    })
    await s.w.refresh()
    s.setNow(at(5, 14, 55))
    s.w.tick()
    expect(s.shown.map((p) => clickOf(s, p))).toEqual([
      { kind: 'open', url: 'https://calendar.google.com/m' },
      { kind: 'open', url: CALENDAR_URL }
    ])
  })

  it('forgets fired keys after 3 days', async () => {
    const old = at(1, 0).getTime()
    const s = setup([], { firedReminders: { old: old, fresh: at(4, 0).getTime() }, todoDigestDate: '2026-12-05' })
    await s.w.refresh()
    s.w.tick()
    expect(Object.keys(s.state().firedReminders)).toEqual(['fresh'])
  })

  it('a failed read keeps the last good list', async () => {
    const s = setup([meeting], { firedReminders: {}, todoDigestDate: '2026-12-05' })
    await s.w.refresh()
    vi.mocked(s.calendar.list).mockRejectedValueOnce(new Error('offline'))
    expect(await s.w.refresh()).toBe(false)
    expect(s.w.events()).toEqual([meeting])
  })
})

describe('CalendarWatcher writes', () => {
  it('memory is written only when something changed', async () => {
    const s = setup([], { firedReminders: {}, todoDigestDate: '2026-12-05' })
    await s.w.refresh()
    const before = s.state()
    s.w.tick()
    expect(s.state()).toBe(before)
  })
})
