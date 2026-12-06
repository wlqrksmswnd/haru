import { describe, expect, it, vi } from 'vitest'
import { HOLD_MS, type Presentation } from '../../src/main/commands/types'
import type { Gmail, MailMeta } from '../../src/main/google/gmail'
import { MailWatcher, type MailState } from '../../src/main/google/mailWatcher'
import { GMAIL_INBOX, Notices, mailUrl } from '../../src/main/google/notices'

describe('Notices', () => {
  it('numbers actions and keeps the last 50', () => {
    const n = new Notices()
    const first = n.add({ kind: 'copy', text: 'a' })
    expect(first).toBe('google:1')
    expect(n.get(1)).toEqual({ kind: 'copy', text: 'a' })
    for (let i = 0; i < 50; i++) n.add({ kind: 'open', url: 'https://x' })
    expect(n.get(1)).toBeUndefined()
    expect(n.get(51)).toEqual({ kind: 'open', url: 'https://x' })
  })
})

const NOW = 1_800_000_000_000
const meta = (id: string, o: Partial<MailMeta> = {}): MailMeta => ({
  id,
  threadId: `t${id}`,
  from: `${id}@x.com`,
  fromName: `보낸${id}`,
  subject: `제목${id}`,
  snippet: '',
  labels: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'],
  date: NOW,
  ...o
})

function setup(mails: MailMeta[], seen: string[] | null, opts: { attachments?: number; body?: string } = {}) {
  let state: MailState = { seenMail: seen, since: seen === null ? null : NOW - 60_000 }
  const shown: { p: Presentation; priority: boolean }[] = []
  const gmail: Gmail = {
    profile: vi.fn(async () => 'me@gmail.com'),
    listUnread: vi.fn(async () => mails.map((m) => ({ id: m.id, threadId: m.threadId }))),
    meta: vi.fn(async (id: string) => mails.find((m) => m.id === id)!),
    full: vi.fn(async () => ({
      text: opts.body ?? '',
      attachments: Array.from({ length: opts.attachments ?? 0 }, (_, i) => ({
        filename: `f${i}`,
        attachmentId: `a${i}`,
        size: 1
      }))
    })),
    attachment: vi.fn()
  }
  const notices = new Notices()
  const w = new MailWatcher({
    gmail,
    me: () => 'me@gmail.com',
    state: () => state,
    save: (s) => (state = s),
    notices,
    notify: (p, priority) => shown.push({ p, priority: priority === true }),
    now: () => NOW
  })
  return { w, shown, notices, state: () => state, gmail }
}
const action = (notices: Notices, p: Presentation) => {
  if (p.kind !== 'bubble' || !p.onClick) throw new Error('no click')
  return notices.get(Number(p.onClick.slice('google:'.length)))
}

describe('MailWatcher', () => {
  it('the first check only takes note of what is there', async () => {
    const s = setup([meta('2'), meta('1')], null) // newest first, as Gmail lists
    expect(await s.w.tick()).toBe(true)
    expect(s.shown).toEqual([])
    expect(s.state().seenMail).toEqual(['1', '2'])
    expect(s.state().since).toBe(NOW)
  })

  it('an old unread mail that moves up into the list is not new', async () => {
    const s = setup([meta('old', { date: NOW - 3_600_000 })], ['a', 'b'])
    await s.w.tick()
    expect(s.shown).toEqual([])
    expect(s.state().seenMail).toEqual(['a', 'b', 'old'])
  })

  it('nothing new: memory is not written again', async () => {
    const s = setup([meta('1')], ['1'])
    const before = s.state()
    await s.w.tick()
    expect(s.state()).toBe(before)
  })

  it('an empty first check still counts as the baseline', async () => {
    const s = setup([], null)
    await s.w.tick()
    expect(s.state().seenMail).toEqual([])
  })

  it('a new person mail opens in Gmail', async () => {
    const s = setup([meta('2', { fromName: '홍길동', subject: '회의 자료' }), meta('1')], ['1'])
    await s.w.tick()
    expect(s.shown).toHaveLength(1)
    const p = s.shown[0].p
    expect(p).toMatchObject({ kind: 'bubble', text: '홍길동: 회의 자료', holdMs: HOLD_MS })
    expect(action(s.notices, p)).toEqual({ kind: 'open', url: mailUrl('t2') })
    expect(s.state().seenMail).toEqual(['1', '2'])
    await s.w.tick()
    expect(s.shown).toHaveLength(1) // not again
  })

  it('a code is copied on click and has priority', async () => {
    const s = setup([meta('2', { fromName: '네이버', subject: '[네이버] 인증번호 482913' })], [])
    await s.w.tick()
    expect(s.shown[0].p).toMatchObject({ text: '네이버 인증번호 482913 · 누르면 복사' })
    expect(s.shown[0].priority).toBe(true)
    expect(action(s.notices, s.shown[0].p)).toEqual({ kind: 'copy', text: '482913' })
  })

  it('reads the body only when the subject says code but shows none', async () => {
    const s = setup(
      [meta('2', { subject: '인증 메일', labels: ['CATEGORY_UPDATES'] })],
      [],
      { body: '번호: 553311' }
    )
    await s.w.tick()
    expect(s.gmail.full).toHaveBeenCalledTimes(1)
    expect(s.shown[0].p).toMatchObject({ text: '보낸2 인증번호 553311 · 누르면 복사' })
  })

  it('mail to myself with attachments saves on click', async () => {
    const s = setup([meta('2', { from: 'me@gmail.com', subject: '사진' })], [], { attachments: 2 })
    await s.w.tick()
    expect(s.shown[0].p).toMatchObject({ text: '나에게 온 메일: 사진 · 첨부 2개, 누르면 저장' })
    expect(action(s.notices, s.shown[0].p)).toEqual({ kind: 'save', msgId: '2' })
  })

  it('mail to myself without attachments opens', async () => {
    const s = setup([meta('2', { from: 'me@gmail.com', subject: '메모' })], [])
    await s.w.tick()
    expect(s.shown[0].p).toMatchObject({ text: '나에게 온 메일: 메모' })
    expect(action(s.notices, s.shown[0].p)).toEqual({ kind: 'open', url: mailUrl('t2') })
  })

  it('several mails become one notice; a code still shows on its own', async () => {
    const s = setup([meta('3'), meta('2', { fromName: '홍길동' })], [])
    await s.w.tick()
    expect(s.shown[0].p).toMatchObject({ text: '새 메일 2통: 홍길동 외' })
    expect(action(s.notices, s.shown[0].p)).toEqual({ kind: 'open', url: GMAIL_INBOX })

    const t = setup(
      [meta('9', { subject: '인증번호 111222' }), meta('8'), meta('7'), meta('6')],
      []
    )
    await t.w.tick()
    expect(t.shown.map((x) => x.p.kind === 'bubble' && x.p.text)).toEqual([
      '보낸9 인증번호 111222 · 누르면 복사'
    ])
    expect(t.state().seenMail).toEqual(['6', '7', '8', '9'])
  })

  it('other tabs are noted but not told', async () => {
    const s = setup([meta('2', { labels: ['CATEGORY_SOCIAL'] })], [])
    await s.w.tick()
    expect(s.shown).toEqual([])
    expect(s.state().seenMail).toEqual(['2'])
  })

  it('keeps the last 300 ids', async () => {
    const old = Array.from({ length: 300 }, (_, i) => `o${i}`)
    const s = setup([meta('new', { labels: [] })], old)
    await s.w.tick()
    const seen = s.state().seenMail!
    expect(seen).toHaveLength(300)
    expect(seen[0]).toBe('o1')
    expect(seen[299]).toBe('new')
  })

  it('a failed check tells nothing and reports false', async () => {
    const s = setup([], [])
    vi.mocked(s.gmail.listUnread).mockRejectedValueOnce(new Error('offline'))
    expect(await s.w.tick()).toBe(false)
    expect(s.shown).toEqual([])
  })
})
