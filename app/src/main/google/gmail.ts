import type { GoogleClient } from './client'

export type MailMeta = {
  id: string
  threadId: string
  /** Sender address, lower-cased */
  from: string
  /** Sender display name, or the address when there is none */
  fromName: string
  subject: string
  snippet: string
  labels: string[]
  /** When Gmail received it (ms) */
  date: number
}
export type MailKind =
  | { kind: 'code'; code: string }
  | { kind: 'self' }
  | { kind: 'person' }
  | { kind: 'skip' }
export type Attachment = { filename: string; attachmentId: string; size: number }

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
/** "from:me": Gmail may mark mail to oneself as read, and that is the mail with the files. */
export const WATCH_QUERY = 'in:inbox newer_than:2d (is:unread OR from:me)'
export const PRIMARY_QUERY = 'in:inbox is:unread category:primary'

/** Words that say a mail carries a one-time code. "번호" alone does not (order numbers). */
const CODE_SIGNAL = /(인증|확인\s*코드|보안\s*코드|일회용|OTP|verif|passcode|\bcode\b|코드)/i

/**
 * The verification code in a subject/snippet/body, or null. `signalSeen`: the subject already
 * said it is a code mail, so the body need not say it again.
 */
export function findCode(text: string, signalSeen = false): string | null {
  if (!signalSeen && !CODE_SIGNAL.test(text)) return null
  const t = text
    .replace(/\d{2,4}-\d{3,4}-\d{4}/g, ' ') // phone numbers
    .replace(/\d{4}\s*[년./-]\s*\d{1,2}/g, ' ') // dates: 2026년 12월, 2026.12
    .replace(/\d{1,2}\s*[월시분일]/g, ' ')
    .replace(/\b[A-Z]-(?=\d)/g, '') // G-584021
    .replace(/\b(\d{3,4}) (\d{3,4})\b/g, '$1$2') // 731 204
  const digits = t.match(/(?<![\d-])\d{4,8}(?![\d-])/)
  if (digits) return digits[0]
  const mixed = t.match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8}\b/)
  return mixed ? mixed[0] : null
}

const isPromotion = (m: MailMeta): boolean => m.labels.includes('CATEGORY_PROMOTIONS')

/** A code signal but no code in what the list already gave: the body has to be read. */
export function needsBody(m: MailMeta): boolean {
  if (isPromotion(m)) return false
  const head = `${m.subject}\n${m.snippet}`
  return CODE_SIGNAL.test(head) && findCode(head) === null
}

/**
 * In order: a verification code (any tab but promotions, which are full of coupon codes),
 * mail from me (any tab), a person in the primary tab, else nothing to tell.
 */
export function classifyMail(m: MailMeta, me: string | null, bodyText?: string): MailKind {
  if (!isPromotion(m)) {
    const head = `${m.subject}\n${m.snippet}`
    const signal = CODE_SIGNAL.test(head)
    const code = findCode(head) ?? (bodyText ? findCode(bodyText, signal) : null)
    if (code) return { kind: 'code', code }
  }
  if (me && m.from === me.toLowerCase()) return { kind: 'self' }
  if (m.labels.includes('CATEGORY_PERSONAL')) return { kind: 'person' }
  return { kind: 'skip' }
}

export type Gmail = {
  profile(): Promise<string>
  listUnread(q: string, max: number): Promise<{ id: string; threadId: string }[]>
  meta(id: string): Promise<MailMeta>
  full(id: string): Promise<{ text: string; attachments: Attachment[] }>
  attachment(msgId: string, attId: string): Promise<Buffer>
}

type Part = {
  mimeType?: string
  filename?: string
  body?: { data?: string; attachmentId?: string; size?: number }
  parts?: Part[]
  headers?: { name: string; value: string }[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
const unescape = (s: string): string => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENTITIES[e])

/** `"홍길동" <a@b.com>` → name and address. */
function parseFrom(v: string): { from: string; fromName: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  if (m) {
    const from = m[2].trim().toLowerCase()
    return { from, fromName: m[1].trim() || from }
  }
  const from = v.trim().toLowerCase()
  return { from, fromName: from }
}

function walk(p: Part | undefined, out: { text: string[]; attachments: Attachment[] }): void {
  if (!p) return
  if (p.filename && p.body?.attachmentId) {
    out.attachments.push({
      filename: p.filename,
      attachmentId: p.body.attachmentId,
      size: p.body.size ?? 0
    })
  } else if (p.mimeType === 'text/plain' && p.body?.data) {
    out.text.push(Buffer.from(p.body.data, 'base64url').toString('utf8'))
  }
  for (const c of p.parts ?? []) walk(c, out)
}

export function createGmail(c: Pick<GoogleClient, 'get'>): Gmail {
  return {
    async profile() {
      const r = await c.get<{ emailAddress?: string }>(`${API}/profile`)
      return (r.emailAddress ?? '').toLowerCase()
    },
    async listUnread(q, max) {
      const qs = new URLSearchParams({ q, maxResults: String(max) })
      const r = await c.get<{ messages?: { id: string; threadId: string }[] }>(
        `${API}/messages?${qs}`
      )
      return (r.messages ?? []).map((m) => ({ id: m.id, threadId: m.threadId }))
    },
    async meta(id) {
      const r = await c.get<{
        id: string
        threadId: string
        labelIds?: string[]
        snippet?: string
        internalDate?: string
        payload?: Part
      }>(
        `${API}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`
      )
      const header = (n: string): string =>
        r.payload?.headers?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? ''
      return {
        id: r.id,
        threadId: r.threadId,
        ...parseFrom(header('From')),
        subject: header('Subject'),
        snippet: unescape(r.snippet ?? ''),
        labels: r.labelIds ?? [],
        date: Number(r.internalDate ?? 0) || 0
      }
    },
    async full(id) {
      const r = await c.get<{ payload?: Part }>(
        `${API}/messages/${encodeURIComponent(id)}?format=full`
      )
      const out = { text: [] as string[], attachments: [] as Attachment[] }
      walk(r.payload, out)
      return { text: out.text.join('\n'), attachments: out.attachments }
    },
    async attachment(msgId, attId) {
      const r = await c.get<{ data?: string }>(
        `${API}/messages/${encodeURIComponent(msgId)}/attachments/${encodeURIComponent(attId)}`
      )
      return Buffer.from(r.data ?? '', 'base64url')
    }
  }
}
