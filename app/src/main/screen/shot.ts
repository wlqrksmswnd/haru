/**
 * Photo helpers for screen questions (stage 3.5-6), without Electron so they can be tested:
 * the size the photo is cut down to, the red ring at the mouse, and turning points between
 * the photo and the screen.
 */
export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Rect = Point & Size

/** The long side the AI gets at most (larger photos are scaled down by the API anyway). */
export const MAX_SIDE = 1568

export function fitSize(w: number, h: number, max = MAX_SIDE): Size {
  const long = Math.max(w, h)
  if (long <= max) return { width: Math.round(w), height: Math.round(h) }
  const k = max / long
  return { width: Math.round(w * k), height: Math.round(h * k) }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** A cursor in screen DIP → the point on the photo of its monitor (`bounds` in DIP), inside the photo. */
export function toImagePoint(cursor: Point, bounds: Rect, img: Size): Point {
  const x = Math.round(((cursor.x - bounds.x) / bounds.width) * img.width)
  const y = Math.round(((cursor.y - bounds.y) / bounds.height) * img.height)
  return { x: clamp(x, 0, img.width - 1), y: clamp(y, 0, img.height - 1) }
}

/** A point on the photo → the screen DIP point on that monitor. */
export function toScreenPoint(p: Point, img: Size, bounds: Rect): Point {
  return {
    x: Math.round(bounds.x + (p.x / img.width) * bounds.width),
    y: Math.round(bounds.y + (p.y / img.height) * bounds.height)
  }
}

/** Paints a red ring (BGRA) around `c`; what falls outside the photo is skipped. */
export function drawRing(bgra: Buffer, w: number, h: number, c: Point, radius = 18, thickness = 4): void {
  const inner = radius - thickness / 2
  const outer = radius + thickness / 2
  const x0 = Math.max(0, Math.floor(c.x - outer))
  const x1 = Math.min(w - 1, Math.ceil(c.x + outer))
  const y0 = Math.max(0, Math.floor(c.y - outer))
  const y1 = Math.min(h - 1, Math.ceil(c.y + outer))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - c.x, y - c.y)
      if (d < inner || d > outer) continue
      const i = (y * w + x) * 4
      bgra[i] = 0
      bgra[i + 1] = 0
      bgra[i + 2] = 255
      bgra[i + 3] = 255
    }
  }
}
