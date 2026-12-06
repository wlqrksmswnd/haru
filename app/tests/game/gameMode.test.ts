import { expect, test } from 'vitest'
import { GameMode } from '../../src/main/game/gameMode'

const living = (...pids: number[]) => (pid: number) => pids.includes(pid)
const g = (pid: number, exe = 'hades') => ({ pid, exe })

test('a seen game turns it on until that process ends, even when another window is in front', () => {
  const m = new GameMode()
  expect(m.on).toBe(false)
  expect(m.sample(null, living())).toBe(null)
  expect(m.sample(g(10), living(10))).toBe('on')
  expect(m.on).toBe(true)
  expect(m.sample(null, living(10))).toBe(null) // Alt+Tab to the browser
  expect(m.on).toBe(true)
  expect(m.sample(null, living())).toBe('off')
  expect(m.on).toBe(false)
})

test('turned on by hand it stays on until turned off by hand', () => {
  const m = new GameMode()
  expect(m.manual(true)).toBe('on')
  expect(m.sample(null, living())).toBe(null)
  expect(m.on).toBe(true)
  expect(m.sample(g(10), living(10))).toBe(null)
  expect(m.sample(null, living())).toBe(null) // the game ended, still on by hand
  expect(m.on).toBe(true)
  expect(m.manual(true)).toBe(null)
  expect(m.manual(false)).toBe('off')
  expect(m.manual(false)).toBe(null)
})

test('turned off by hand during a game it stays off for that process only', () => {
  const m = new GameMode()
  m.sample(g(10), living(10))
  expect(m.manual(false)).toBe('off')
  expect(m.sample(g(10), living(10))).toBe(null)
  expect(m.on).toBe(false)
  expect(m.sample(null, living())).toBe(null) // that process ended
  expect(m.sample(g(11), living(11))).toBe('on') // started again: automatic again
})

test('another game after the suppressed one turns it on', () => {
  const m = new GameMode()
  m.sample(g(10), living(10))
  m.manual(false)
  expect(m.sample(g(20, 'celeste'), living(10, 20))).toBe('on')
})

test('turned on by hand while a game runs, then off: that game stays off', () => {
  const m = new GameMode()
  m.manual(true)
  m.sample(g(10), living(10))
  expect(m.manual(false)).toBe('off')
  expect(m.sample(g(10), living(10))).toBe(null)
  expect(m.on).toBe(false)
})

test('a new object has nothing set by hand (a restart goes back to detection)', () => {
  const m = new GameMode()
  expect(m.on).toBe(false)
  expect(m.sample(g(5), living(5))).toBe('on')
})
