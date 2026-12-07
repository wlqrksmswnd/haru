import type { Point, Rect } from './shot'

/** One photo of the mouse's monitor, kept in memory only (never written anywhere). */
export type Shot = {
  /** base64 JPEG */
  image: string
  mediaType: 'image/jpeg'
  /** The photo's size in pixels. */
  width: number
  height: number
  /** The mouse on the photo. */
  mouse: Point
  /** The monitor photographed, in screen DIP. */
  display: Rect
}

/** Taking the photo and pointing on screen (Electron in index.ts, fakes in tests). */
export type ScreenTools = {
  /** null when it could not take one (no source for the monitor, empty image, error). */
  capture(): Promise<Shot | null>
  /** A ring and a label at the photo point `p`, on the monitor the shot is of, for a few seconds. */
  point(shot: Shot, p: Point & { label: string }): void
  clearPoint(): void
}
