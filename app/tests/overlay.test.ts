import { expect, test } from 'vitest'
import { overlayBounds } from '../src/main/overlay'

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
