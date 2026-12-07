import { expect, test } from 'vitest'
import { TimerBook, type TimerEntry } from '../../src/main/routine/timers'

function book(start = 1_000) {
  let saved: TimerEntry[] = []
  const clock = { t: start }
  const b = new TimerBook({ get: () => saved, set: (t) => (saved = t) }, () => clock.t)
  return { b, clock, saved: () => saved }
}

test('add keeps at most 20', () => {
  const { b } = book()
  for (let i = 0; i < 20; i++) expect(b.add(10_000 + i, `t${i}`)).not.toBe('full')
  expect(b.add(99_000, 'x')).toBe('full')
})

test('list is by time; due takes the passed ones out of the store', () => {
  const { b, clock, saved } = book()
  b.add(5_000, 'b')
  b.add(3_000, 'a')
  b.add(9_000, 'c')
  expect(b.list().map((t) => t.label)).toEqual(['a', 'b', 'c'])
  clock.t = 5_000
  expect(b.due().map((t) => t.label)).toEqual(['a', 'b'])
  expect(saved().map((t) => t.label)).toEqual(['c'])
  expect(b.due()).toEqual([])
})

test('cancel(null) takes the newest; cancel(2) the second by time', () => {
  const { b, clock } = book()
  b.add(5_000, 'b')
  clock.t = 1_001
  b.add(3_000, 'a')
  clock.t = 1_002
  b.add(9_000, 'c')
  expect(b.cancel(null)?.label).toBe('c')
  expect(b.cancel(2)?.label).toBe('b')
  expect(b.cancel(5)).toBeNull()
  expect(b.list().map((t) => t.label)).toEqual(['a'])
})
