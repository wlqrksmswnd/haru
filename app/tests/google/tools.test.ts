import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import { CALENDAR_URL, type CalEvent, type Calendar } from '../../src/main/google/calendar'
import type { GoogleState } from '../../src/main/google/client'
import type { Gmail } from '../../src/main/google/gmail'
import { GMAIL_INBOX, Notices } from '../../src/main/google/notices'
import { createGoogleTools, NOT_CONNECTED } from '../../src/main/google/tools'
import type { TaskItem } from '../../src/main/google/tasks'

const now = new Date(2026, 11, 5, 10, 0)
function setup(state: GoogleState = 'connected', events: CalEvent[] = [], safeMode = true, tasksGranted = true) {
  const tasks = { list: vi.fn(async () => [] as TaskItem[]), add: vi.fn(async () => {}) }
  const calendar: Calendar = {
    list: vi.fn(async () => events),
    insert: vi.fn(async () => {}),
    move: vi.fn(async () => {}),
    remove: vi.fn(async () => {})
  }
  const gmail = {
    profile: vi.fn(),
    listUnread: vi.fn(async () => [] as { id: string; threadId: string }[]),
    meta: vi.fn(),
    full: vi.fn(),
    attachment: vi.fn()
  } as unknown as Gmail
  const notices = new Notices()
  const deps = {
    state: () => state,
    calendar,
    gmail,
    notices,
    now: () => now,
    tz: 'Asia/Seoul',
    copy: vi.fn(),
    openUrl: vi.fn(),
    saveAttachments: vi.fn(async () => ({ saved: [] as string[], skipped: 0 })),
    reveal: vi.fn(),
    afterInsert: vi.fn(),
    safeMode: () => safeMode,
    tasks,
    tasksGranted: () => tasksGranted
  }
  return { tools: createGoogleTools(deps), deps, calendar, gmail, notices, tasks }
}
const present = (o: ToolOutcome | null): Presentation => {
  if (!o || !('present' in o)) throw new Error('not a presentation')
  return o.present
}

describe('google tools', () => {
  it('not connected', async () => {
    const s = setup('disconnected')
    expect(present(await s.tools.showMail())).toEqual({ kind: 'bubble', text: NOT_CONNECTED })
    expect(NOT_CONNECTED).toBe("Google에 연결되지 않았어요. 트레이에서 'Google 연결'을 눌러 주세요")
    const e = setup('expired')
    expect(present(await e.tools.showSchedule('today'))).toEqual({
      kind: 'bubble',
      text: 'Google 연결이 끊겼어요. 트레이에서 다시 연결해 주세요'
    })
  })

  it('addEvent asks first, then saves', async () => {
    const s = setup()
    const o = await s.tools.addEvent({ title: '치과', date: '2026-12-06', time: '15:00' })
    if (!('confirm' in o)) throw new Error('no confirm')
    expect(o.confirm.prompt).toEqual({
      kind: 'card',
      title: '일정을 저장할까요?',
      rows: [
        { label: '제목', value: '치과' },
        { label: '날짜', value: '12월 6일 (일)' },
        { label: '시간', value: '오후 3:00~4:00' },
        { label: '종류', value: '회의' }
      ],
      actions: [
        { id: 'yes', label: '저장' },
        { id: 'no', label: '취소' }
      ]
    })
    expect(s.calendar.insert).not.toHaveBeenCalled()
    expect(await o.confirm.run()).toEqual({
      present: { kind: 'bubble', text: '저장했어요: 12월 6일 오후 3시 치과' }
    })
    expect(s.calendar.insert).toHaveBeenCalledWith(
      { title: '치과', date: '2026-12-06', time: '15:00' },
      'Asia/Seoul'
    )
    expect(s.deps.afterInsert).toHaveBeenCalled()
  })

  it('an all-day deadline, a morning half hour, a failed save', async () => {
    const s = setup()
    const o = await s.tools.addEvent({ title: '보고서 마감', date: '2026-12-10', time: '' })
    if (!('confirm' in o)) throw new Error('no confirm')
    const rows = (o.confirm.prompt as { rows: { value: string }[] }).rows.map((r) => r.value)
    expect(rows).toEqual(['보고서 마감', '12월 10일 (목)', '종일', '마감'])
    expect(await o.confirm.run()).toEqual({
      present: { kind: 'bubble', text: '저장했어요: 12월 10일 보고서 마감' }
    })
    const m = await s.tools.addEvent({ title: '스탠드업', date: '2026-12-07', time: '09:30' })
    if (!('confirm' in m)) throw new Error('no confirm')
    expect((m.confirm.prompt as { rows: { value: string }[] }).rows[2].value).toBe(
      '오전 9:30~10:30'
    )
    vi.mocked(s.calendar.insert).mockRejectedValueOnce(new Error('403'))
    expect(await m.confirm.run()).toEqual({
      present: { kind: 'bubble', text: '일정을 저장하지 못했어요' }
    })
  })

  it('showSchedule lists the day with a calendar button', async () => {
    const at = (h: number) => new Date(2026, 11, 5, h)
    const s = setup('connected', [
      { id: 'a', title: '장보기', start: new Date(2026, 11, 5), end: new Date(2026, 11, 6), allDay: true },
      { id: 'b', title: '스탠드업', start: at(15), end: at(16), allDay: false }
    ])
    const p = present(await s.tools.showSchedule('today'))
    expect(s.calendar.list).toHaveBeenCalledWith(new Date(2026, 11, 5), new Date(2026, 11, 6))
    expect(p).toMatchObject({
      kind: 'card',
      title: '오늘 일정',
      rows: [
        { label: '종일', value: '장보기' },
        { label: '15:00', value: '스탠드업' }
      ]
    })
    const button = (p as { actions: { id: string; label: string }[] }).actions[0]
    expect(button.label).toBe('캘린더 열기')
    expect(s.notices.get(Number(button.id.slice(7)))).toEqual({ kind: 'open', url: CALENDAR_URL })
  })

  it('showSchedule: tomorrow, nothing, failure', async () => {
    const s = setup()
    expect(present(await s.tools.showSchedule('tomorrow'))).toEqual({
      kind: 'bubble',
      text: '내일 일정이 없어요'
    })
    expect(s.calendar.list).toHaveBeenCalledWith(new Date(2026, 11, 6), new Date(2026, 11, 7))
    vi.mocked(s.calendar.list).mockRejectedValueOnce(new Error('x'))
    expect(present(await s.tools.showSchedule('today'))).toEqual({
      kind: 'bubble',
      text: '일정을 읽지 못했어요'
    })
  })

  it('showMail lists up to five unread primary mails', async () => {
    const s = setup()
    expect(present(await s.tools.showMail())).toEqual({ kind: 'bubble', text: '안 읽은 메일이 없어요' })
    vi.mocked(s.gmail.listUnread).mockResolvedValueOnce([{ id: '1', threadId: 't1' }])
    vi.mocked(s.gmail.meta).mockResolvedValueOnce({
      id: '1',
      threadId: 't1',
      from: 'a@x.com',
      fromName: '홍길동',
      subject: '회의 자료',
      snippet: '',
      labels: []
    })
    const p = present(await s.tools.showMail())
    expect(s.gmail.listUnread).toHaveBeenLastCalledWith('in:inbox is:unread category:primary', 5)
    expect(p).toMatchObject({
      kind: 'card',
      title: '안 읽은 메일',
      rows: [{ label: '', value: '홍길동 — 회의 자료' }]
    })
    const button = (p as { actions: { id: string; label: string }[] }).actions[0]
    expect(button.label).toBe('Gmail 열기')
    expect(s.notices.get(Number(button.id.slice(7)))).toEqual({ kind: 'open', url: GMAIL_INBOX })
  })

  it('actions: copy, open, save, gone', async () => {
    const s = setup()
    const n = (id: string) => Number(id.slice(7))
    const copy = n(s.notices.add({ kind: 'copy', text: '482913' }))
    expect(present(await s.tools.action(copy))).toEqual({ kind: 'bubble', text: '복사했어요' })
    expect(s.deps.copy).toHaveBeenCalledWith('482913')

    const open = n(s.notices.add({ kind: 'open', url: 'https://meet.google.com/x' }))
    expect(await s.tools.action(open)).toBe(null)
    expect(s.deps.openUrl).toHaveBeenCalledWith('https://meet.google.com/x')
    const bad = n(s.notices.add({ kind: 'open', url: 'file:///c:/x.exe' }))
    await s.tools.action(bad)
    expect(s.deps.openUrl).toHaveBeenCalledTimes(1)

    const save = n(s.notices.add({ kind: 'save', msgId: 'm' }))
    expect(present(await s.tools.action(save))).toEqual({
      kind: 'bubble',
      text: '저장할 첨부가 없어요'
    })
    const a = path.join('D', 'a.pdf')
    s.deps.saveAttachments.mockResolvedValueOnce({ saved: [a, path.join('D', 'b.pdf')], skipped: 1 })
    expect(present(await s.tools.action(save))).toEqual({
      kind: 'bubble',
      text: '다운로드 폴더에 저장했어요: a.pdf 외 1개 (25MB가 넘어 1개는 건너뜀)'
    })
    expect(s.deps.reveal).toHaveBeenCalledWith(a)
    s.deps.saveAttachments.mockRejectedValueOnce(new Error('x'))
    expect(present(await s.tools.action(save))).toEqual({
      kind: 'bubble',
      text: '첨부를 저장하지 못했어요'
    })

    expect(present(await s.tools.action(999))).toEqual({ kind: 'bubble', text: '이미 지난 알림이에요' })
  })
})

describe('moving and deleting events (stage 3.5-4)', () => {
  const dentist: CalEvent = { id: 'd1', title: '치과', start: new Date(2026, 11, 8, 15, 0), end: new Date(2026, 11, 8, 16, 0), allDay: false }
  const standup: CalEvent = { id: 's1', title: '팀 미팅', start: new Date(2026, 11, 8, 10, 0), end: new Date(2026, 11, 8, 10, 30), allDay: false, recurring: true }
  const cleanup: CalEvent = { id: 'c1', title: '팀 대청소', start: new Date(2026, 11, 9), end: new Date(2026, 11, 10), allDay: true }
  const confirmOf = (o: ToolOutcome) => {
    if (!('confirm' in o)) throw new Error('no confirm')
    return o.confirm
  }

  it('one match: asks, then moves keeping the length', async () => {
    const s = setup('connected', [dentist, standup])
    const c = confirmOf(await s.tools.moveEvent(['치과'], null, '16:00'))
    expect(c.prompt).toEqual({
      kind: 'card',
      title: '일정을 옮길까요?',
      rows: [{ label: '', value: '치과 · 12/8(화) 15:00 → 12/8(화) 16:00' }],
      actions: [
        { id: 'yes', label: '옮기기' },
        { id: 'no', label: '취소' }
      ]
    })
    expect(s.calendar.list).toHaveBeenCalledWith(new Date(2026, 11, 5), new Date(2026, 12, 4))
    expect(await c.run()).toEqual({ present: { kind: 'bubble', text: '치과 일정을 옮겼어요' } })
    expect(s.calendar.move).toHaveBeenCalledWith('d1', new Date(2026, 11, 8, 16, 0), new Date(2026, 11, 8, 17, 0), false, 'Asia/Seoul')
    expect(s.deps.afterInsert).toHaveBeenCalled()
  })

  it('a recurring one says only this one; a date keeps the time', async () => {
    const s = setup('connected', [standup])
    const c = confirmOf(await s.tools.moveEvent(['팀', '미팅'], '2026-12-10', null))
    expect(c.prompt).toMatchObject({
      rows: [
        { label: '', value: '팀 미팅 · 12/8(화) 10:00 → 12/10(목) 10:00' },
        { label: '', value: '반복 일정 중 이번 것만' }
      ]
    })
  })

  it('a shift moves by that much; an all-day event only by whole days', async () => {
    const s = setup('connected', [dentist, cleanup])
    const c = confirmOf(await s.tools.moveEvent(['치과'], null, null, 1440))
    expect(c.prompt).toMatchObject({ rows: [{ label: '', value: '치과 · 12/8(화) 15:00 → 12/9(수) 15:00' }] })
    const day = confirmOf(await s.tools.moveEvent(['대청소'], null, null, -1440))
    expect(day.prompt).toMatchObject({ rows: [{ label: '', value: '팀 대청소 · 12/9(수) → 12/8(화)' }] })
    expect(present(await s.tools.moveEvent(['대청소'], null, null, 60))).toEqual({ kind: 'bubble', text: '종일 일정은 날짜로만 옮길 수 있어요' })
  })

  it('several: a choice card leading to the confirm card', async () => {
    const s = setup('connected', [standup, cleanup])
    const c = confirmOf(await s.tools.moveEvent(['팀'], '2026-12-11', null))
    expect(c.prompt).toMatchObject({ kind: 'card', title: '어느 일정을 옮길까요?' })
    expect(c.choices).toHaveLength(2)
    const second = (await c.choices![1]()) as ToolOutcome
    expect(confirmOf(second).prompt).toMatchObject({ rows: [{ label: '', value: '팀 대청소 · 12/9(수) → 12/11(금)' }] })
  })

  it('none, an all-day event with a time, not connected', async () => {
    const s = setup('connected', [dentist, cleanup])
    expect(present(await s.tools.moveEvent(['수영'], null, '16:00'))).toEqual({ kind: 'bubble', text: "'수영' 일정을 못 찾았어요(30일 안)" })
    expect(present(await s.tools.moveEvent(['대청소'], null, '16:00'))).toEqual({ kind: 'bubble', text: '종일 일정은 날짜로만 옮길 수 있어요' })
    expect(present(await setup('disconnected').tools.deleteEvent(['치과']))).toEqual({ kind: 'bubble', text: NOT_CONNECTED })
  })

  it('a day said picks only the events of that day (final review)', async () => {
    const nextWeek: CalEvent = { ...dentist, id: 'd2', start: new Date(2026, 11, 14, 15, 0), end: new Date(2026, 11, 14, 16, 0) }
    const s = setup('connected', [nextWeek], false)
    expect(present(await s.tools.deleteEvent(['치과'], '2026-12-08'))).toEqual({ kind: 'bubble', text: "12/8(화)에 '치과' 일정이 없어요" })
    expect(s.calendar.remove).not.toHaveBeenCalled()
    const both = setup('connected', [dentist, nextWeek])
    const c = confirmOf(await both.tools.moveEvent(['치과'], null, '17:00', 0, '2026-12-14'))
    expect(c.prompt).toMatchObject({ rows: [{ label: '', value: '치과 · 12/14(월) 15:00 → 12/14(월) 17:00' }] })
  })

  it('"응" on the which-event card picks nothing (final review)', async () => {
    const nextWeek: CalEvent = { ...dentist, id: 'd2', start: new Date(2026, 11, 14, 15, 0), end: new Date(2026, 11, 14, 16, 0) }
    const s = setup('connected', [dentist, nextWeek], false)
    const c = confirmOf(await s.tools.deleteEvent(['치과']))
    expect(await c.run()).toEqual({ kind: 'bubble', text: '몇 번인지 골라 주세요' })
    expect(s.calendar.remove).not.toHaveBeenCalled()
  })

  it('delete asks, then removes; with safe mode off it removes at once', async () => {
    const s = setup('connected', [dentist])
    const c = confirmOf(await s.tools.deleteEvent(['치과']))
    expect(c.prompt).toMatchObject({ title: '일정을 지울까요?', rows: [{ label: '', value: '치과 · 12/8(화) 15:00' }] })
    expect(s.calendar.remove).not.toHaveBeenCalled()
    expect(await c.run()).toEqual({ present: { kind: 'bubble', text: '치과 일정을 지웠어요' } })
    expect(s.calendar.remove).toHaveBeenCalledWith('d1')
    const off = setup('connected', [dentist], false)
    expect(present(await off.tools.deleteEvent(['치과']))).toEqual({ kind: 'bubble', text: '치과 일정을 지웠어요' })
  })
})

describe('Google Tasks (stage 3.5-4)', () => {
  const NO_TASKS = "할 일 권한이 없어요. 트레이에서 Google을 다시 연결하고 '할 일' 항목도 체크해 주세요"

  it('addTask asks, then adds', async () => {
    const s = setup()
    const o = await s.tools.addTask('우유 사기')
    if (!('confirm' in o)) throw new Error('no confirm')
    expect(o.confirm.prompt).toEqual({
      kind: 'card',
      title: '할 일에 넣을까요?',
      rows: [{ label: '', value: '우유 사기' }],
      actions: [
        { id: 'yes', label: '넣기' },
        { id: 'no', label: '취소' }
      ]
    })
    expect(await o.confirm.run()).toEqual({ present: { kind: 'bubble', text: '할 일에 넣었어요' } })
    expect(s.tasks.add).toHaveBeenCalledWith('우유 사기')
  })

  it('showTasks: a card, or none left', async () => {
    const s = setup()
    expect(present(await s.tools.showTasks())).toEqual({ kind: 'bubble', text: '남은 할 일이 없어요' })
    s.tasks.list.mockResolvedValue([
      { id: 't1', title: '우유 사기', due: '2026-12-08' },
      { id: 't2', title: '보고서', due: null }
    ])
    expect(present(await s.tools.showTasks())).toMatchObject({
      kind: 'card',
      title: '할 일 2개',
      rows: [
        { label: '12/8', value: '우유 사기' },
        { label: '', value: '보고서' }
      ]
    })
  })

  it('no permission (not granted, or a 403): says how to grant it, and stays connected', async () => {
    const s = setup('connected', [], true, false)
    expect(present(await s.tools.addTask('우유 사기'))).toEqual({ kind: 'bubble', text: NO_TASKS })
    expect(present(await s.tools.showTasks())).toEqual({ kind: 'bubble', text: NO_TASKS })
    const f = setup()
    f.tasks.list.mockRejectedValue(new Error('google api 403'))
    expect(present(await f.tools.showTasks())).toEqual({ kind: 'bubble', text: NO_TASKS })
    expect(present(await setup('disconnected').tools.showTasks())).toEqual({ kind: 'bubble', text: NOT_CONNECTED })
  })
})
