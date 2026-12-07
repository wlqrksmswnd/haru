import { expect, test } from 'vitest'
import { RoutineBook, type Routine } from '../../src/main/routine/routines'

const mon = (h: number, m = 0, s = 0): Date => new Date(2026, 11, 7, h, m, s) // Monday
function book(createdAt = new Date(2026, 11, 6, 12, 0).getTime()) {
  let saved: Routine[] = []
  const b = new RoutineBook({ get: () => saved, set: (r) => (saved = r) }, () => createdAt)
  return { b, saved: () => saved }
}
const weekday8 = { days: [1, 2, 3, 4, 5], time: '08:00', steps: [{ kind: 'showSchedule' as const, day: 'today' as const }], label: '평일 08:00' }

test('due at its time, once a day', () => {
  const { b } = book()
  b.add(weekday8)
  expect(b.due(mon(7, 59))).toEqual([])
  expect(b.due(mon(8, 0, 0)).map((r) => r.label)).toEqual(['평일 08:00'])
  expect(b.due(mon(8, 0, 1))).toEqual([])
  expect(b.due(mon(9))).toEqual([])
})

test('first seen within 10 minutes it still runs; later it is skipped for the day', () => {
  const a = book()
  a.b.add(weekday8)
  expect(a.b.due(mon(8, 9)).length).toBe(1)
  const c = book()
  c.b.add(weekday8)
  expect(c.b.due(mon(8, 11))).toEqual([])
  expect(c.saved()[0].lastRun).toBe('2026-12-07')
  expect(c.b.due(mon(8, 12))).toEqual([])
})

test('not on other days, not before it was made, at most 20', () => {
  const { b } = book()
  b.add(weekday8)
  expect(b.due(new Date(2026, 11, 12, 8, 0))).toEqual([]) // Saturday
  const made = book(mon(8, 5).getTime()) // made at 08:05: today's 08:00 is not run
  made.b.add(weekday8)
  expect(made.b.due(mon(8, 6))).toEqual([])
  expect(made.b.due(new Date(2026, 11, 8, 8, 0)).length).toBe(1)
  for (let i = 0; i < 19; i++) expect(b.add({ ...weekday8, label: `r${i}` })).not.toBe('full')
  expect(b.add(weekday8)).toBe('full')
})

test('list and remove by number', () => {
  const { b } = book()
  b.add(weekday8)
  b.add({ ...weekday8, days: [0, 6], label: '주말 08:00' })
  expect(b.list().map((r) => r.label)).toEqual(['평일 08:00', '주말 08:00'])
  expect(b.remove(2)?.label).toBe('주말 08:00')
  expect(b.remove(5)).toBeNull()
  expect(b.list().length).toBe(1)
})
