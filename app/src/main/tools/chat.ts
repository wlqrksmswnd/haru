import type { ChatIntent, Presentation } from '../commands/types'
import { CHAT_PROFILES, type ChatProfile } from './appProfiles'
import { MAX_TYPE_CHARS, cleanForTyping, typeResultPresentation, type TypeResult } from './typing'
import type { FocusInfo, ListenTarget } from './uiTypes'

/**
 * "디스코드로 민수한테 10분 늦는다고 보내줘" (stage 3.5-7): open the room in the desktop chat app
 * and type the message, never sending it. The one Enter of the flow chooses the room from the
 * search box, and it is pressed only after the focus was shown to be that search box (a name
 * typed with Enter into the wrong place would be sent as a message, design 3.1). After the
 * message there is no Enter. Every OS call comes in through ChatDeps, so tests run with fakes.
 */

export type ChatDeps = {
  /**
   * Every top-level window of the app (none: not running). The main window is picked here with
   * the profile (KakaoTalk: the friend list, not a chat window).
   */
  windows(p: ChatProfile): Promise<ListenTarget[]>
  bringFront(hwnd: number): Promise<void>
  front(): Promise<ListenTarget | null>
  focus(hwnd: number): Promise<FocusInfo>
  chord(hwnd: number, k: 'ctrl+f' | 'ctrl+k' | 'escape' | 'enter'): Promise<boolean>
  type(hwnd: number, text: string): Promise<{ ok: true } | { ok: false; error: string }>
  wait(ms: number): Promise<void>
  /** Indirect speech → what to type (directSpeech); already one line. */
  rewrite(msg: string): Promise<string>
  /** Kind, program and length only: never the name or the message. */
  log(e: { op: 'chat'; exe: string; chars: number }): void
}

/** The search box opens this long after its key. */
const SEARCH_OPEN_MS = 300
/** The name needs this long to show in the search box before Enter. */
const NAME_SHOWN_MS = 400
/** The room window must be in front within this long after Enter. */
const ROOM_WAIT_MS = 1500
const ROOM_POLL_MS = 250
/** After the room opened, the message box takes focus this late. */
const ROOM_FOCUS_MS = 300
/** The helper brings the window forward asynchronously. */
const BRING_FRONT_MS = 200
/** A Discord title that already named the target before Enter must still do so this long after. */
const SAME_TITLE_MS = 400
const MAX_NAME_CHARS = 40

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const notOpened = (to: string): Presentation => bubble(`'${to}' 방을 못 열었어요`)

const sameExe = (exe: string, p: ChatProfile): boolean =>
  exe.replace(/\.exe$/i, '').toLowerCase() === p.exe.toLowerCase()

export async function openChatAndType(d: ChatDeps, i: ChatIntent): Promise<Presentation> {
  const p = CHAT_PROFILES[i.app]
  const to = cleanForTyping(i.to)
  const message = cleanForTyping(i.message)
  if (to === '' || [...to].length > MAX_NAME_CHARS) return bubble('누구에게 보낼지 모르겠어요')
  if (message === '') return bubble('넣을 글이 없어요')
  if ([...message].length > MAX_TYPE_CHARS) return bubble('글이 너무 길어요(2,000자까지)')

  const wins = await d.windows(p)
  if (wins.length === 0) return bubble(p.notRunning)
  const main = pickMain(p, wins)
  if (!main) return notOpened(to)

  await d.bringFront(main.hwnd)
  await d.wait(BRING_FRONT_MS)
  // The helper's front gives the window's real class: the profile sees it once more
  const first = await d.front()
  if (!first || first.hwnd !== main.hwnd || !p.mainWindow({ title: first.title, className: first.className })) {
    return notOpened(to)
  }
  // A text box with the focus before the search key: maybe a chat room, not the main window
  if (p.notMainFocus && p.notMainFocus(await d.focus(main.hwnd), main.hwnd)) return notOpened(to)

  // Any throw from here to Enter: Esc closes the search, nothing more is done. Enter is only reached
  // through the checks below, so no path of this block presses it by accident.
  try {
    if (!(await d.chord(main.hwnd, p.openSearch))) return notOpened(to)
    await d.wait(SEARCH_OPEN_MS)
    // Not the search box: nothing is typed (the name + Enter would go out as a message). Esc closes what opened.
    if (!searching(i.app, p, await d.focus(main.hwnd), main.hwnd)) {
      await d.chord(main.hwnd, 'escape')
      return notOpened(to)
    }
    const named = await d.type(main.hwnd, to)
    if (!named.ok) {
      await d.chord(main.hwnd, 'escape')
      return notOpened(to)
    }
    await d.wait(NAME_SHOWN_MS)

    // Right before Enter: KakaoTalk must still show the main window (a chat window has a message box);
    // Discord's focus must still be the quick switcher and no message box.
    let stillSearching: boolean
    if (i.app === 'kakao') {
      const now = await d.front()
      stillSearching = now !== null && now.hwnd === main.hwnd
    } else {
      stillSearching = searching(i.app, p, await d.focus(main.hwnd), main.hwnd)
    }
    if (!stillSearching) {
      await d.chord(main.hwnd, 'escape')
      return notOpened(to)
    }
    // The only Enter of the flow: the search box is proven, the message is not typed yet.
    if (!(await d.chord(main.hwnd, 'enter'))) return notOpened(to)
  } catch {
    try {
      await d.chord(main.hwnd, 'escape')
    } catch {
      // nothing more to do
    }
    return notOpened(to)
  }

  // After Enter the room is open or not: a failure from here on shows the message to copy instead.
  const copyCard = (title: string): Presentation => ({
    kind: 'card',
    title,
    rows: [{ label: '글', value: message }],
    actions: [{ id: 'copy', label: '복사' }]
  })
  try {
    // Discord's room window is the main window: a title that matches before Enter proves nothing.
    // It counts when it changed, or when it was already the target and stays so after a wait.
    const before = first.title
    let room: ListenTarget | null = null
    for (let waited = 0; waited <= ROOM_WAIT_MS; waited += ROOM_POLL_MS) {
      let now = await d.front()
      if (now && sameExe(now.exe, p) && p.roomOpened(now.title, to)) {
        if (i.app === 'discord' && now.title === before) {
          await d.wait(SAME_TITLE_MS)
          now = await d.front()
          if (now && sameExe(now.exe, p) && now.title === before && p.roomOpened(now.title, to)) room = now
        } else room = now
        if (room) break
      }
      await d.wait(ROOM_POLL_MS)
    }
    if (!room) return copyCard(`'${to}' 방이 맞는지 몰라서 넣지 않았어요`)

    await d.wait(ROOM_FOCUS_MS)
    if (!isMessageFocus(i.app, p, await d.focus(room.hwnd), room.hwnd)) {
      return copyCard(`'${to}' 방의 입력칸을 못 찾아서 넣지 않았어요`)
    }
    const text = i.indirect ? cleanForTyping(await d.rewrite(message)) || message : message
    const typed = await d.type(room.hwnd, text)
    let result: TypeResult
    if (typed.ok) result = { ok: true, exe: room.exe }
    else if (typed.error === 'not front') result = { ok: false, reason: 'moved', text: '창이 바뀌어서 넣지 않았어요', typed: text }
    else if (typed.error === 'ime') result = { ok: false, reason: 'ime', text: '한글 입력기 상태를 정리하지 못해서 넣지 않았어요' }
    else result = { ok: false, reason: 'failed', text: '입력하지 못했어요' }
    if (result.ok) d.log({ op: 'chat', exe: room.exe, chars: [...text].length })
    return typeResultPresentation(result, to)
  } catch {
    return copyCard(`'${to}' 방에 넣지 못했어요`)
  }
}

/**
 * The main window among the app's windows, or null. With `oneMainWindow` (KakaoTalk) a second
 * window that passes `mainWindow` (a chat room named "카카오톡") means none: no key is pressed.
 */
export function pickMain(p: ChatProfile, wins: ListenTarget[]): ListenTarget | null {
  const mains = wins.filter((w) => w.title.trim() !== '' && p.mainWindow({ title: w.title, className: w.className }))
  if (p.oneMainWindow && mains.length !== 1) return null
  return mains[0] ?? null
}

/**
 * The focus is the search box. Discord also: no message box (its quick switcher and a room are
 * one window), the same test before the name and before Enter. KakaoTalk's isMessageBox is any
 * text box, its search box included, so the window check (topHwnd) does that work there.
 */
function searching(app: ChatIntent['app'], p: ChatProfile, f: FocusInfo, mainHwnd: number): boolean {
  return p.isSearchBox(f, mainHwnd) && (app === 'kakao' || !p.isMessageBox(f))
}

/** KakaoTalk: a text box. Discord: the box named "메시지 …". */
function isMessageFocus(app: ChatIntent['app'], p: ChatProfile, f: FocusInfo, roomHwnd: number): boolean {
  // KakaoTalk: the text box must be inside the room window itself
  return app === 'kakao' ? f.kind === 'edit' && f.topHwnd === roomHwnd : p.isMessageBox(f)
}
