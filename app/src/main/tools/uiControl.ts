import path from 'node:path'
import type { ActionId, CardRow, Intent, Presentation, ToolOutcome } from '../commands/types'
import { romanize } from '../commands/fuzzyName'
import { askOrRun } from '../safety/policy'
import type { ListenTarget, UiControl } from './uiTypes'

/**
 * Pressing a named button or toggle with UI Automation, without the mouse (stage 3.5-7):
 * "스포티파이에서 셔플 켜", "저장 버튼 눌러줘". Every OS call comes in through PressDeps.
 */
export type PressIntent = Extract<Intent, { kind: 'pressControl' }>
export type PressAction = PressIntent['action']
/** `toggle`: the control's toggle state after the press, when it has one (the helper says). */
export type PressResult = { ok: true; toggle?: 'on' | 'off' } | { ok: false; error: string }

export type PressDeps = {
  /** The app's window (minimized is fine) or, with no app, the one listening started in. */
  windowFor(app: string | null): Promise<ListenTarget | null>
  list(hwnd: number): Promise<UiControl[]>
  press(hwnd: number, id: string, action: PressAction): Promise<PressResult>
  /** The AI picks one of several names (0-based) or says null. */
  pick(spoken: string, names: string[]): Promise<number | null>
  safeMode(): boolean
  /** The kind, the program, the button name and whether the press went: never anything typed. */
  log(e: { op: 'press'; exe: string; control: string; result: 'ok' | 'fail' }): void
  /** The window in front now; null when the helper could not say. */
  front(): Promise<ListenTarget | null>
  bringFront(hwnd: number): Promise<void>
}

/** Only this many names go to the AI, each cut to this many characters. */
export const MAX_PICK_NAMES = 80
/** A card of candidates lists this many. */
const MAX_CANDIDATES = 5

/** Names that send a message or spend money: never pressed, whatever the safe mode says. */
const BLOCK_BUTTON =
  /보내기|보내|전송|게시|결제|구매|주문|(?<![a-z])(?:send|post|pay|payment|buy|checkout|purchase)(?![a-z])|submit\s*order/i
/** Names that remove something: asked first. */
const DELETE_BUTTON = /삭제|지우기|지워|제거|휴지통|(?<![a-z])(?:delete|remove|trash|erase)(?![a-z])/i
const SUBMIT_BUTTON = /제출|(?<![a-z])submit(?![a-z])/i
/** Chat apps: a press there can send, so none is made (Discord's test builds too). */
const CHAT_EXES = new Set(['kakaotalk', 'discord', 'discordptb', 'discordcanary'])

const exeName = (exe: string): string => path.win32.parse(exe).name.toLowerCase()
export const isChatApp = (exe: string): boolean => CHAT_EXES.has(exeName(exe))

export function buttonSafety(name: string, exe: string): 'block' | 'delete' | 'ask' | 'ok' {
  if (isChatApp(exe) || BLOCK_BUTTON.test(name)) return 'block'
  if (DELETE_BUTTON.test(name)) return 'delete'
  if (SUBMIT_BUTTON.test(name)) return 'ask'
  return 'ok'
}

/** Spoken name → the names a program may use for the same thing (English, lower case). */
export const CONTROL_SYNONYMS: [string, string[]][] = [
  ['셔플', ['shuffle']],
  ['반복', ['repeat', 'loop']],
  ['재생', ['play']],
  ['일시정지', ['pause']],
  ['다음', ['next', 'skip']],
  ['이전', ['previous', 'prev']],
  ['좋아요', ['like', 'favorite']],
  ['저장', ['save']],
  ['새로고침', ['refresh', 'reload']],
  ['닫기', ['close']],
  ['열기', ['open']],
  ['취소', ['cancel']],
  ['확인', ['ok', 'confirm']],
  ['설정', ['settings', 'options', 'preferences']],
  ['검색', ['search', 'find']],
  ['음소거', ['mute']],
  ['볼륨', ['volume']],
  ['뒤로', ['back']],
  ['앞으로', ['forward']],
  ['홈', ['home']],
  ['추가', ['add']],
  ['복사', ['copy']],
  ['붙여넣기', ['paste']],
  ['적용', ['apply']],
  ['다운로드', ['download']],
  ['새탭', ['new tab']],
  ['최소화', ['minimize']],
  ['최대화', ['maximize', 'restore']],
  ['북마크', ['bookmark']],
  ['즐겨찾기', ['bookmark', 'favorite', 'favorites']]
]

const key = (s: string): string => s.toLowerCase().replace(/\s+/g, '')
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== '')

function hasSynonym(name: string, alt: string): boolean {
  if (/[가-힣]/.test(alt)) return key(name).includes(key(alt))
  if (alt.includes(' ')) return name.toLowerCase().replace(/\s+/g, ' ').includes(alt)
  return words(name).includes(alt) // "like" is no "dislike"
}

/**
 * The controls a spoken name means: the same name (spaces and case aside), then a name that holds
 * it, then romanized, then the synonym table. The first step that finds any stops.
 */
export function matchControls(spoken: string, controls: UiControl[]): UiControl[] {
  const k = key(spoken)
  if (k === '') return []
  const same = controls.filter((c) => key(c.name) === k)
  if (same.length > 0) return same
  const holds = controls.filter((c) => key(c.name).includes(k))
  if (holds.length > 0) return holds
  const rk = romanize(spoken)
  if (rk.length >= 3) {
    const roman = controls.filter((c) => romanize(c.name).includes(rk))
    if (roman.length > 0) return roman
  }
  const alts = new Set<string>()
  for (const [ko, ens] of CONTROL_SYNONYMS) {
    if (key(ko) === k || ens.includes(k)) {
      alts.add(ko)
      ens.forEach((e) => alts.add(e))
    }
  }
  return controls.filter((c) => [...alts].some((a) => hasSynonym(c.name, a)))
}

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const said = (text: string, ok = false): ToolOutcome => ({ present: bubble(text), ...(ok ? { ok: true as const } : {}) })

const BLOCKED = '보내기·결제 버튼은 직접 눌러 주세요'
const CHAT_BLOCKED = '카톡·디스코드 버튼은 직접 눌러 주세요'
const NOT_PRESSABLE = '누를 수 없는 버튼이에요'
const ALREADY = { on: '이미 켜져 있어요', off: '이미 꺼져 있어요' }

const failText = (error: string): string => {
  if (error === 'no pattern') return NOT_PRESSABLE
  if (error === 'gone') return '버튼이 사라졌어요'
  if (error === 'timeout') return '버튼이 응답하지 않아요'
  return '버튼을 누르지 못했어요'
}

const doneText = (name: string, action: PressAction): string =>
  `'${name}' ${action === 'on' ? '켰어요' : action === 'off' ? '껐어요' : '눌렀어요'}`

/** 을/를 after the name; a name not ending in Hangul gets "을(를)". */
function eul(name: string): string {
  const ch = name.trim().slice(-1)
  const code = ch ? ch.charCodeAt(0) : 0
  if (code < 0xac00 || code > 0xd7a3) return '을(를)'
  return (code - 0xac00) % 28 !== 0 ? '을' : '를'
}

/** Pressed, but the toggle the helper reports is not what was asked (final review). */
const stillText = (name: string, state: 'on' | 'off'): string =>
  `'${name}'${eul(name)} 눌렀는데 아직 ${state === 'on' ? '켜져' : '꺼져'} 있어요`

export async function pressFor(d: PressDeps, i: PressIntent): Promise<ToolOutcome> {
  const win = await d.windowFor(i.app)
  if (!win) return said(i.app ? `'${i.app}' 창을 못 찾았어요` : '버튼을 누를 창이 없어요')
  if (isChatApp(win.exe)) return said(CHAT_BLOCKED)
  if (win.elevated) return said('관리자 권한 창이라 누를 수 없어요')
  if (BLOCK_BUTTON.test(i.control)) return said(BLOCKED)

  let controls = await d.list(win.hwnd)
  let hits = matchControls(i.control, controls)
  if (hits.length === 0) {
    // Chromium (Edge, Spotify, Discord) answers its first UI Automation question with the
    // frame's buttons only (최소화·최대화·닫기) and builds the page's tree for the next one
    controls = await d.list(win.hwnd)
    hits = matchControls(i.control, controls)
  }
  if (hits.length === 0 && i.app) {
    // A Chromium window in the background may show its page only after it has been in front
    // once: look again there, then give the window the user was in back
    const before = await d.front()
    await d.bringFront(win.hwnd)
    controls = await d.list(win.hwnd)
    hits = matchControls(i.control, controls)
    if (before && before.hwnd !== win.hwnd) await d.bringFront(before.hwnd)
  }

  const missing = (): ToolOutcome => ({ ...said(`'${i.control}' 버튼을 못 찾았어요`), miss: true })

  const press = (ctl: UiControl): Promise<ToolOutcome> => pressOne(d, win, i.action, ctl)

  if (hits.length === 1) return press(hits[0])
  if (controls.length === 0) return missing()
  // Several, or none: the AI may choose among the names (only names leave this PC)
  const pool = (hits.length > 1 ? hits : controls).slice(0, MAX_PICK_NAMES)
  const picked = await d.pick(i.control, pool.map((c) => c.name))
  if (picked !== null && pool[picked]) {
    // The rules matched no name at all: the AI's pick is asked first, by its own name (deferred ⑮)
    return hits.length === 0 ? askPicked(d, win, i.action, pool[picked]) : press(pool[picked])
  }
  if (hits.length === 0) return missing()
  const shown = hits.slice(0, MAX_CANDIDATES)
  const rows: CardRow[] = shown.map((c, n) => ({ label: String(n + 1), value: c.name }))
  const actions: { id: ActionId; label: string }[] = shown.map((_, n) => ({ id: `pick:${n}` as const, label: `${n + 1}번` }))
  const choices = shown.map((c) => () => press(c))
  return {
    confirm: {
      prompt: { kind: 'card', title: `'${i.control}' 버튼이 여럿이에요`, rows, actions },
      run: choices[0],
      choices
    }
  }
}

const pressCard = (win: ListenTarget, ctl: UiControl): Presentation => ({
  kind: 'card',
  title: `'${ctl.name}' 버튼을 누를까요?`,
  rows: [{ label: '앱', value: path.win32.parse(win.exe).name || win.exe }],
  actions: [
    { id: 'yes', label: '누르기' },
    { id: 'no', label: '취소' }
  ]
})

/** Before any press: a blocked name, or a toggle already in the asked state. Null: go on. */
function beforePress(win: ListenTarget, action: PressAction, ctl: UiControl): ToolOutcome | null {
  if (buttonSafety(ctl.name, win.exe) === 'block') return said(BLOCKED)
  if ((action === 'on' || action === 'off') && ctl.toggle === action) return said(ALREADY[action], true)
  return null
}

/** The press itself, its log line with the real result, and the user's window given back. */
async function doPress(d: PressDeps, win: ListenTarget, action: PressAction, ctl: UiControl): Promise<ToolOutcome> {
  const before = await d.front()
  const r = await d.press(win.hwnd, ctl.id, action)
  d.log({ op: 'press', exe: win.exe, control: ctl.name, result: r.ok ? 'ok' : 'fail' })
  // Invoke and Toggle may bring the window forward and focus the button: give the user's window back
  const now = await d.front()
  if (before && now && now.hwnd !== before.hwnd) await d.bringFront(before.hwnd)
  if (!r.ok) return said(failText(r.error))
  // on/off: the toggle after the press must be the one asked for
  if ((action === 'on' || action === 'off') && r.toggle !== undefined && r.toggle !== action) {
    return said(stillText(ctl.name, r.toggle))
  }
  return said(doneText(ctl.name, action), true)
}

/** One resolved control: the safety check, the toggle check, then the press. */
async function pressOne(d: PressDeps, win: ListenTarget, action: PressAction, ctl: UiControl): Promise<ToolOutcome> {
  const stop = beforePress(win, action, ctl)
  if (stop) return stop
  const safety = buttonSafety(ctl.name, win.exe)
  const run = (): Promise<ToolOutcome> => doPress(d, win, action, ctl)
  if (safety === 'ok') return run()
  return askOrRun(safety === 'delete' ? 'delete' : 'pressButton', d.safeMode(), pressCard(win, ctl), run)
}

/** The AI picked a name the rules did not match: always asked first, whatever the safe mode. */
function askPicked(d: PressDeps, win: ListenTarget, action: PressAction, ctl: UiControl): ToolOutcome {
  const stop = beforePress(win, action, ctl)
  if (stop) return stop
  return { confirm: { prompt: pressCard(win, ctl), run: () => doPress(d, win, action, ctl) } }
}
