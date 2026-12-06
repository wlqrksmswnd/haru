import { HOLD_MS, type Presentation } from '../commands/types'
import { classifyMail, needsBody, WATCH_QUERY, type Gmail, type MailMeta } from './gmail'
import { GMAIL_INBOX, mailUrl, type NoticeAction, type Notices } from './notices'

/**
 * seenMail: ids already looked at, oldest first; null until the first check took note.
 * since: when that first check ran; older mail is never new (it was unread and out of the list).
 */
export type MailState = { seenMail: string[] | null; since: number | null }

const KEEP_SEEN = 300
const LIST_MAX = 20

type Found = { m: MailMeta; kind: 'code'; code: string } | { m: MailMeta; kind: 'self' | 'person' }

/**
 * One Gmail check per tick. The first ever check only takes note (no flood of old unread mail);
 * after a restart the saved ids say what is new. One notice per check: a verification code if
 * there is one, else the one mail, else "새 메일 N통".
 */
export class MailWatcher {
  constructor(
    private readonly deps: {
      gmail: Gmail
      me: () => string | null
      state: () => MailState
      save: (s: MailState) => void
      notices: Notices
      notify: (p: Presentation, priority?: boolean) => void
      now: () => number
    }
  ) {}

  /** False when the check failed (the caller backs off). Never throws. */
  async tick(): Promise<boolean> {
    try {
      await this.check()
      return true
    } catch (e) {
      console.error('[haru] gmail check failed:', e instanceof Error ? e.message : e)
      return false
    }
  }

  private async check(): Promise<void> {
    const d = this.deps
    const list = await d.gmail.listUnread(WATCH_QUERY, LIST_MAX)
    const { seenMail: seen, since } = d.state()
    // Gmail lists newest first; the saved ids keep the oldest first.
    const fresh = list.filter((x) => !seen?.includes(x.id)).reverse()
    if (seen !== null && fresh.length === 0) return // nothing to write either
    const remember = (): void =>
      d.save({
        seenMail: [...(seen ?? []), ...fresh.map((x) => x.id)].slice(-KEEP_SEEN),
        since: since ?? d.now()
      })
    if (seen === null) return remember()

    const me = d.me()
    const found: Found[] = []
    for (const x of fresh) {
      const m = await d.gmail.meta(x.id)
      if (since !== null && m.date < since) continue // old unread mail that moved up the list
      const body = needsBody(m) ? (await d.gmail.full(m.id)).text : undefined
      const k = classifyMail(m, me, body)
      if (k.kind === 'code') found.push({ m, kind: 'code', code: k.code })
      else if (k.kind !== 'skip') found.push({ m, kind: k.kind })
    }
    // Saved before telling: a failure below must not tell the same mail twice.
    remember()

    const codes = found.filter((f) => f.kind === 'code')
    const code = codes[codes.length - 1] // the newest
    if (code && code.kind === 'code') {
      return this.tell(`${code.m.fromName} 인증번호 ${code.code} · 누르면 복사`, {
        kind: 'copy',
        text: code.code
      }, true)
    }
    if (found.length === 1) return this.tellOne(found[0])
    if (found.length > 1) {
      const first = found[0].m.fromName // the one that came first
      return this.tell(`새 메일 ${found.length}통: ${first} 외`, { kind: 'open', url: GMAIL_INBOX })
    }
  }

  private async tellOne(f: Found): Promise<void> {
    const open: NoticeAction = { kind: 'open', url: mailUrl(f.m.threadId) }
    if (f.kind === 'person') return this.tell(`${f.m.fromName}: ${f.m.subject}`, open)
    const { attachments } = await this.deps.gmail.full(f.m.id)
    if (attachments.length === 0) return this.tell(`나에게 온 메일: ${f.m.subject}`, open)
    this.tell(`나에게 온 메일: ${f.m.subject} · 첨부 ${attachments.length}개, 누르면 저장`, {
      kind: 'save',
      msgId: f.m.id
    })
  }

  private tell(text: string, action: NoticeAction, priority = false): void {
    const onClick = this.deps.notices.add(action)
    this.deps.notify({ kind: 'bubble', text, holdMs: HOLD_MS, onClick }, priority)
  }
}
