import type { Presentation } from '../commands/types'
import type { FocusInfo, ListenTarget } from './uiTypes'

/**
 * Typing a spoken reply into the window that was in front when listening started (stage 3.5-7).
 * It never sends: no Enter, and line breaks in the text become blanks (in a chat app Enter sends).
 * Every OS call comes in through TypingDeps, so tests run with fakes.
 */

/** Longer text is refused: a reply is a line, and the helper types it key by key. */
export const MAX_TYPE_CHARS = 2000

/** Line breaks, tabs, every other control character and the Unicode line separators → blank. */
const CONTROL = new RegExp('[\u0000-\u001f\u007f\u0085\u2028\u2029]', 'g')

export function cleanForTyping(text: string): string {
  return text.replace(CONTROL, ' ').replace(/ {2,}/g, ' ').trim()
}

export type TypingDeps = {
  /** The window in front when listening started (index.ts keeps it), or null. */
  target(): ListenTarget | null
  /** The window in front now; null when the helper could not say. */
  front(): Promise<ListenTarget | null>
  focus(hwnd: number): Promise<FocusInfo>
  bringFront(hwnd: number): Promise<void>
  type(hwnd: number, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Haru's own window (or its helper's). */
  isHaru(t: ListenTarget): boolean
  /** Kind, program and length only: never the text. */
  log(e: { op: string; exe: string; chars: number }): void
}

export type TypeResult =
  | { ok: true; exe: string }
  | {
      ok: false
      reason: 'noWindow' | 'password' | 'notEdit' | 'elevated' | 'moved' | 'failed' | 'tooLong' | 'ime'
      /** What to tell the user. */
      text: string
      /** moved only: the cleaned text, for the card's copy button */
      typed?: string
    }

const NO_WINDOW_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])

const refusal = (reason: Extract<TypeResult, { ok: false }>['reason'], text: string, typed?: string): TypeResult =>
  typed === undefined ? { ok: false, reason, text } : { ok: false, reason, text, typed }

export async function typeInto(d: TypingDeps, text: string): Promise<TypeResult> {
  const cleaned = cleanForTyping(text)
  if (cleaned === '') return refusal('failed', '넣을 글이 없어요')
  if (cleaned.length > MAX_TYPE_CHARS) return refusal('tooLong', '글이 너무 길어요(2,000자까지)')
  const target = d.target()
  if (!target || d.isHaru(target) || NO_WINDOW_CLASSES.has(target.className)) {
    return refusal('noWindow', '입력할 창이 없어요')
  }
  if (target.elevated) return refusal('elevated', '관리자 권한 창이라 넣을 수 없어요')
  const front = await d.front()
  if (!front) return refusal('failed', '입력하지 못했어요')
  if (front.hwnd !== target.hwnd) {
    // The card button put the focus on Haru: take the window back. Any other window is the user's choice.
    if (!d.isHaru(front)) return refusal('moved', '창이 바뀌어서 넣지 않았어요', cleaned)
    await d.bringFront(target.hwnd)
  }
  const focus = await d.focus(target.hwnd)
  if (focus.kind === 'password') return refusal('password', '비밀번호 칸에는 넣지 않아요')
  if (focus.kind === 'other') return refusal('notEdit', '입력칸이 아닌 것 같아요')
  const r = await d.type(target.hwnd, cleaned)
  if (!r.ok) {
    if (r.error === 'not front') return refusal('moved', '창이 바뀌어서 넣지 않았어요', cleaned)
    if (r.error === 'elevated') return refusal('elevated', '관리자 권한 창이라 넣을 수 없어요')
    if (r.error === 'ime') return refusal('ime', '한글 입력기 상태를 정리하지 못해서 넣지 않았어요')
    return refusal('failed', '입력하지 못했어요')
  }
  d.log({ op: 'typeText', exe: target.exe, chars: cleaned.length })
  return { ok: true, exe: target.exe }
}

/** `chatName`: a chat app's room the text went into (Task 5). */
export function typeResultPresentation(r: TypeResult, chatName?: string): Presentation {
  if (r.ok) {
    return {
      kind: 'bubble',
      text: chatName ? `${chatName} 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요` : '입력했어요. 보내기는 직접 해 주세요'
    }
  }
  if (r.reason === 'moved' && r.typed !== undefined) {
    return {
      kind: 'card',
      title: r.text,
      rows: [{ label: '글', value: r.typed }],
      actions: [{ id: 'copy', label: '복사' }]
    }
  }
  return { kind: 'bubble', text: r.text }
}
