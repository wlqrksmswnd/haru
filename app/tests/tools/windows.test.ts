import { describe, expect, test } from 'vitest'
import {
  createWindowTools,
  findWindows,
  layoutRects,
  pickDisplay,
  toDisplays,
  type Display,
  type Win
} from '../../src/main/tools/windows'
import type { HostReply, HostRequest } from '../../src/main/tools/desktopHost'

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const win = (hwnd: number, exe: string, title: string, pid = hwnd + 100, bounds = r(100, 100, 800, 600)): Win => ({
  hwnd,
  pid,
  exe,
  title,
  bounds
})

describe('findWindows', () => {
  const wins = [
    win(1, 'chrome', 'code review - Chrome'),
    win(2, 'Code', 'index.ts - Haru - Visual Studio Code'),
    win(3, 'powershell', 'Windows PowerShell'),
    win(4, 'slack', 'Slack')
  ]

  test('the exe table first: a Chrome tab titled "code" is not VS Code', () => {
    expect(findWindows('코드', wins).map((w) => w.hwnd)).toEqual([2])
    expect(findWindows('VS Code', wins).map((w) => w.hwnd)).toEqual([2])
    expect(findWindows('브이에스 코드', wins).map((w) => w.hwnd)).toEqual([2])
  })

  test('터미널: Windows Terminal, else PowerShell or cmd', () => {
    expect(findWindows('터미널', wins).map((w) => w.hwnd)).toEqual([3])
    expect(findWindows('터미널', [...wins, win(5, 'WindowsTerminal', 'Terminal')]).map((w) => w.hwnd)).toEqual([5])
  })

  test('not in the table: the shortcut target exe, then the title', () => {
    const more = [...wins, win(6, 'Figma', 'Untitled'), win(7, 'msedge', 'Figma docs - Edge')]
    expect(findWindows('피그마', more, 'Figma').map((w) => w.hwnd)).toEqual([6])
    expect(findWindows('figma', more).map((w) => w.hwnd)).toEqual([6]) // exe name said as is
    expect(findWindows('review', more).map((w) => w.hwnd)).toEqual([1])
    expect(findWindows('없는앱', more)).toEqual([])
  })
})

describe('displays', () => {
  test('toDisplays turns DIP work areas into physical pixels', () => {
    const ds = toDisplays(
      [{ id: 1, workArea: r(0, 0, 1280, 720), internal: true, scaleFactor: 1.5 }],
      (a) => r(a.x * 1.5, a.y * 1.5, a.width * 1.5, a.height * 1.5),
      1
    )
    expect(ds).toEqual([{ id: 1, workArea: r(0, 0, 1920, 1080), internal: true, primary: true }])
    expect(layoutRects(ds[0].workArea, ['left'])).toEqual([r(0, 0, 960, 1080)])
  })

  const laptop: Display = { id: 1, workArea: r(0, 0, 1920, 1080), internal: true, primary: false }
  const big: Display = { id: 2, workArea: r(1920, 0, 2560, 1400), internal: false, primary: true }
  const left: Display = { id: 3, workArea: r(-1280, 0, 1280, 1000), internal: false, primary: false }

  test('pickDisplay', () => {
    const all = [laptop, big, left]
    expect(pickDisplay('big', all, laptop)).toBe(big)
    expect(pickDisplay('laptop', all, big)).toBe(laptop)
    expect(pickDisplay('laptop', [big, left], left)).toBe(big) // no internal: the primary
    expect(pickDisplay('main', all, laptop)).toBe(big)
    expect(pickDisplay('other', all, laptop)).toBe(big)
    expect(pickDisplay('other', [laptop], laptop)).toBe(laptop)
    expect(pickDisplay('left', all, laptop)).toBe(left)
    expect(pickDisplay('right', all, laptop)).toBe(big)
    expect(pickDisplay('current', all, left)).toBe(left)
  })

  test('layoutRects', () => {
    const a = r(0, 0, 1920, 1080)
    expect(layoutRects(a, ['left', 'right'])).toEqual([r(0, 0, 960, 1080), r(960, 0, 960, 1080)])
    expect(layoutRects(a, ['top', 'bottom'])).toEqual([r(0, 0, 1920, 540), r(0, 540, 1920, 540)])
    expect(layoutRects(a, ['full'])).toEqual([a])
    expect(layoutRects(a, ['full', 'full', 'full'])).toEqual([r(0, 0, 640, 1080), r(640, 0, 640, 1080), r(1280, 0, 640, 1080)])
    expect(layoutRects(a, ['min', 'front'])).toEqual([null, null])
  })
})

describe('createWindowTools', () => {
  const screen: Display = { id: 1, workArea: r(0, 0, 1920, 1080), internal: true, primary: true }
  function tools(wins: Win[], reply: (q: HostRequest) => HostReply = () => ({ ok: true }), self: number[] = []) {
    const sent: HostRequest[] = []
    const t = createWindowTools({
      host: {
        request: async (q) => {
          sent.push(q)
          return reply(q)
        }
      },
      listWindows: async () => wins,
      displays: () => [screen],
      findShortcut: async () => null,
      selfPids: () => self
    })
    return { t, sent }
  }
  const chrome = win(1, 'chrome', 'Google - Chrome')
  const code = win(2, 'Code', 'Haru - Visual Studio Code')

  test('arrange moves each window and says where', async () => {
    const { t, sent } = tools([chrome, code])
    const o = await t.arrange([
      { app: '크롬', place: 'left', screen: 'current' },
      { app: 'VS Code', place: 'right', screen: 'current' }
    ])
    expect(sent).toEqual([
      { op: 'move', hwnd: 1, x: 0, y: 0, w: 960, h: 1080 },
      { op: 'move', hwnd: 2, x: 960, y: 0, w: 960, h: 1080 }
    ])
    expect(o).toEqual({ present: { kind: 'bubble', text: '크롬 왼쪽, VS Code 오른쪽으로 놓았어요' }, ok: true })
  })

  test('maximize, minimize and front use show', async () => {
    const { t, sent } = tools([chrome])
    expect(await t.arrange([{ app: '크롬', place: 'full', screen: 'current' }])).toMatchObject({
      present: { text: '크롬을 최대화했어요' }
    })
    expect(await t.arrange([{ app: '크롬', place: 'min', screen: 'current' }])).toMatchObject({
      present: { text: '크롬을 최소화했어요' }
    })
    expect(await t.arrange([{ app: '크롬', place: 'front', screen: 'current' }])).toMatchObject({
      present: { text: '크롬을 앞으로 가져왔어요' }
    })
    expect(sent).toEqual([
      { op: 'show', hwnd: 1, state: 'max' },
      { op: 'show', hwnd: 1, state: 'min' },
      { op: 'show', hwnd: 1, state: 'front' }
    ])
  })

  test('a name with no open window: miss, or one line after what was placed', async () => {
    const { t } = tools([chrome])
    expect(await t.arrange([{ app: '슬랙', place: 'left', screen: 'current' }])).toEqual({
      present: { kind: 'bubble', text: "열린 '슬랙' 창이 없어요" },
      miss: true
    })
    expect(
      await t.arrange([
        { app: '크롬', place: 'left', screen: 'current' },
        { app: '슬랙', place: 'right', screen: 'current' }
      ])
    ).toEqual({ present: { kind: 'bubble', text: "크롬 왼쪽으로 놓았어요 · 열린 '슬랙' 창이 없어요" }, ok: true })
  })

  test("Haru's own windows and untitled windows are never picked", async () => {
    const term = win(9, 'powershell', 'Windows PowerShell', 500)
    const untitled = win(10, 'powershell', '', 501)
    const { t, sent } = tools([term, untitled], undefined, [500])
    expect(await t.arrange([{ app: '터미널', place: 'left', screen: 'current' }])).toMatchObject({ miss: true })
    expect(await t.closeApp('터미널')).toMatchObject({ miss: true })
    expect(sent).toEqual([])
  })

  test('a helper error says so', async () => {
    const { t } = tools([chrome], () => ({ ok: false, error: 'timeout' }))
    expect(await t.arrange([{ app: '크롬', place: 'left', screen: 'current' }])).toEqual({
      present: { kind: 'bubble', text: '창을 다루지 못했어요' }
    })
    expect(await t.closeApp('크롬')).toEqual({ present: { kind: 'bubble', text: '창을 다루지 못했어요' } })
  })

  test('closeApp closes every window of the app', async () => {
    const slack2 = win(4, 'slack', 'Slack - huddle', 104)
    const { t, sent } = tools([chrome, win(3, 'slack', 'Slack'), slack2])
    expect(await t.closeApp('슬랙')).toEqual({ present: { kind: 'bubble', text: '슬랙을 껐어요' }, ok: true })
    expect(sent).toEqual([
      { op: 'close', hwnd: 3 },
      { op: 'close', hwnd: 4 }
    ])
    expect(await t.closeApp('노션')).toEqual({
      present: { kind: 'bubble', text: "열린 '노션' 창이 없어요" },
      miss: true
    })
  })

  // Review: "bookdam 꺼줘" (a learned "stop the bookdam server") closed the VS Code window titled
  // "… - bookdam - Visual Studio Code". Closing is not undone, so a title alone is a miss.
  test('closeApp never closes a window matched only by its title', async () => {
    const code = win(11, 'Code', 'DESIGN.md - bookdam - Visual Studio Code')
    const tab = win(12, 'chrome', 'bookdam – localhost:5173')
    const { t, sent } = tools([code, tab])
    expect(await t.closeApp('bookdam')).toMatchObject({ miss: true })
    expect(sent.filter((q) => q.op === 'close')).toEqual([])
    // placing by title still works: moving a window is undone by moving it back
    expect(await t.arrange([{ app: 'bookdam', place: 'left', screen: 'current' }])).toMatchObject({ ok: true })
  })

  test('a name not in the table goes through its shortcut target', async () => {
    const figma = win(6, 'Figma', 'Untitled')
    const sent: HostRequest[] = []
    const t = createWindowTools({
      host: {
        request: async (q) => {
          sent.push(q)
          return q.op === 'lnkTarget' ? { ok: true, target: 'C:\\Apps\\Figma\\Figma.exe' } : { ok: true }
        }
      },
      listWindows: async () => [figma],
      displays: () => [screen],
      findShortcut: async (n) => (n === '피그마' ? 'C:\\menu\\Figma.lnk' : null),
      selfPids: () => []
    })
    expect(await t.closeApp('피그마')).toMatchObject({ ok: true })
    expect(sent).toEqual([
      { op: 'lnkTarget', path: 'C:\\menu\\Figma.lnk' },
      { op: 'close', hwnd: 6 }
    ])
  })
})

describe('volume and media', () => {
  function tools(level = 30, muted = false, fail = false) {
    const sent: HostRequest[] = []
    let cur = level
    let mute = muted
    const t = createWindowTools({
      host: {
        request: async (q) => {
          sent.push(q)
          if (fail) return { ok: false, error: 'timeout' }
          if (q.op === 'setVolume') cur = q.level
          if (q.op === 'mute') mute = q.on
          return { ok: true, level: cur, muted: mute }
        }
      },
      listWindows: async () => [],
      displays: () => [],
      findShortcut: async () => null,
      selfPids: () => []
    })
    return { t, sent }
  }

  test('up reads the level and adds 10, stopping at 100', async () => {
    const a = tools(30)
    expect(await a.t.volume('up')).toEqual({ present: { kind: 'bubble', text: '볼륨 40%' }, ok: true })
    expect(a.sent).toEqual([{ op: 'volume' }, { op: 'setVolume', level: 40 }])
    const b = tools(95)
    expect(await b.t.volume('up')).toMatchObject({ present: { text: '볼륨 100%' } })
    const c = tools(5)
    expect(await c.t.volume('down')).toMatchObject({ present: { text: '볼륨 0%' } })
  })

  test('set, and a muted speaker is unmuted when the volume is raised or set', async () => {
    const a = tools(30, true)
    expect(await a.t.volume('set', 70)).toMatchObject({ present: { text: '볼륨 70%' } })
    expect(a.sent).toEqual([{ op: 'volume' }, { op: 'setVolume', level: 70 }, { op: 'mute', on: false }])
  })

  test('mute and unmute', async () => {
    const a = tools()
    expect(await a.t.volume('mute')).toMatchObject({ present: { text: '음소거했어요' } })
    expect(await a.t.volume('unmute')).toMatchObject({ present: { text: '음소거를 풀었어요' } })
    expect(a.sent).toEqual([{ op: 'mute', on: true }, { op: 'mute', on: false }])
  })

  test('media keys', async () => {
    const a = tools()
    expect(await a.t.media('next')).toEqual({ present: { kind: 'bubble', text: '다음 곡' }, ok: true })
    expect(await a.t.media('previous')).toMatchObject({ present: { text: '이전 곡' } })
    expect(await a.t.media('playPause')).toMatchObject({ present: { text: '재생/일시정지' } })
    expect(a.sent).toEqual([
      { op: 'key', vk: 0xb0 },
      { op: 'key', vk: 0xb1 },
      { op: 'key', vk: 0xb3 }
    ])
  })

  test('a helper error says so', async () => {
    const a = tools(30, false, true)
    expect(await a.t.volume('up')).toEqual({ present: { kind: 'bubble', text: '소리를 다루지 못했어요' } })
    expect(await a.t.media('next')).toEqual({ present: { kind: 'bubble', text: '소리를 다루지 못했어요' } })
  })
})
