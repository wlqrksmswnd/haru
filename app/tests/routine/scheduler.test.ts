import { expect, test, vi } from 'vitest'
import { Scheduler } from '../../src/main/routine/scheduler'

test('tasks run on every tick after start and stop after stop; a throwing task does not stop the others', () => {
  let tick: (() => void) | null = null
  const cancel = vi.fn(() => (tick = null))
  const a = vi.fn(() => {
    throw new Error('boom')
  })
  const b = vi.fn()
  const s = new Scheduler({ now: () => 0, every: (ms, fn) => ((tick = fn), expect(ms).toBe(1000), cancel), tasks: [a, b] })
  expect(tick).toBeNull()
  s.start()
  tick!()
  tick!()
  expect(b).toHaveBeenCalledTimes(2)
  s.stop()
  expect(cancel).toHaveBeenCalled()
  expect(tick).toBeNull()
})
