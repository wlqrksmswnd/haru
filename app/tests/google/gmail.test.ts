import { describe, expect, it, vi } from 'vitest'
import {
  classifyMail,
  createGmail,
  findCode,
  needsBody,
  type MailMeta
} from '../../src/main/google/gmail'

describe('findCode', () => {
  it.each([
    ['[네이버] 인증번호 [482913]를 입력해 주세요', '482913'],
    ['Your verification code is 731 204', '731204'],
    ['G-584021 is your Google verification code', '584021'],
    ['Verify: AB12CD', 'AB12CD'],
    ['카카오 인증번호는 1234 입니다', '1234'],
    ['OTP 87654321', '87654321']
  ])('%s → %s', (text, code) => {
    expect(findCode(text)).toBe(code)
  })
  it.each([
    '2026년 12월 인증 안내',
    '인증 문의 010-1234-5678',
    '주문번호 123456 배송 시작',
    '본인 인증이 완료되었습니다'
  ])('%s → null', (text) => {
    expect(findCode(text)).toBe(null)
  })
})

const mail = (o: Partial<MailMeta>): MailMeta => ({
  id: 'm1',
  threadId: 't1',
  from: 'friend@x.com',
  fromName: '친구',
  subject: '안녕',
  snippet: '',
  labels: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'],
  ...o
})

describe('classifyMail', () => {
  const me = 'Me@Gmail.com'
  it('a code in any tab but promotions', () => {
    expect(
      classifyMail(mail({ subject: '인증번호 482913', labels: ['CATEGORY_UPDATES'] }), me)
    ).toEqual({ kind: 'code', code: '482913' })
    expect(
      classifyMail(mail({ subject: '할인 code SAVE20X', labels: ['CATEGORY_PROMOTIONS'] }), me)
    ).toEqual({ kind: 'skip' })
  })
  it('the code may come from the body', () => {
    const m = mail({ subject: '인증 메일', labels: ['CATEGORY_UPDATES'] })
    expect(needsBody(m)).toBe(true)
    expect(classifyMail(m, me, '아래 번호를 입력하세요: 553311')).toEqual({
      kind: 'code',
      code: '553311'
    })
    expect(needsBody(mail({ subject: '인증번호 482913' }))).toBe(false)
    expect(needsBody(mail({ subject: '사진' }))).toBe(false)
  })
  it('mail from me, in any tab', () => {
    expect(classifyMail(mail({ from: 'me@gmail.com', labels: ['CATEGORY_UPDATES'] }), me)).toEqual(
      { kind: 'self' }
    )
  })
  it('people in the primary tab only', () => {
    expect(classifyMail(mail({}), me)).toEqual({ kind: 'person' })
    expect(classifyMail(mail({ labels: ['CATEGORY_SOCIAL'] }), me)).toEqual({ kind: 'skip' })
  })
  it('without my address nothing is self', () => {
    expect(classifyMail(mail({ from: 'me@gmail.com' }), null)).toEqual({ kind: 'person' })
  })
})

describe('createGmail', () => {
  const b64 = (s: string): string => Buffer.from(s).toString('base64url')
  function client(routes: Record<string, unknown>) {
    const get = vi.fn(async (url: string) => {
      const key = Object.keys(routes).find((k) => url.includes(k))
      if (!key) throw new Error(`no route ${url}`)
      return routes[key]
    })
    return { get }
  }

  it('profile, list and metadata', async () => {
    const c = client({
      '/profile': { emailAddress: 'me@gmail.com' },
      '/messages?': { messages: [{ id: 'a', threadId: 'ta' }] },
      '/messages/a?format=metadata': {
        id: 'a',
        threadId: 'ta',
        labelIds: ['INBOX'],
        snippet: 'Tom&#39;s note',
        internalDate: '1700000000000',
        payload: {
          headers: [
            { name: 'From', value: '"홍길동" <hong@x.com>' },
            { name: 'Subject', value: '회의 자료' }
          ]
        }
      }
    })
    const g = createGmail(c)
    expect(await g.profile()).toBe('me@gmail.com')
    expect(await g.listUnread('in:inbox is:unread', 20)).toEqual([{ id: 'a', threadId: 'ta' }])
    expect(String(c.get.mock.calls[1][0])).toContain('q=in%3Ainbox+is%3Aunread')
    expect(await g.meta('a')).toEqual({
      id: 'a',
      threadId: 'ta',
      from: 'hong@x.com',
      fromName: '홍길동',
      subject: '회의 자료',
      snippet: "Tom's note",
      labels: ['INBOX'],
      date: 1700000000000
    })
  })

  it('an empty list and a bare address', async () => {
    const c = client({
      '/messages?': {},
      '/messages/b?format=metadata': {
        id: 'b',
        threadId: 'tb',
        payload: { headers: [{ name: 'From', value: 'solo@x.com' }] }
      }
    })
    const g = createGmail(c)
    expect(await g.listUnread('q', 5)).toEqual([])
    const m = await g.meta('b')
    expect([m.from, m.fromName, m.subject, m.labels]).toEqual(['solo@x.com', 'solo@x.com', '', []])
  })

  it('full: plain text and attachments from nested parts', async () => {
    const c = client({
      '/messages/a?format=full': {
        payload: {
          mimeType: 'multipart/mixed',
          parts: [
            {
              mimeType: 'multipart/alternative',
              parts: [
                { mimeType: 'text/plain', body: { data: b64('번호 553311') } },
                { mimeType: 'text/html', body: { data: b64('<b>x</b>') } }
              ]
            },
            {
              mimeType: 'application/pdf',
              filename: 'a.pdf',
              body: { attachmentId: 'att1', size: 10 }
            }
          ]
        }
      },
      '/attachments/att1': { data: b64('PDFDATA'), size: 7 }
    })
    const g = createGmail(c)
    expect(await g.full('a')).toEqual({
      text: '번호 553311',
      attachments: [{ filename: 'a.pdf', attachmentId: 'att1', size: 10 }]
    })
    expect((await g.attachment('a', 'att1')).toString()).toBe('PDFDATA')
  })
})
