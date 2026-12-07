import { expect, test } from 'vitest'
import { CARRY_OVER_MS, ListenTargets } from '../../src/main/tools/listenTargets'
import type { ListenTarget } from '../../src/main/tools/uiTypes'

const win = (hwnd: number, pid = 100): ListenTarget => ({ hwnd, pid, exe: 'notepad.exe', title: 't', className: 'Notepad', elevated: false })
const HARU = 1
const isHaru = (t: ListenTarget): boolean => t.pid === HARU

function setup() {
  const clock = { t: 0 }
  return { clock, l: new ListenTargets(() => clock.t) }
}

test('the window captured for this listen is the target', () => {
  const { l } = setup()
  const id = l.begin()
  l.captured(id, win(10), isHaru)
  expect(l.current()?.hwnd).toBe(10)
})

test('a failed capture leaves no target, not the old one', () => {
  const { l } = setup()
  l.captured(l.begin(), win(10), isHaru)
  l.captured(l.begin(), null, isHaru)
  expect(l.current()).toBeNull()
})

test('nothing captured yet for this listen: no target', () => {
  const { l } = setup()
  l.captured(l.begin(), win(10), isHaru)
  l.begin()
  expect(l.current()).toBeNull()
})

test('Haru in front keeps the previous target only if it was captured within 2 minutes', () => {
  const { l, clock } = setup()
  l.captured(l.begin(), win(10), isHaru)
  clock.t = CARRY_OVER_MS - 1
  l.captured(l.begin(), win(5, HARU), isHaru)
  expect(l.current()?.hwnd).toBe(10)
  // carried over again later: the first capture time counts, so it does not renew itself
  clock.t = CARRY_OVER_MS + 1
  l.captured(l.begin(), win(5, HARU), isHaru)
  expect(l.current()).toBeNull()
})

test('an old target (an hour ago) is not used when Haru is in front', () => {
  const { l, clock } = setup()
  l.captured(l.begin(), win(10), isHaru)
  clock.t = 60 * 60_000
  l.captured(l.begin(), win(5, HARU), isHaru)
  expect(l.current()).toBeNull()
})

test("a late answer for an earlier listen does not set this listen's target", () => {
  const { l } = setup()
  const first = l.begin()
  const second = l.begin()
  l.captured(first, win(10), isHaru)
  expect(l.current()).toBeNull()
  l.captured(second, win(20), isHaru)
  expect(l.current()?.hwnd).toBe(20)
})

test('a dictation recording that starts no new listen keeps the target however long it takes', () => {
  const { l, clock } = setup()
  l.captured(l.begin(), win(10), isHaru)
  clock.t = 10 * 60_000
  expect(l.current()?.hwnd).toBe(10)
})
