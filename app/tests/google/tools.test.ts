import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import { CALENDAR_URL, type CalEvent, type Calendar } from '../../src/main/google/calendar'
import type { GoogleState } from '../../src/main/google/client'
import type { Gmail } from '../../src/main/google/gmail'
import { GMAIL_INBOX, Notices } from '../../src/main/google/notices'
import { createGoogleTools, NOT_CONNECTED } from '../../src/main/google/tools'

const now = new Date(2026, 11, 5, 10, 0)
function setup(state: GoogleState = 'connected', events: CalEvent[] = []) {
  const calendar: Calendar = { list: vi.fn(async () => events), insert: vi.fn(async () => {}) }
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
    afterInsert: vi.fn()
  }
  return { tools: createGoogleTools(deps), deps, calendar, gmail, notices }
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
