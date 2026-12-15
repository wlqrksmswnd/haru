import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { is } from '@electron-toolkit/utils'
import {
  CHAR_SIZE,
  characterPos,
  defaultCharacterPos,
  overlayLayout,
  type OverlayLayout,
  type Point,
  type Side
} from './overlay'

/** Layout for a saved character position, or the default corner if there is none. */
export function initialLayout(saved: Point | null, size = CHAR_SIZE): OverlayLayout {
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    return overlayLayout(saved, workAreaAt(saved, size), size)
  }
  const work = screen.getPrimaryDisplay().workArea
  return overlayLayout(defaultCharacterPos(work, size), work, size)
}

/** Work area of the display the character's centre is on (or nearest to). */
export function workAreaAt(pos: Point, size: number): Electron.Rectangle {
  const centre = { x: Math.round(pos.x + size / 2), y: Math.round(pos.y + size / 2) }
  return screen.getDisplayNearestPoint(centre).workArea
}

/** Transparent, always-on-top pet window that never takes focus and lets clicks pass through. */
export function createOverlayWindow(layout: OverlayLayout): BrowserWindow {
  const win = new BrowserWindow({
    ...layout.bounds,
    title: 'Haru',
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setIgnoreMouseEvents(true, { forward: true })
  win.once('ready-to-show', () => win.showInactive())

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

const FRAME_MS = 16
/** A drag that never reports its end (e.g. a lost pointerup) stops by itself. */
const MAX_DRAG_MS = 120_000

/**
 * Moves the overlay with the mouse while the character is dragged. The window follows the
 * cursor as is; on release the character is kept on screen and the heard line is re-aimed
 * (see overlayLayout), then the new position is reported for saving.
 *
 * While the sheet is open the character may stand aside: that place is never saved, and a drag
 * from there makes wherever it is dropped the new home.
 */
export class OverlayMover {
  private timer: NodeJS.Timeout | null = null
  private startedAt = 0
  /** Where the character stands while the sheet would cover its home; null: at home. */
  private besideSheet: OverlayLayout | null = null

  constructor(
    private readonly win: BrowserWindow,
    private layout: OverlayLayout,
    private readonly onSide: (side: Side) => void,
    private readonly onSettled: (character: Point) => void,
    private size = CHAR_SIZE
  ) {}

  get side(): Side {
    return this.shown.side
  }

  /** The saved place, also while the character stands aside. */
  get home(): Point {
    return this.layout.character
  }

  private get shown(): OverlayLayout {
    return this.besideSheet ?? this.layout
  }

  /** Steps aside for the sheet, or back home (null). Not saved, and not during a drag. */
  aside(p: Point | null): void {
    if (this.timer || this.win.isDestroyed()) return
    const next = p ? overlayLayout(p, workAreaAt(p, this.size), this.size) : null
    const at = (next ?? this.layout).bounds
    if (at.x === this.shown.bounds.x && at.y === this.shown.bounds.y) return
    this.besideSheet = next
    this.win.setBounds(at)
    this.onSide(this.side)
  }

  /**
   * A new character size: the character keeps its top-left (pulled back inside the work area
   * if it no longer fits) and the panels are re-aimed.
   */
  resize(size: number): void {
    this.size = size
    this.settle(this.layout.character)
  }

  start(): void {
    if (this.timer || this.win.isDestroyed()) return
    const cursor0 = screen.getCursorScreenPoint()
    const [x0, y0] = this.win.getPosition()
    const { width, height } = this.shown.bounds
    this.startedAt = Date.now()
    this.timer = setInterval(() => {
      if (this.win.isDestroyed() || Date.now() - this.startedAt > MAX_DRAG_MS) return this.end()
      const c = screen.getCursorScreenPoint()
      // setBounds (not setPosition) keeps the size fixed across monitors with different scaling.
      this.win.setBounds({ x: x0 + c.x - cursor0.x, y: y0 + c.y - cursor0.y, width, height })
    }, FRAME_MS)
  }

  end(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
    if (this.win.isDestroyed()) return
    const [x, y] = this.win.getPosition()
    this.settle(characterPos({ x, y }, this.shown.side, this.size))
  }

  private settle(pos: Point): void {
    if (this.timer || this.win.isDestroyed()) return
    this.besideSheet = null
    this.layout = overlayLayout(pos, workAreaAt(pos, this.size), this.size)
    this.win.setBounds(this.layout.bounds)
    this.onSide(this.layout.side)
    this.onSettled(this.layout.character)
  }
}
