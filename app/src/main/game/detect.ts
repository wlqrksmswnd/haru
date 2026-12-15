/** Is the window in front a game? Signals from the design (settings design 5.4). */

export type Box = { x: number; y: number; width: number; height: number }
/** The front window: its program's full path and process id, its bounds and its monitor's. */
export type WindowInfo = { path: string; pid: number; bounds: Box; display: Box }
/**
 * include/exclude: exe names the user said are / are not games ("이것도 게임이야").
 * gameBar: full paths (lowercase) Windows Game Bar recognised as games.
 */
export type GameLists = { include: string[]; exclude: string[]; gameBar: Set<string> }

/**
 * Programs that are often full screen without being games (browsers playing video, editors,
 * players, presentations), and Haru itself (electron.exe in development).
 */
export const WORK_APPS = new Set([
  'chrome',
  'msedge',
  'firefox',
  'whale',
  'opera',
  'brave',
  'code',
  'cursor',
  'explorer',
  'vlc',
  'potplayermini64',
  'potplayermini',
  'mpc-hc64',
  'wmplayer',
  'microsoft.media.player',
  'powerpnt',
  'winword',
  'excel',
  'acrord32',
  'acrobat',
  'windowsterminal',
  'notepad',
  'claude',
  'electron',
  'haru',
  'applicationframehost',
  'searchhost',
  'shellexperiencehost',
  'lockapp'
])

/** "C:\\Games\\X\\Game.EXE" → "game". */
export function exeName(p: string): string {
  const base = p.split(/[\\/]/).pop() ?? ''
  return base.replace(/\.exe$/i, '').toLowerCase()
}

/** Pixels a full-screen window may be off from its monitor (rounding of scaled displays). */
const EDGE_PX = 2

/**
 * The window sits exactly on its monitor. A maximized window does not: Windows reports its
 * invisible resize frame (about 8px outside every edge), so overshooting does not count.
 */
function coversDisplay(b: Box, d: Box): boolean {
  const near = (a: number, c: number): boolean => Math.abs(a - c) <= EDGE_PX
  return (
    near(b.x, d.x) &&
    near(b.y, d.y) &&
    near(b.x + b.width, d.x + d.width) &&
    near(b.y + b.height, d.y + d.height)
  )
}

/** Full screen without being watched or played: the desktop, editors, the lock screen, Haru. */
const NOT_WATCHED = new Set([
  'explorer',
  'code',
  'cursor',
  'windowsterminal',
  'notepad',
  'claude',
  'electron',
  'haru',
  'applicationframehost',
  'searchhost',
  'shellexperiencehost',
  'lockapp'
])

/** A video, a presentation or a game fills the screen: notices nobody asked for wait (UI design 5.4). */
export function isFullscreen(w: WindowInfo | null): boolean {
  return w !== null && w.path !== '' && coversDisplay(w.bounds, w.display) && !NOT_WATCHED.has(exeName(w.path))
}

export function isGame(w: WindowInfo | null, lists: GameLists): boolean {
  if (!w || !w.path) return false
  const exe = exeName(w.path)
  if (lists.exclude.includes(exe)) return false
  if (lists.include.includes(exe)) return true
  const p = w.path.toLowerCase()
  if (p.includes('\\steamapps\\common\\')) return true
  if (lists.gameBar.has(p)) return true
  return coversDisplay(w.bounds, w.display) && !WORK_APPS.has(exe)
}
