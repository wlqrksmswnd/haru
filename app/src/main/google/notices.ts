import type { ActionId } from '../commands/types'

/** What a click on a Google notice or card button does. */
export type NoticeAction =
  | { kind: 'copy'; text: string }
  | { kind: 'open'; url: string }
  | { kind: 'save'; msgId: string }

export const GMAIL_INBOX = 'https://mail.google.com/mail/u/0/#inbox'
export const mailUrl = (threadId: string): string =>
  `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`

const KEEP = 50

/** Numbered click actions (`google:<n>`); only the latest 50 are kept. */
export class Notices {
  private next = 1
  private readonly actions = new Map<number, NoticeAction>()

  add(a: NoticeAction): ActionId {
    const n = this.next++
    this.actions.set(n, a)
    this.actions.delete(n - KEEP)
    return `google:${n}`
  }

  get(n: number): NoticeAction | undefined {
    return this.actions.get(n)
  }
}
