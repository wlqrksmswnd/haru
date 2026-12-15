import type { Point, Rect } from '../overlay'

/** Where the sheet and the cards go on the character's screen (UI design 5.3, 5.4). Pure: no windows. */

export const SHEET_WIDTH = 380
export const CARDS_WIDTH = 320
/** Space kept to the edges of the work area, and between the sheet and what stands beside it. */
export const EDGE = 12
export const SHEET_MIN_H = 120

export type Edge = 'left' | 'right'

/** The side of the screen the character is nearer to. */
export function edgeFor(character: Point, size: number, work: Rect): Edge {
  return character.x + size / 2 < work.x + work.width / 2 ? 'left' : 'right'
}

const atEdge = (work: Rect, edge: Edge, width: number, inset: number): number =>
  edge === 'left' ? work.x + inset : work.x + work.width - inset - width

/** Stands on the bottom of the work area and grows upwards with its content, up to the top. */
export function sheetRect(work: Rect, edge: Edge, contentH: number): Rect {
  const height = Math.min(Math.max(Math.ceil(contentH), SHEET_MIN_H), work.height - 2 * EDGE)
  return {
    x: atEdge(work, edge, SHEET_WIDTH, EDGE),
    y: work.y + work.height - EDGE - height,
    width: SHEET_WIDTH,
    height
  }
}

/** The window the cards hang in, from the top; beside the sheet while that is open. Click-through where no card is. */
export function cardsRect(work: Rect, edge: Edge, sheetOpen: boolean): Rect {
  return {
    x: atEdge(work, edge, CARDS_WIDTH, sheetOpen ? EDGE + SHEET_WIDTH + EDGE : EDGE),
    y: work.y + EDGE,
    width: CARDS_WIDTH,
    height: work.height - 2 * EDGE
  }
}

/** Where a character the sheet would cover stands instead, or null when it is not in the way. */
export function asideOf(character: Point, size: number, sheet: Rect, edge: Edge): Point | null {
  const overlaps =
    character.x < sheet.x + sheet.width &&
    character.x + size > sheet.x &&
    character.y < sheet.y + sheet.height &&
    character.y + size > sheet.y
  if (!overlaps) return null
  return { x: edge === 'right' ? sheet.x - EDGE - size : sheet.x + sheet.width + EDGE, y: character.y }
}
