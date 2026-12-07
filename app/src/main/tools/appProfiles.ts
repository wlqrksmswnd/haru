import type { FocusInfo } from './uiTypes'

/**
 * How to recognize the parts of the chat apps that matter for "보내지 않음" (stage 3.5-7, design 3.1):
 * the search box, the message box, and the room that opened. Names and classes change with the
 * app version.
 *
 * ASSUMPTION: Task 1 Step 6 (dumping the real UI Automation names of KakaoTalk and Discord) was not
 * done, so these are the plan's default guesses, not measured values. A wrong guess must fail SAFE:
 * `isSearchBox` stays false, so the flow presses Esc, types nothing and says it could not open the
 * room. Nothing here can make a name or a message go out; fix the values after a user check with
 * `scripts/uia-dump.ts`.
 */

export type ChatApp = 'kakao' | 'discord'

export type ChatProfile = {
  /** Process name without extension, as the window list gives it */
  exe: string
  /** What the user calls it, with the right particle: "카카오톡이 안 켜져 있어요" */
  notRunning: string
  /** The window the room search lives in (KakaoTalk: the friend list, never a chat window) */
  mainWindow(w: { title: string; className: string }): boolean
  /**
   * Only one window may pass `mainWindow`: with two (a chat room whose name is the main window's
   * title) nothing is done. KakaoTalk, whose main window is known by title only (final review).
   */
  oneMainWindow: boolean
  /**
   * The focus before the search key says this may not be the main window (KakaoTalk: a text box in
   * it, as a chat room's message box would be): nothing is pressed. Fails safe when the main
   * window's own search box still has the focus from before.
   */
  notMainFocus?(f: FocusInfo, mainHwnd: number): boolean
  openSearch: 'ctrl+f' | 'ctrl+k'
  /** The focus is the search box of the main window: only then is the name typed */
  isSearchBox(f: FocusInfo, mainHwnd: number): boolean
  /** The focus is a message box (a text box that sends on Enter) */
  isMessageBox(f: FocusInfo): boolean
  /** The title of the window in front shows the room `to` */
  roomOpened(title: string, to: string): boolean
}

const norm = (s: string): string => s.replace(/\s+/g, '').toLowerCase()

const KAKAO_MAIN = new Set(['카카오톡', 'kakaotalk'])

/** Discord titles: "@민수 - Discord", "#일반 | 서버 - Discord". Only the part before the first " - " or " | " counts. */
function discordRoom(title: string): string {
  return title.split(/\s[-|]\s/)[0] ?? ''
}

export const CHAT_PROFILES: Record<ChatApp, ChatProfile> = {
  kakao: {
    exe: 'KakaoTalk',
    notRunning: '카카오톡이 안 켜져 있어요',
    // Title only: the main window's class was not measured (user check). A chat room and the main
    // window may share one class, so none is required here.
    mainWindow: (w) => KAKAO_MAIN.has(norm(w.title)),
    oneMainWindow: true,
    notMainFocus: (f, mainHwnd) => f.kind === 'edit' && f.topHwnd === mainHwnd,
    openSearch: 'ctrl+f',
    isSearchBox: (f, mainHwnd) => f.kind === 'edit' && mainHwnd !== 0 && f.topHwnd === mainHwnd,
    isMessageBox: (f) => f.kind === 'edit',
    // a chat window is titled with its room; the main window is not a room
    roomOpened: (title, to) => !KAKAO_MAIN.has(norm(title)) && norm(title).includes(norm(to))
  },
  discord: {
    exe: 'Discord',
    notRunning: '디스코드가 안 켜져 있어요',
    mainWindow: (w) => w.title.trim() !== '',
    // a Discord room is the main window: the room checks happen in the search box instead
    oneMainWindow: false,
    openSearch: 'ctrl+k',
    isSearchBox: (f) => f.kind === 'edit' && /빠른 전환|Quick switcher|어디로/i.test(f.name),
    isMessageBox: (f) => f.kind === 'edit' && /^(메시지|Message) /.test(f.name),
    roomOpened: (title, to) => {
      const room = discordRoom(title).trim()
      return /^[@#]/.test(room) && norm(room).includes(norm(to))
    }
  }
}
