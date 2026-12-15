import { expect, test } from 'vitest'
import { exeName, isFullscreen, isGame, type GameLists, type WindowInfo } from '../../src/main/game/detect'

const display = { x: 0, y: 0, width: 1920, height: 1080 }
const win = (over: Partial<WindowInfo> = {}): WindowInfo => ({
  path: 'C:\\Program Files\\Tool\\tool.exe',
  pid: 42,
  bounds: { x: 100, y: 100, width: 800, height: 600 },
  display,
  ...over
})
const lists = (over: Partial<GameLists> = {}): GameLists => ({
  include: [],
  exclude: [],
  gameBar: new Set(),
  ...over
})

test('exeName: lowercase file name without extension', () => {
  expect(exeName('C:\\Games\\Elden Ring\\eldenring.EXE')).toBe('eldenring')
  expect(exeName('')).toBe('')
})

test('no window is no game', () => {
  expect(isGame(null, lists())).toBe(false)
})

test('Steam library folder', () => {
  const w = win({ path: 'D:\\SteamLibrary\\steamapps\\common\\Hades\\Hades.exe' })
  expect(isGame(w, lists())).toBe(true)
})

test('Game Bar list (path, any case)', () => {
  const w = win({ path: 'C:\\Riot Games\\VALORANT\\live\\VALORANT.exe' })
  expect(isGame(w, lists())).toBe(false)
  expect(isGame(w, lists({ gameBar: new Set(['c:\\riot games\\valorant\\live\\valorant.exe']) }))).toBe(true)
})

test('full screen counts unless it is a work app or Haru', () => {
  const full = { bounds: { ...display } }
  expect(isGame(win(full), lists())).toBe(true)
  expect(isGame(win({ ...full, bounds: { x: 1, y: 0, width: 1919, height: 1081 } }), lists())).toBe(true)
  // A maximized window reports its invisible 8px frame: not full screen (Discord, Steam client…)
  expect(isGame(win({ ...full, bounds: { x: -8, y: -8, width: 1936, height: 1096 } }), lists())).toBe(false)
  expect(isGame(win({ ...full, path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }), lists())).toBe(false)
  expect(isGame(win({ ...full, path: 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe' }), lists())).toBe(false)
  expect(isGame(win({ ...full, path: 'C:\\Program Files\\Haru\\Haru.exe' }), lists())).toBe(false)
  expect(isGame(win({ ...full, path: '' }), lists())).toBe(false)
})

test('a full-screen window on another monitor is measured against that monitor', () => {
  const second = { x: 1920, y: 0, width: 2560, height: 1440 }
  expect(isGame(win({ display: second, bounds: { ...second } }), lists())).toBe(true)
  expect(isGame(win({ display: second, bounds: { ...display } }), lists())).toBe(false)
})

test('what the user said wins: exclude over everything, include without other signs', () => {
  const steam = win({ path: 'D:\\SteamLibrary\\steamapps\\common\\Wallpaper Engine\\wallpaper64.exe' })
  expect(isGame(steam, lists({ exclude: ['wallpaper64'] }))).toBe(false)
  expect(isGame(win(), lists({ include: ['tool'] }))).toBe(true)
  expect(isGame(win(), lists({ include: ['tool'], exclude: ['tool'] }))).toBe(false)
})

test('full screen: video and presentations count, editors, the desktop and Haru do not', () => {
  const full = (exe: string): WindowInfo => win({ path: `C:\\x\\${exe}`, bounds: { ...display } })
  for (const exe of ['chrome.exe', 'POWERPNT.EXE', 'vlc.exe', 'game.exe']) expect(isFullscreen(full(exe)), exe).toBe(true)
  for (const exe of ['Code.exe', 'explorer.exe', 'WindowsTerminal.exe', 'electron.exe', 'Haru.exe', 'LockApp.exe'])
    expect(isFullscreen(full(exe)), exe).toBe(false)
  expect(isFullscreen(win({ path: 'C:\\x\\chrome.exe' }))).toBe(false)
  expect(isFullscreen(win({ path: '', bounds: { ...display } }))).toBe(false)
  expect(isFullscreen(null)).toBe(false)
})
