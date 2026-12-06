import { expect, test } from 'vitest'
import { characterPos, defaultCharacterPos, overlayBounds, overlayLayout } from '../src/main/overlay'

test('overlayBounds bottom-right with 12px margin', () => {
  expect(overlayBounds({ x: 0, y: 0, width: 1920, height: 1032 })).toEqual({
    x: 1208,
    y: 580,
    width: 700,
    height: 440
  })
})

test('overlayBounds respects a work area that does not start at the origin', () => {
  expect(overlayBounds({ x: -1280, y: 40, width: 1280, height: 984 })).toEqual({
    x: -712,
    y: 572,
    width: 700,
    height: 440
  })
})


const WA = { x: 0, y: 0, width: 1920, height: 1032 }

test('default character position reproduces the default window bounds, opening left and up', () => {
  const l = overlayLayout(defaultCharacterPos(WA), WA)
  expect(l.bounds).toEqual(overlayBounds(WA))
  expect(l.side).toEqual({ h: 'left', v: 'up' })
  expect(characterPos(l.bounds, l.side)).toEqual(l.character)
})

test('near the left/top edge the panels open right/down and the character stays put', () => {
  const l = overlayLayout({ x: 100, y: 50 }, WA)
  expect(l.side).toEqual({ h: 'right', v: 'down' })
  expect(l.character).toEqual({ x: 100, y: 50 })
  expect(l.bounds).toEqual({ x: 92, y: 42, width: 700, height: 440 })
  expect(characterPos(l.bounds, l.side)).toEqual({ x: 100, y: 50 })
})

test('character is clamped inside the work area (second monitor with an offset)', () => {
  const wa = { x: -1280, y: 40, width: 1280, height: 984 }
  const l = overlayLayout({ x: -5000, y: 9999 }, wa)
  expect(l.character).toEqual({ x: -1280, y: 40 + 984 - 140 })
  expect(l.side).toEqual({ h: 'right', v: 'up' })
  expect(characterPos(l.bounds, l.side)).toEqual(l.character)
})

test('positions are rounded to whole pixels', () => {
  const l = overlayLayout({ x: 1000.6, y: 700.2 }, WA)
  expect(l.character).toEqual({ x: 1001, y: 700 })
})

const WORK = { x: 0, y: 0, width: 1920, height: 1032 }

test.each([100, 140, 180])('size %i: the character stays inside the work area at every corner', (size) => {
  for (const pos of [
    { x: -50, y: -50 },
    { x: 5000, y: 5000 },
    { x: 1900, y: 10 },
    { x: 10, y: 1020 }
  ]) {
    const l = overlayLayout(pos, WORK, size)
    expect(l.character.x).toBeGreaterThanOrEqual(0)
    expect(l.character.y).toBeGreaterThanOrEqual(0)
    expect(l.character.x + size).toBeLessThanOrEqual(1920)
    expect(l.character.y + size).toBeLessThanOrEqual(1032)
    expect(l.bounds.width).toBe(700)
    expect(l.bounds.height).toBe(440)
    // The window puts the character where the layout says it is.
    expect(characterPos(l.bounds, l.side, size)).toEqual(l.character)
  }
})

test('the default corner keeps the character inside the window for any size', () => {
  for (const size of [100, 140, 180]) {
    const pos = defaultCharacterPos(WORK, size)
    const l = overlayLayout(pos, WORK, size)
    expect(l.character).toEqual(pos)
    expect(pos.x + size).toBeLessThanOrEqual(1920 - 12)
  }
  expect(defaultCharacterPos(WORK, 140)).toEqual(defaultCharacterPos(WORK))
  expect(overlayLayout({ x: 900, y: 500 }, WORK, 140)).toEqual(overlayLayout({ x: 900, y: 500 }, WORK))
})
