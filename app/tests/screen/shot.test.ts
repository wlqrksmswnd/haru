import { describe, expect, test } from 'vitest'
import { drawRing, fitSize, MAX_SIDE, toImagePoint, toScreenPoint } from '../../src/main/screen/shot'

describe('fitSize', () => {
  test('the long side comes down to 1568, the ratio kept', () => {
    expect(MAX_SIDE).toBe(1568)
    expect(fitSize(1920, 1080)).toEqual({ width: 1568, height: 882 })
    expect(fitSize(1080, 1920)).toEqual({ width: 882, height: 1568 })
  })
  test('small enough stays as it is', () => {
    expect(fitSize(1280, 720)).toEqual({ width: 1280, height: 720 })
  })
})

describe('points', () => {
  const b = { x: -1920, y: 0, width: 1920, height: 1080 }
  const img = { width: 1568, height: 882 }
  test('a cursor on a left monitor → photo coordinates', () => {
    expect(toImagePoint({ x: -960, y: 540 }, b, img)).toEqual({ x: 784, y: 441 })
  })
  test('outside the monitor → cut to the photo edge', () => {
    expect(toImagePoint({ x: 5000, y: -5 }, b, img)).toEqual({ x: 1567, y: 0 })
  })
  test('photo coordinates → screen coordinates', () => {
    expect(toScreenPoint({ x: 784, y: 441 }, img, b)).toEqual({ x: -960, y: 540 })
  })
})

describe('drawRing', () => {
  const px = (buf: Buffer, w: number, x: number, y: number) => [...buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]
  test('a red ring around the center, the center untouched', () => {
    const buf = Buffer.alloc(40 * 40 * 4)
    drawRing(buf, 40, 40, { x: 20, y: 20 })
    expect(px(buf, 40, 38, 20)).toEqual([0, 0, 255, 255])
    expect(px(buf, 40, 20, 2)).toEqual([0, 0, 255, 255])
    expect(px(buf, 40, 20, 20)).toEqual([0, 0, 0, 0])
  })
  test('at a corner it draws what fits and does not throw', () => {
    const buf = Buffer.alloc(40 * 40 * 4)
    expect(() => drawRing(buf, 40, 40, { x: 0, y: 0 })).not.toThrow()
    expect(px(buf, 40, 18, 0)).toEqual([0, 0, 255, 255])
  })
})
