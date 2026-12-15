import { expect, test } from 'vitest'
import type { DismissWhy } from '../../src/main/voice/session'
import { Away, GOODBYE, goodbyeFor, hotkeyPress, OneShotRecording } from '../../src/main/voice/summon'

type Now = Parameters<typeof hotkeyPress>[0]
const press = (over: Partial<Now> = {}): string =>
  hotkeyPress({
    gameMode: false,
    gaveUp: false,
    ready: true,
    continuous: true,
    beside: false,
    followingUp: false,
    ...over
  })

test('F8 calls Haru, and sends her back when she is there', () => {
  expect(press()).toBe('summon')
  expect(press({ beside: true })).toBe('dismiss')
})

test('F8 during a follow-up recording takes it over as well', () => {
  expect(press({ followingUp: true })).toBe('takeOver')
})

test('F8 records once when continuous listening is off', () => {
  expect(press({ continuous: false })).toBe('listen')
  expect(press({ continuous: false, followingUp: true })).toBe('listen')
})

test('F8: game mode, given up and not ready come first, in that order', () => {
  for (const continuous of [true, false]) {
    const all = { continuous, beside: true, followingUp: true, ready: false, gaveUp: true }
    expect(press({ ...all, gameMode: true })).toBe('gameMode')
    expect(press(all)).toBe('gaveUp')
    expect(press({ ...all, gaveUp: false })).toBe('notReady')
  }
})

test('a goodbye only when the user sent Haru back and no card waits', () => {
  const told: DismissWhy[] = ['said', 'hotkey', 'menu']
  const silent: DismissWhy[] = ['game', 'lock', 'sleep', 'quit', 'voice']
  for (const why of told) {
    expect(goodbyeFor(why, false), why).toBe(GOODBYE)
    expect(goodbyeFor(why, true), why).toBeNull()
  }
  for (const why of silent) expect(goodbyeFor(why, false), why).toBeNull()
  expect(goodbyeFor(null, false)).toBeNull() // called
})

test('one-shot recording: a dismissal counts only while it is under way', () => {
  const r = new OneShotRecording()
  r.dismissed() // none under way
  r.started()
  expect(r.sentBack).toBe(false)
  r.dismissed()
  expect(r.sentBack).toBe(true)
  r.started() // "listening" after "wake": still the same recording
  expect(r.sentBack).toBe(true)
  expect(r.over()).toBe(true)
})

test('one-shot recording: forgotten once it is over (read, failed or the process died)', () => {
  const r = new OneShotRecording()
  r.started()
  r.dismissed()
  r.over()
  expect(r.sentBack).toBe(false)
  r.dismissed() // between two recordings
  r.started()
  expect(r.sentBack).toBe(false)
  expect(r.over()).toBe(false)
  expect(r.over()).toBe(false)
})

test('away: told once on coming back, only when Haru was beside', () => {
  const a = new Away()
  expect(a.away).toBe(false)
  a.left('lock', true)
  expect(a.away).toBe(true)
  expect(a.back('lock')).toBe(true)
  expect(a.away).toBe(false)
  expect(a.back('lock')).toBe(false)
  a.left('lock', false)
  expect(a.back('lock')).toBe(false)
})

test('away: lock and sleep together tell once, after the unlock', () => {
  for (const first of ['lock', 'sleep'] as const) {
    const a = new Away()
    a.left(first, true)
    a.left(first === 'lock' ? 'sleep' : 'lock', false) // already resting by then
    expect(a.back('sleep'), first).toBe(false) // still locked: nobody would see it
    expect(a.away).toBe(true)
    expect(a.back('lock'), first).toBe(true)
    expect(a.back('sleep'), first).toBe(false)
  }
})

test('away: sleep without a lock tells on waking, and an unlock means awake', () => {
  const a = new Away()
  a.left('sleep', true)
  expect(a.back('sleep')).toBe(true)
  a.left('sleep', true)
  a.left('lock', false)
  expect(a.back('lock')).toBe(true) // the resume line never came
  expect(a.away).toBe(false)
})
