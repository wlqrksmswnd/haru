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

test('a new utterance does not move the target of the command under way', () => {
  const { l } = setup()
  const a = l.begin(false)
  l.captured(a, win(10), isHaru)
  l.use(a)
  const b = l.begin(false)
  l.captured(b, win(20), isHaru)
  expect(l.current()?.hwnd).toBe(10)
  l.use(b)
  expect(l.current()?.hwnd).toBe(20)
})

test('begin() with no argument also makes the new id current', () => {
  const { l } = setup()
  const a = l.begin()
  l.captured(a, win(10), isHaru)
  expect(l.current()?.hwnd).toBe(10)
})

test('using an id whose capture failed gives no target', () => {
  const { l } = setup()
  const a = l.begin(false)
  const b = l.begin(false)
  l.captured(a, win(10), isHaru)
  l.captured(b, null, isHaru)
  l.use(b)
  expect(l.current()).toBeNull()
  l.use(a)
  expect(l.current()?.hwnd).toBe(10)
})

test('using an id whose capture has not answered, or an unknown id, gives no target', () => {
  const { l } = setup()
  const a = l.begin(false)
  l.use(a)
  expect(l.current()).toBeNull()
  l.use(999)
  expect(l.current()).toBeNull()
})

test('captures arrive in any order within the last eight ids', () => {
  const { l } = setup()
  const ids = Array.from({ length: 8 }, () => l.begin(false))
  for (const [i, id] of [...ids].reverse().entries()) l.captured(id, win(100 + i, 100 + i), isHaru)
  l.use(ids[0])
  expect(l.current()?.hwnd).toBe(107)
  l.use(ids[7])
  expect(l.current()?.hwnd).toBe(100)
})

test('old captures are forgotten after eight', () => {
  const { l } = setup()
  const a = l.begin(false)
  l.captured(a, win(10), isHaru)
  for (let i = 0; i < 7; i++) l.begin(false)
  l.use(a)
  expect(l.current()?.hwnd).toBe(10) // still the 8th newest
  l.use(a + 1) // another is current now: the current one is never forgotten
  l.begin(false)
  l.use(a)
  expect(l.current()).toBeNull()
  l.captured(a, win(11), isHaru) // a late answer for a forgotten id is ignored
  l.use(a)
  expect(l.current()).toBeNull()
})

test('an id whose capture never answers is dropped with the rest', () => {
  const { l } = setup()
  const lost = l.begin(false)
  for (let i = 0; i < 8; i++) l.begin(false)
  l.captured(lost, win(10), isHaru)
  l.use(lost)
  expect(l.current()).toBeNull()
})

test('Haru in front carries over the most recent earlier target with its first capture time', () => {
  const { l, clock } = setup()
  const a = l.begin(false)
  l.captured(a, win(10), isHaru)
  clock.t = CARRY_OVER_MS - 1
  const b = l.begin(false)
  l.captured(b, win(5, HARU), isHaru)
  l.use(b)
  expect(l.current()?.hwnd).toBe(10)
  clock.t = CARRY_OVER_MS + 1
  const c = l.begin(false)
  l.captured(c, win(5, HARU), isHaru)
  l.use(c)
  expect(l.current()).toBeNull()
})

test('Haru in front takes the most recent earlier target, not a later id that answered first', () => {
  const { l } = setup()
  const a = l.begin(false)
  const b = l.begin(false)
  const c = l.begin(false)
  const d = l.begin(false)
  l.captured(d, win(40), isHaru) // a later id answers first
  l.captured(a, win(10), isHaru)
  l.captured(c, win(5, HARU), isHaru) // Haru in front for c: inherits a, never d
  l.captured(b, win(20), isHaru)
  l.use(c)
  expect(l.current()?.hwnd).toBe(10)
  l.use(b)
  expect(l.current()?.hwnd).toBe(20)
})

test('Haru in front after a failed capture inherits from the one before it', () => {
  const { l } = setup()
  const a = l.begin(false)
  l.captured(a, win(10), isHaru)
  const b = l.begin(false)
  l.captured(b, null, isHaru)
  const c = l.begin(false)
  l.captured(c, win(5, HARU), isHaru)
  l.use(c)
  expect(l.current()?.hwnd).toBe(10)
})

test('a late answer for an earlier listen never becomes the current target after begin()', () => {
  const { l } = setup()
  const first = l.begin()
  const second = l.begin()
  l.captured(second, null, isHaru)
  l.captured(first, win(10), isHaru)
  expect(l.current()).toBeNull()
})

test('the window of the command under way is kept however many utterances come after it', () => {
  const { l } = setup()
  const a = l.begin(false)
  const b = l.begin(false)
  l.captured(a, win(10), isHaru)
  l.captured(b, win(20), isHaru)
  l.use(a)
  for (let i = 0; i < 20; i++) l.captured(l.begin(false), win(100 + i), isHaru)
  expect(l.current()?.hwnd).toBe(10)
  // only the current one is spared: b went with the rest, and a goes once another is current
  l.use(b)
  expect(l.current()).toBeNull()
  l.begin(false)
  l.use(a)
  expect(l.current()).toBeNull()
})

test('a current window past the limit is not carried over to a new utterance', () => {
  const { l } = setup()
  const a = l.begin()
  l.captured(a, win(10), isHaru)
  for (let i = 0; i < 8; i++) l.begin(false)
  const c = l.begin(false)
  l.captured(c, win(5, HARU), isHaru)
  l.use(c)
  expect(l.current()).toBeNull()
})
