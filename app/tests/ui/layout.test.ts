import { expect, it } from 'vitest'
import { asideOf, cardsRect, edgeFor, sheetRect } from '../../src/main/ui/layout'

const work = { x: 0, y: 0, width: 1920, height: 1040 }

it('picks the near edge', () => {
  expect(edgeFor({ x: 1700, y: 880 }, 140, work)).toBe('right')
  expect(edgeFor({ x: 100, y: 880 }, 140, work)).toBe('left')
})

it('grows the sheet from the bottom and stops at the work area', () => {
  expect(sheetRect(work, 'right', 200)).toEqual({ x: 1920 - 12 - 380, y: 1040 - 12 - 200, width: 380, height: 200 })
  expect(sheetRect(work, 'right', 5000).height).toBe(1040 - 24)
  expect(sheetRect(work, 'left', 50)).toEqual({ x: 12, y: 1040 - 12 - 120, width: 380, height: 120 })
})

it('puts the cards at the top, outside an open sheet', () => {
  expect(cardsRect(work, 'right', false)).toEqual({ x: 1920 - 12 - 320, y: 12, width: 320, height: 1040 - 24 })
  expect(cardsRect(work, 'right', true).x).toBe(1920 - 12 - 380 - 12 - 320)
  expect(cardsRect(work, 'left', false).x).toBe(12)
  expect(cardsRect(work, 'left', true).x).toBe(12 + 380 + 12)
})

it('moves the character beside the sheet', () => {
  const s = sheetRect(work, 'right', 600)
  expect(asideOf({ x: 1760, y: 880 }, 140, s, 'right')).toEqual({ x: s.x - 12 - 140, y: 880 })
  expect(asideOf({ x: 900, y: 100 }, 140, s, 'right')).toBeNull()
  const l = sheetRect(work, 'left', 600)
  expect(asideOf({ x: 20, y: 880 }, 140, l, 'left')).toEqual({ x: l.x + 380 + 12, y: 880 })
})

it('works on a second screen', () => {
  const w2 = { x: 1920, y: 0, width: 2560, height: 1400 }
  expect(sheetRect(w2, 'right', 300).x).toBe(1920 + 2560 - 12 - 380)
  expect(edgeFor({ x: 2000, y: 100 }, 140, w2)).toBe('left')
})

it('gives whole pixels (Electron refuses fractions)', () => {
  const odd = { x: 0, y: 0, width: 1365, height: 731 }
  expect(Object.values(sheetRect(odd, 'right', 300.4)).every(Number.isInteger)).toBe(true)
  expect(Object.values(cardsRect(odd, 'right', false)).every(Number.isInteger)).toBe(true)
})
