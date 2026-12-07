import { describe, expect, it, vi } from 'vitest'
import { classifyEvent, createCalendar } from '../../src/main/google/calendar'

describe('classifyEvent', () => {
  it.each([
    ['보고서 마감', true, 'deadline'],
    ['마감 회의', false, 'deadline'],
    ['스탠드업', false, 'meeting'],
    ['장보기', true, 'todo']
  ] as const)('%s (allDay %s) → %s', (title, allDay, kind) => {
    expect(classifyEvent({ title, allDay })).toBe(kind)
  })
})

describe('createCalendar', () => {
  it('lists events: timed, all-day, cancelled dropped, only https links', async () => {
    const get = vi.fn(async () => ({
      items: [
        {
          id: 'e1',
          summary: '스탠드업',
          start: { dateTime: '2026-12-05T15:00:00+09:00' },
          end: { dateTime: '2026-12-05T15:30:00+09:00' },
          htmlLink: 'https://calendar.google.com/e1',
          hangoutLink: 'https://meet.google.com/abc'
        },
        {
          id: 'e2',
          summary: '장보기',
          start: { date: '2026-12-06' },
          end: { date: '2026-12-07' },
          htmlLink: 'javascript:alert(1)'
        },
        { id: 'e3', status: 'cancelled', start: { date: '2026-12-06' } },
        { id: 'e4', start: { date: '2026-12-06' }, end: { date: '2026-12-07' } }
      ]
    }))
    const cal = createCalendar({ get, post: vi.fn() })
    const from = new Date(2026, 11, 5)
    const to = new Date(2026, 11, 7)
    const ev = await cal.list(from, to)
    const url = new URL(String((get.mock.calls[0] as unknown as [string])[0]))
    expect(url.pathname).toBe('/calendar/v3/calendars/primary/events')
    expect(url.searchParams.get('singleEvents')).toBe('true')
    expect(url.searchParams.get('orderBy')).toBe('startTime')
    expect(url.searchParams.get('timeMin')).toBe(from.toISOString())
    expect(url.searchParams.get('timeMax')).toBe(to.toISOString())
    expect(ev).toHaveLength(3)
    expect(ev[0]).toEqual({
      id: 'e1',
      title: '스탠드업',
      start: new Date('2026-12-05T15:00:00+09:00'),
      end: new Date('2026-12-05T15:30:00+09:00'),
      allDay: false,
      link: 'https://calendar.google.com/e1',
      meet: 'https://meet.google.com/abc'
    })
    expect(ev[1]).toEqual({
      id: 'e2',
      title: '장보기',
      start: new Date(2026, 11, 6),
      end: new Date(2026, 11, 7),
      allDay: true
    })
    expect(ev[2].title).toBe('(제목 없음)')
  })

  it('inserts a timed event of one hour', async () => {
    const post = vi.fn(async () => ({}))
    await createCalendar({ get: vi.fn(), post }).insert(
      { title: '치과', date: '2026-12-31', time: '23:30' },
      'Asia/Seoul'
    )
    const [url, body] = post.mock.calls[0] as unknown as [string, unknown]
    expect(url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events')
    expect(body).toEqual({
      summary: '치과',
      start: { dateTime: '2026-12-31T23:30:00', timeZone: 'Asia/Seoul' },
      end: { dateTime: '2027-01-01T00:30:00', timeZone: 'Asia/Seoul' }
    })
  })

  it('moves an event: timed with its zone, all-day by dates; removes by id (stage 3.5-4)', async () => {
    const patch = vi.fn(async () => ({}))
    const del = vi.fn(async () => ({}))
    const cal = createCalendar({ get: vi.fn(), post: vi.fn(), patch, delete: del })
    await cal.move('e/1', new Date(2026, 11, 8, 16, 0), new Date(2026, 11, 8, 17, 0), false, 'Asia/Seoul')
    expect(patch.mock.calls[0]).toEqual([
      'https://www.googleapis.com/calendar/v3/calendars/primary/events/e%2F1',
      {
        start: { dateTime: '2026-12-08T16:00:00', timeZone: 'Asia/Seoul' },
        end: { dateTime: '2026-12-08T17:00:00', timeZone: 'Asia/Seoul' }
      }
    ])
    await cal.move('e2', new Date(2026, 11, 9), new Date(2026, 11, 10), true, 'Asia/Seoul')
    expect(patch.mock.calls[1][1]).toEqual({ start: { date: '2026-12-09' }, end: { date: '2026-12-10' } })
    await cal.remove('e2')
    expect(del).toHaveBeenCalledWith('https://www.googleapis.com/calendar/v3/calendars/primary/events/e2')
  })

  it('marks one of a recurring series', async () => {
    const get = vi.fn(async () => ({
      items: [{ id: 'r_1', summary: '팀 미팅', recurringEventId: 'r', start: { dateTime: '2026-12-08T10:00:00+09:00' }, end: { dateTime: '2026-12-08T11:00:00+09:00' } }]
    }))
    const [e] = await createCalendar({ get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() }).list(new Date(), new Date())
    expect(e.recurring).toBe(true)
  })

  it('inserts an all-day event ending the next day', async () => {
    const post = vi.fn(async () => ({}))
    await createCalendar({ get: vi.fn(), post }).insert(
      { title: '보고서 마감', date: '2026-12-31', time: '' },
      'Asia/Seoul'
    )
    expect((post.mock.calls[0] as unknown as [string, unknown])[1]).toEqual({
      summary: '보고서 마감',
      start: { date: '2026-12-31' },
      end: { date: '2027-01-01' }
    })
  })
})
