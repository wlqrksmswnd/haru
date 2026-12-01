export type Rect = { x: number; y: number; width: number; height: number }
export type Point = { x: number; y: number }

// Wide enough for the log panel beside the character; the empty area is click-through.
export const WIDTH = 700
export const HEIGHT = 440
const MARGIN = 12
/** The character image is CHAR_SIZE square, CHAR_INSET from the window's near corner. */
export const CHAR_SIZE = 140
export const CHAR_INSET = 8
const CHAR_BOX = CHAR_SIZE + CHAR_INSET

/**
 * Which way the bubble/card/log open from the character. Normally left and up; near the
 * left or top screen edge they open to the right or downwards so they stay on screen.
 */
export type Side = { h: 'left' | 'right'; v: 'up' | 'down' }
export type OverlayLayout = { bounds: Rect; side: Side; character: Point }

/** Bottom-right corner of the work area (taskbar excluded), with a small margin. */
export function overlayBounds(workArea: Rect): { x: number; y: number; width: 700; height: 440 } {
  return {
    x: workArea.x + workArea.width - WIDTH - MARGIN,
    y: workArea.y + workArea.height - HEIGHT - MARGIN,
    width: WIDTH,
    height: HEIGHT
  }
}

/** Default top-left of the character: the bottom-right corner, as overlayBounds places it. */
export function defaultCharacterPos(workArea: Rect): Point {
  const b = overlayBounds(workArea)
  return { x: b.x + WIDTH - CHAR_BOX, y: b.y + HEIGHT - CHAR_BOX }
}

/** Top-left of the character on screen for a window at `bounds` laid out with `side`. */
export function characterPos(bounds: Point, side: Side): Point {
  return {
    x: side.h === 'left' ? bounds.x + WIDTH - CHAR_BOX : bounds.x + CHAR_INSET,
    y: side.v === 'up' ? bounds.y + HEIGHT - CHAR_BOX : bounds.y + CHAR_INSET
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/**
 * Window placement for a character whose top-left is `pos`: the character is kept fully
 * inside the work area, and panels open towards whichever side has room.
 */
export function overlayLayout(pos: Point, workArea: Rect): OverlayLayout {
  const character = {
    x: Math.round(clamp(pos.x, workArea.x, workArea.x + workArea.width - CHAR_SIZE)),
    y: Math.round(clamp(pos.y, workArea.y, workArea.y + workArea.height - CHAR_SIZE))
  }
  const roomLeft = character.x - workArea.x
  const roomAbove = character.y - workArea.y
  const side: Side = {
    h: roomLeft >= WIDTH - CHAR_BOX ? 'left' : 'right',
    v: roomAbove >= HEIGHT - CHAR_BOX ? 'up' : 'down'
  }
  const bounds = {
    x: side.h === 'left' ? character.x - (WIDTH - CHAR_BOX) : character.x - CHAR_INSET,
    y: side.v === 'up' ? character.y - (HEIGHT - CHAR_BOX) : character.y - CHAR_INSET,
    width: WIDTH,
    height: HEIGHT
  }
  return { bounds, side, character }
}
