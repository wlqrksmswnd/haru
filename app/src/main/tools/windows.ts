import path from 'node:path'
import type {
  MediaOp,
  Place,
  Placement,
  Presentation,
  ScreenWord,
  ToolOutcome,
  VolumeOp
} from '../commands/types'
import type { DesktopHost } from './desktopHost'

/**
 * Window tools (stage 3.5-2): arrange, maximize, minimize, bring forward and close app windows,
 * through the resident helper. All coordinates are physical pixels: get-windows reads them in
 * Electron's per-monitor-aware process, and the displays' DIP work areas are converted.
 */
export type Rect = { x: number; y: number; width: number; height: number }
export type Win = { hwnd: number; pid: number; exe: string; title: string; bounds: Rect }
export type Display = { id: number; workArea: Rect; internal: boolean; primary: boolean }

export type DesktopTools = {
  arrange(p: Placement[]): Promise<ToolOutcome>
  closeApp(app: string): Promise<ToolOutcome>
  /** The front window of a spoken app name, minimized or not (stage 3.5-7: "스포티파이에서 셔플 켜"); null when none. */
  windowFor(app: string): Promise<Win | null>
  volume(op: VolumeOp, level?: number): Promise<ToolOutcome>
  media(op: MediaOp): Promise<ToolOutcome>
}

/**
 * Spoken names → executable names (no extension), compared without spaces and case. A list is
 * tried in order: the first that has a window wins (터미널: Windows Terminal, else PowerShell…).
 */
export const WINDOW_EXES: Record<string, string[]> = {
  크롬: ['chrome'],
  엣지: ['msedge'],
  코드: ['Code'],
  vs코드: ['Code'],
  vscode: ['Code'],
  브이에스코드: ['Code'],
  visualstudiocode: ['Code'],
  터미널: ['WindowsTerminal', 'powershell', 'pwsh', 'cmd'],
  디코: ['Discord'],
  디스코드: ['Discord'],
  슬랙: ['slack'],
  스포티파이: ['Spotify'],
  탐색기: ['explorer'],
  메모장: ['notepad'],
  카톡: ['KakaoTalk'],
  카카오톡: ['KakaoTalk'],
  노션: ['Notion'],
  옵시디언: ['Obsidian']
}

const key = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
const exeKey = (s: string): string => key(path.parse(s).name || s)

/**
 * The windows a spoken name means, front first. The exe table and the shortcut's target come
 * before any title: "코드" must not pick a Chrome tab titled "code review".
 */
export function findWindows(name: string, wins: Win[], lnkExe?: string, byTitle = true): Win[] {
  const k = key(name)
  const table = WINDOW_EXES[k]
  if (table) {
    for (const exe of table) {
      const found = wins.filter((w) => exeKey(w.exe) === key(exe))
      if (found.length > 0) return found
    }
    return []
  }
  const byExe = (exe: string): Win[] => wins.filter((w) => exeKey(w.exe) === exeKey(exe))
  if (lnkExe) {
    const found = byExe(lnkExe)
    if (found.length > 0) return found
  }
  const same = byExe(k) // "figma", "notepad": the exe name said as is
  if (same.length > 0) return same
  if (!byTitle || k.length < 2) return []
  return wins.filter((w) => key(w.title).includes(k))
}

export function toDisplays(
  list: { id: number; workArea: Rect; internal: boolean; scaleFactor: number }[],
  dipToScreen: (r: Rect) => Rect,
  primaryId: number
): Display[] {
  return list.map((d) => ({
    id: d.id,
    workArea: dipToScreen(d.workArea),
    internal: d.internal,
    primary: d.id === primaryId
  }))
}

const area = (r: Rect): number => r.width * r.height

export function pickDisplay(word: ScreenWord, displays: Display[], current: Display): Display {
  if (displays.length === 0) return current
  switch (word) {
    case 'current':
      return current
    case 'big':
      return displays.reduce((a, b) => (area(b.workArea) > area(a.workArea) ? b : a))
    case 'laptop':
      return displays.find((d) => d.internal) ?? displays.find((d) => d.primary) ?? current
    case 'main':
      return displays.find((d) => d.primary) ?? current
    case 'other':
      return displays.find((d) => d.id !== current.id) ?? current
    case 'left':
      return displays.reduce((a, b) => (b.workArea.x < a.workArea.x ? b : a))
    case 'right':
      return displays.reduce((a, b) => (b.workArea.x > a.workArea.x ? b : a))
  }
}

/** The display holding the window's centre, else the nearest one. */
function displayOf(w: Win, displays: Display[]): Display {
  const cx = w.bounds.x + w.bounds.width / 2
  const cy = w.bounds.y + w.bounds.height / 2
  const dist = (d: Display): number => {
    const r = d.workArea
    const dx = Math.max(r.x - cx, 0, cx - (r.x + r.width))
    const dy = Math.max(r.y - cy, 0, cy - (r.y + r.height))
    return dx * dx + dy * dy
  }
  return displays.reduce((a, b) => (dist(b) < dist(a) ? b : a))
}

/** Rects for the places on one screen; several `full` share its width side by side. */
export function layoutRects(a: Rect, places: Place[]): (Rect | null)[] {
  const fulls = places.filter((p) => p === 'full').length
  let nthFull = 0
  const halfW = Math.floor(a.width / 2)
  const halfH = Math.floor(a.height / 2)
  return places.map((p) => {
    switch (p) {
      case 'left':
        return { x: a.x, y: a.y, width: halfW, height: a.height }
      case 'right':
        return { x: a.x + halfW, y: a.y, width: a.width - halfW, height: a.height }
      case 'top':
        return { x: a.x, y: a.y, width: a.width, height: halfH }
      case 'bottom':
        return { x: a.x, y: a.y + halfH, width: a.width, height: a.height - halfH }
      case 'full': {
        if (fulls <= 1) return { ...a }
        const i = nthFull++
        const x0 = a.x + Math.floor((a.width * i) / fulls)
        const x1 = a.x + Math.floor((a.width * (i + 1)) / fulls)
        return { x: x0, y: a.y, width: x1 - x0, height: a.height }
      }
      default:
        return null
    }
  })
}

// --- tools ---

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })

function batchim(word: string): { has: boolean; rieul: boolean } | null {
  const c = word.trim().slice(-1).charCodeAt(0)
  if (!(c >= 0xac00 && c <= 0xd7a3)) return null
  const jong = (c - 0xac00) % 28
  return { has: jong !== 0, rieul: jong === 8 }
}
const eul = (w: string): string => {
  const b = batchim(w)
  return b ? (b.has ? '을' : '를') : '을(를)'
}
const euro = (w: string): string => {
  const b = batchim(w)
  return b ? (b.has && !b.rieul ? '으로' : '로') : '(으)로'
}

const SCREEN_LABEL: Record<ScreenWord, string> = {
  current: '',
  big: '큰 화면',
  laptop: '노트북 화면',
  main: '메인 화면',
  other: '다른 화면',
  left: '왼쪽 화면',
  right: '오른쪽 화면'
}
const PLACE_LABEL: Record<Place, string> = {
  left: '왼쪽',
  right: '오른쪽',
  top: '위쪽',
  bottom: '아래쪽',
  full: '전체',
  min: '최소화',
  front: '앞'
}

function placedText(done: Placement[]): string {
  if (done.length === 1 && done[0].screen === 'current') {
    const { app, place } = done[0]
    if (place === 'full') return `${app}${eul(app)} 최대화했어요`
    if (place === 'min') return `${app}${eul(app)} 최소화했어요`
    if (place === 'front') return `${app}${eul(app)} 앞으로 가져왔어요`
  }
  const items = done.map((p) => [p.app, SCREEN_LABEL[p.screen], PLACE_LABEL[p.place]].filter((s) => s).join(' '))
  const last = items[items.length - 1]
  return `${items.join(', ')}${euro(last)} 놓았어요`
}

const missText = (names: string[]): string => `열린 ${names.map((n) => `'${n}'`).join(', ')} 창이 없어요`
const FAILED = '창을 다루지 못했어요'
/** One "올려"/"줄여" moves the volume this many points. */
export const VOLUME_STEP = 10
/** Virtual-key codes of the media keys. */
const MEDIA_KEYS: Record<MediaOp, number> = { playPause: 0xb3, next: 0xb0, previous: 0xb1 }
const MEDIA_TEXT: Record<MediaOp, string> = { playPause: '재생/일시정지', next: '다음 곡', previous: '이전 곡' }
const soundFailed = (error: string): ToolOutcome => {
  console.error('[haru] sound helper:', error)
  return { present: bubble('소리를 다루지 못했어요') }
}

export function createWindowTools(deps: {
  host: Pick<DesktopHost, 'request'>
  listWindows: () => Promise<Win[]>
  displays: () => Display[]
  /** The Start Menu shortcut for a spoken name (its .lnk path), or null. */
  findShortcut: (name: string) => Promise<string | null>
  /** Haru, its Electron children, the helper and Haru's dev servers: never moved or closed. */
  selfPids: () => number[]
}): DesktopTools {
  const { host } = deps

  /** Windows the user can mean: titled, and not Haru's own. */
  const userWindows = async (): Promise<Win[]> => {
    const self = new Set(deps.selfPids())
    return (await deps.listWindows()).filter((w) => w.title.trim() !== '' && !self.has(w.pid))
  }

  /**
   * Windows for a name; the shortcut is only looked up when the table has no entry. `byTitle`
   * false for closing: a title that mentions the name ("… - bookdam - Visual Studio Code") is a
   * miss, so the learned phrase or the AI reads the sentence next.
   */
  const windowsFor = async (name: string, wins: Win[], byTitle = true): Promise<Win[]> => {
    const direct = findWindows(name, wins, undefined, byTitle)
    if (direct.length > 0 || WINDOW_EXES[key(name)]) return direct
    const lnk = await deps.findShortcut(name)
    if (!lnk) return direct
    const r = await host.request({ op: 'lnkTarget', path: lnk })
    return r.ok && r.target ? findWindows(name, wins, r.target, byTitle) : direct
  }

  const arrange = async (placements: Placement[]): Promise<ToolOutcome> => {
    const wins = await userWindows()
    const displays = deps.displays()
    const missing: string[] = []
    // Each name's front window and its target screen
    const targets: { p: Placement; w: Win; screen: Display | null }[] = []
    for (const p of placements) {
      const w = (await windowsFor(p.app, wins))[0]
      if (!w) {
        missing.push(p.app)
        continue
      }
      const cur = displays.length > 0 ? displayOf(w, displays) : null
      targets.push({ p, w, screen: cur ? pickDisplay(p.screen, displays, cur) : null })
    }
    if (targets.length === 0) return { present: bubble(missText(missing)), miss: true }
    // Places on the same screen are laid out together ("크롬, 터미널, 코드 노트북 화면에")
    const rects = new Map<(typeof targets)[number], Rect | null>()
    for (const d of new Set(targets.map((t) => t.screen))) {
      const same = targets.filter((t) => t.screen === d)
      const laid = d ? layoutRects(d.workArea, same.map((t) => t.p.place)) : same.map(() => null)
      same.forEach((t, i) => rects.set(t, laid[i]))
    }
    const fullsOn = (d: Display | null): number =>
      targets.filter((t) => t.screen === d && t.p.place === 'full').length
    for (const t of targets) {
      const { p, w } = t
      const rect = rects.get(t) ?? null
      let reply
      if (p.place === 'min' || p.place === 'front') {
        reply = await host.request({ op: 'show', hwnd: w.hwnd, state: p.place })
      } else if (p.place === 'full' && fullsOn(t.screen) === 1) {
        // One window filling a screen: maximize there (moved first when it is another screen)
        if (p.screen !== 'current' && rect) {
          reply = await host.request({ op: 'move', hwnd: w.hwnd, x: rect.x, y: rect.y, w: rect.width, h: rect.height })
          if (!reply.ok) return { present: bubble(FAILED) }
        }
        reply = await host.request({ op: 'show', hwnd: w.hwnd, state: 'max' })
      } else if (rect) {
        reply = await host.request({ op: 'move', hwnd: w.hwnd, x: rect.x, y: rect.y, w: rect.width, h: rect.height })
      } else {
        return { present: bubble(FAILED) } // no display known
      }
      if (!reply.ok) {
        console.error('[haru] window helper:', reply.error)
        return { present: bubble(FAILED) }
      }
    }
    const text = placedText(targets.map((t) => t.p))
    return { present: bubble(missing.length > 0 ? `${text} · ${missText(missing)}` : text), ok: true }
  }

  const closeApp = async (app: string): Promise<ToolOutcome> => {
    const wins = await windowsFor(app, await userWindows(), false)
    if (wins.length === 0) return { present: bubble(missText([app])), miss: true }
    for (const w of wins) {
      const r = await host.request({ op: 'close', hwnd: w.hwnd })
      if (!r.ok) {
        console.error('[haru] window helper:', r.error)
        return { present: bubble(FAILED) }
      }
    }
    return { present: bubble(`${app}${eul(app)} 껐어요`), ok: true }
  }

  const windowFor = async (app: string): Promise<Win | null> =>
    (await windowsFor(app, await userWindows()))[0] ?? null

  const volume = async (op: VolumeOp, level?: number): Promise<ToolOutcome> => {
    const said = (text: string): ToolOutcome => ({ present: bubble(text), ok: true })
    if (op === 'mute' || op === 'unmute') {
      const r = await host.request({ op: 'mute', on: op === 'mute' })
      if (!r.ok) return soundFailed(r.error)
      return said(op === 'mute' ? '음소거했어요' : '음소거를 풀었어요')
    }
    const now = await host.request({ op: 'volume' })
    if (!now.ok || now.level === undefined) return soundFailed(now.ok ? 'no level' : now.error)
    const want =
      op === 'set' ? (level ?? now.level) : now.level + (op === 'up' ? VOLUME_STEP : -VOLUME_STEP)
    const target = Math.max(0, Math.min(100, Math.round(want)))
    const r = await host.request({ op: 'setVolume', level: target })
    if (!r.ok) return soundFailed(r.error)
    // Raising or setting the volume of a muted speaker means to hear it
    if (now.muted && op !== 'down') {
      const m = await host.request({ op: 'mute', on: false })
      if (!m.ok) return soundFailed(m.error)
    }
    return said(`볼륨 ${r.level ?? target}%`)
  }

  const media = async (op: MediaOp): Promise<ToolOutcome> => {
    const r = await host.request({ op: 'key', vk: MEDIA_KEYS[op] })
    if (!r.ok) return soundFailed(r.error)
    return { present: bubble(MEDIA_TEXT[op]), ok: true }
  }

  return { arrange, closeApp, windowFor, volume, media }
}
