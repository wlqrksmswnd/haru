import { expect, test } from 'vitest'
import { withDot } from '../src/main/trayIcon'

const PINK = [0xb0, 0x7e, 0xff, 0xff] // #ff7eb0 as BGRA
/** A plain half-transparent picture. */
const picture = (w: number, h: number): Buffer => Buffer.alloc(w * h * 4, 0x40)
const pixel = (b: Buffer, w: number, x: number, y: number): number[] => [...b.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]

test('an opaque pink dot in the lower right, the rest as it was', () => {
  for (const size of [16, 24, 32, 512]) {
    const out = withDot(picture(size, size), size, size)
    expect(out).toHaveLength(size * size * 4)
    expect(pixel(out, size, size - 1, size - 1), `${size}`).toEqual(PINK)
    const inside = size - Math.round(size / 6)
    expect(pixel(out, size, inside, inside), `${size}`).toEqual(PINK)
    for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size >> 1, size >> 1]])
      expect(pixel(out, size, x, y), `${size} ${x},${y}`).toEqual([0x40, 0x40, 0x40, 0x40])
  }
})

test('the dot is about a third of the icon wide', () => {
  const size = 48
  const out = withDot(picture(size, size), size, size)
  const widest = Math.max(
    ...Array.from({ length: size }, (_, y) =>
      Array.from({ length: size }, (_, x) => pixel(out, size, x, y)[0]).filter((b) => b === 0xb0).length)
  )
  expect(widest).toBe(16)
})

test('the original is not changed, and a wide picture works', () => {
  const src = picture(20, 10)
  const before = Buffer.from(src)
  const out = withDot(src, 20, 10)
  expect(src.equals(before)).toBe(true)
  expect(pixel(out, 20, 19, 9)).toEqual(PINK)
  expect(pixel(out, 20, 0, 9)).toEqual([0x40, 0x40, 0x40, 0x40])
})
