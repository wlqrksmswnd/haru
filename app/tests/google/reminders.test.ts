import { describe, expect, it } from 'vitest'
import type { CalEvent } from '../../src/main/google/calendar'
import {
  dueReminders,
  localDate,
  reminderText,
  todoDigest,
  todoText
} from '../../src/main/google/reminders'

const at = (d: number, h: number, mi = 0): Date => new Date(2026, 11, d, h, mi)
const meeting: CalEvent = {
  id: 'm',
  title: '스탠드업',
  start: at(5, 15),
  end: at(5, 16),
  allDay: false
}
const deadlineAllDay: CalEvent = {
  id: 'd',
  title: '보고서 마감',
  start: new Date(2026, 11, 6),
  end: new Date(2026, 11, 7),
  allDay: true
}
const deadlineTimed: CalEvent = {
  id: 't',
  title: '신청 마감',
  start: at(6, 13),
  end: at(6, 14),
  allDay: false
}
const kinds = (events: CalEvent[], now: Date, fired: Record<string, number> = {}): string[] =>
  dueReminders(events, now, fired).map((r) => r.kind)

describe('dueReminders: meetings', () => {
  it.each([
    [at(5, 14, 49), []],
    [at(5, 14, 50), ['meetingSoon']],
    [at(5, 14, 59), ['meetingSoon']],
    [at(5, 15, 0), ['meetingNow']],
    [at(5, 15, 4), ['meetingNow']],
    [at(5, 15, 6), []],
    [at(5, 15, 20), []]
  ])('at %s', (now, expected) => {
    expect(kinds([meeting], now)).toEqual(expected)
  })
  it('a reminder already shown is not shown again', () => {
    const [r] = dueReminders([meeting], at(5, 14, 51), {})
    expect(r.key).toBe(`m|meetingSoon|${meeting.start.toISOString()}`)
    expect(kinds([meeting], at(5, 14, 55), { [r.key]: 1 })).toEqual([])
  })
  it('a moved meeting is told again', () => {
    const [r] = dueReminders([meeting], at(5, 14, 51), {})
    const moved = { ...meeting, start: at(5, 16), end: at(5, 17) }
    expect(kinds([moved], at(5, 15, 51), { [r.key]: 1 })).toEqual(['meetingSoon'])
  })
})

describe('dueReminders: deadlines', () => {
  it.each([
    [at(5, 17, 59), []],
    [at(5, 18, 0), ['deadlineEve']],
    [at(5, 23, 59), ['deadlineEve']],
    [at(6, 8, 59), []],
    [at(6, 9, 0), ['deadlineDay']],
    [at(6, 23, 0), ['deadlineDay']],
    [at(7, 9, 0), []]
  ])('all-day at %s', (now, expected) => {
    expect(kinds([deadlineAllDay], now)).toEqual(expected)
  })
  it('a timed deadline is told in the morning only until its time', () => {
    expect(kinds([deadlineTimed], at(6, 12, 0))).toEqual(['deadlineDay'])
    expect(kinds([deadlineTimed], at(6, 14, 0))).toEqual([])
  })
  it('all-day to-dos have no reminders', () => {
    expect(kinds([{ ...deadlineAllDay, title: '장보기' }], at(6, 10))).toEqual([])
  })
})

describe('todoDigest', () => {
  const todo: CalEvent = { ...deadlineAllDay, id: 'x', title: '장보기', start: new Date(2026, 11, 5) }
  it('after 6 o’clock, once a day', () => {
    expect(todoDigest([todo], at(5, 5, 59), null)).toBe(null)
    expect(todoDigest([todo], at(5, 6, 0), '2026-12-04')).toEqual([todo])
    expect(todoDigest([todo], at(5, 7, 0), '2026-12-05')).toBe(null)
  })
  it('only today’s to-dos', () => {
    expect(todoDigest([deadlineAllDay, meeting, { ...todo, start: at(6, 0) }], at(5, 7), null)).toEqual(
      []
    )
  })
  it('localDate', () => {
    expect(localDate(at(5, 23, 59))).toBe('2026-12-05')
  })
})

describe('texts', () => {
  const r = (kind: string, event: CalEvent) =>
    reminderText({ key: '', kind: kind as never, event })
  it('reminders', () => {
    expect(r('meetingSoon', meeting)).toBe('10분 뒤 회의: 스탠드업 (15:00)')
    expect(r('meetingNow', meeting)).toBe('지금 회의: 스탠드업')
    expect(r('deadlineEve', deadlineAllDay)).toBe('내일 마감: 보고서 마감')
    expect(r('deadlineDay', deadlineAllDay)).toBe('오늘 마감: 보고서 마감')
    expect(r('deadlineDay', deadlineTimed)).toBe('오늘 마감: 신청 마감 (13:00)')
  })
  it('to-dos', () => {
    const t = (title: string): CalEvent => ({ ...deadlineAllDay, title })
    expect(todoText([t('A'), t('B'), t('C')])).toBe('오늘 할 일: A, B, C')
    expect(todoText([t('A'), t('B'), t('C'), t('D')])).toBe('오늘 할 일: A, B, C 외 1개')
  })
})
