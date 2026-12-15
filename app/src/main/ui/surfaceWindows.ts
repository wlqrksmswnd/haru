import { BrowserWindow, screen, systemPreferences } from 'electron'
import { join } from 'node:path'
import { is } from '@electron-toolkit/utils'
import type { Rect } from '../overlay'
import { CARDS_WIDTH, SHEET_MIN_H, SHEET_WIDTH } from './layout'
import type { SurfaceWindow } from './surfaces'

/** The sheet's and the cards' windows. Both are made once and only hidden, so they show at once. */

function create(page: string, options: Electron.BrowserWindowConstructorOptions, query?: Record<string, string>): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false, // a click never takes the focus from the window the user works in
    resizable: false,
    ...options,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // its height is measured before it is shown
    }
  })
  win.setAlwaysOnTop(true, 'floating')
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(`${process.env['ELECTRON_RENDERER_URL']}/${page}`)
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v)
    void win.loadURL(url.href)
  } else void win.loadFile(join(__dirname, '../renderer', page), { query })
  return win
}

/** Windows' blur behind it, or a plain dark one (config sheetGlass). */
export function createSheetWindow(glass: 'acrylic' | 'solid'): BrowserWindow {
  return create(
    'sheet.html',
    {
      title: '하루 대화',
      width: SHEET_WIDTH,
      height: SHEET_MIN_H,
      ...(glass === 'acrylic' ? { backgroundMaterial: 'acrylic' } : { transparent: true, hasShadow: false })
    },
    { glass }
  )
}

/** Transparent: each card draws itself, the rest lets the mouse through. */
export function createCardsWindow(): BrowserWindow {
  const win = create('cards.html', {
    title: '하루 카드',
    width: CARDS_WIDTH,
    height: 520,
    transparent: true,
    hasShadow: false
  })
  win.setIgnoreMouseEvents(true, { forward: true })
  return win
}

/** The newest view per channel goes out once the page has loaded, and again after a reload. */
function sender(win: BrowserWindow): SurfaceWindow['send'] {
  const last = new Map<string, unknown>()
  win.webContents.on('did-finish-load', () => last.forEach((payload, channel) => win.webContents.send(channel, payload)))
  return (channel, payload) => {
    if (win.isDestroyed()) return
    last.set(channel, payload)
    if (!win.webContents.isLoading()) win.webContents.send(channel, payload)
  }
}

export function asSurface(win: BrowserWindow): SurfaceWindow {
  return {
    show: () => void (win.isDestroyed() || win.isVisible() || win.showInactive()),
    hide: () => void (win.isDestroyed() || !win.isVisible() || win.hide()),
    send: sender(win),
    setBounds: (r) => void (win.isDestroyed() || win.setBounds(r))
  }
}

const FRAME_MS = 16
const SLIDE_MS = 150
/** How far from its place the sheet starts; more would cross over to a screen beside this one. */
const SLIDE_PX = 12

const same = (a: Rect, b: Rect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** The sheet's window: it slides in and out at the edge it stands at, and grows smoothly. */
export function slidingSurface(win: BrowserWindow): SurfaceWindow {
  let target: Rect = win.getBounds()
  let current = target
  let shown = false
  let timer: NodeJS.Timeout | null = null

  const put = (r: Rect): void => {
    current = r
    win.setBounds(r)
  }
  const stop = (): void => {
    if (timer) clearInterval(timer)
    timer = null
  }
  /** A little outside its place, towards the nearer edge of its screen. */
  const outside = (): Rect => {
    const work = screen.getDisplayMatching(target).workArea
    const left = target.x + target.width / 2 < work.x + work.width / 2
    return { ...target, x: target.x + (left ? -SLIDE_PX : SLIDE_PX) }
  }
  const glide = (to: Rect, done?: () => void): void => {
    stop()
    if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
      put(to)
      return done?.()
    }
    const from = current
    const began = Date.now()
    const step = (): void => {
      if (win.isDestroyed()) return stop()
      const t = Math.min(1, (Date.now() - began) / SLIDE_MS)
      const at = (a: number, b: number): number => Math.round(a + (b - a) * (1 - (1 - t) ** 3))
      // edges, not sizes: the bottom one stays where it is while the sheet grows
      const y = at(from.y, to.y)
      put({
        x: at(from.x, to.x),
        y,
        width: to.width,
        height: at(from.y + from.height, to.y + to.height) - y
      })
      if (t < 1) return
      stop()
      done?.()
    }
    timer = setInterval(step, FRAME_MS)
    step()
  }
  return {
    show: () => {
      if (win.isDestroyed() || shown) return
      shown = true
      if (!win.isVisible()) put(outside())
      win.showInactive()
      glide(target)
    },
    hide: () => {
      if (win.isDestroyed() || !shown) return
      shown = false
      glide(outside(), () => win.hide())
    },
    send: sender(win),
    setBounds: (r) => {
      if (win.isDestroyed() || same(r, target)) return
      const moves = r.x !== target.x
      target = r
      if (!shown) return
      if (!moves) return glide(r)
      stop() // to another screen or side: at once
      put(r)
    }
  }
}
