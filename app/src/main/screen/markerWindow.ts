import { BrowserWindow } from 'electron'
import type { Point, Rect } from './shot'

/** How long a pointed place stays marked. */
export const MARKER_MS = 6_000
/** The ring is 44px across. */
export const RING_RADIUS = 22

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** A transparent page with a red ring at (x, y) (window DIP) and the label under it. No script. */
export function markerHtml(x: number, y: number, label: string): string {
  const r = RING_RADIUS
  const text = escapeHtml(label)
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">",
    '<style>html,body{margin:0;background:transparent;overflow:hidden}',
    `.ring{position:absolute;left:${x - r}px;top:${y - r}px;width:${2 * r - 8}px;height:${2 * r - 8}px;`,
    'border:4px solid #ff2d2d;border-radius:50%;box-shadow:0 0 0 2px rgba(255,255,255,.85),0 0 12px rgba(255,45,45,.7)}',
    `.label{position:absolute;left:${x}px;top:${y + r + 6}px;transform:translateX(-50%);white-space:nowrap;`,
    'font:600 14px "Segoe UI","Malgun Gothic",sans-serif;color:#fff;background:rgba(220,30,30,.92);',
    'padding:3px 8px;border-radius:6px}</style></head><body>',
    `<div class="ring"></div>${text ? `<div class="label">${text}</div>` : ''}`,
    '</body></html>'
  ].join('')
}

export type Marker = {
  show(bounds: Rect, at: Point, label: string): void
  hide(): void
  /** The marker window if made (to keep it out of screenshots too). */
  window(): BrowserWindow | null
}

/**
 * One click-through window, moved to the monitor it marks. Made on first use, hidden between
 * uses, never focused, and always kept out of screenshots (content protection).
 */
export function createMarker(): Marker {
  let win: BrowserWindow | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let shown = 0

  const make = (): BrowserWindow => {
    if (win && !win.isDestroyed()) return win
    const w = new BrowserWindow({
      show: false,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      hasShadow: false,
      title: 'Haru marker',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setIgnoreMouseEvents(true)
    w.setContentProtection(true)
    win = w
    return w
  }

  const hide = (): void => {
    shown++
    if (timer) clearTimeout(timer)
    timer = null
    if (win && !win.isDestroyed() && win.isVisible()) win.hide()
  }

  return {
    show(bounds, at, label) {
      hide()
      const id = shown
      const w = make()
      const target = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) }
      w.setBounds(target)
      // moving onto a monitor with another scale can come out scaled on Windows: set it once more
      const got = w.getBounds()
      if (got.x !== target.x || got.y !== target.y || got.width !== target.width || got.height !== target.height) {
        w.setBounds(target)
      }
      const html = markerHtml(at.x, at.y, label)
      w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
        .then(() => {
          if (id !== shown || w.isDestroyed()) return // hidden or replaced while loading
          w.showInactive()
          timer = setTimeout(hide, MARKER_MS)
        })
        .catch((e: unknown) => console.error('[haru] marker failed:', e))
    },
    hide,
    window: () => (win && !win.isDestroyed() ? win : null)
  }
}
