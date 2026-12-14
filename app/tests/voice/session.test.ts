import { expect, test } from 'vitest'
import { FRESH_MS, VoiceSession } from '../../src/main/voice/session'

function setup() {
  const clock = { t: 1_000_000 }
  const calls: unknown[][] = []
  const session = new VoiceSession({
    now: () => clock.t,
    setListening: (on, carry) => calls.push(['listen', on, carry]),
    changed: (beside, why) => calls.push(['changed', beside, why])
  })
  return { clock, calls, session }
}

test('resting at first: nothing is fresh and nothing is sent', () => {
  const { clock, calls, session } = setup()
  expect(session.beside).toBe(false)
  expect(session.isFresh(clock.t)).toBe(false)
  expect(calls).toEqual([])
})

test('the wake word carries the sound before it, F8 does not', () => {
  const a = setup()
  a.session.summon('wake', true)
  expect(a.session.beside).toBe(true)
  expect(a.calls).toEqual([
    ['listen', true, true],
    ['changed', true, null]
  ])
  const b = setup()
  b.session.summon('hotkey', true)
  expect(b.calls).toEqual([
    ['listen', true, false],
    ['changed', true, null]
  ])
})

test('an hour of silence does not send Haru back', () => {
  const { clock, calls, session } = setup()
  session.summon('hotkey', true)
  clock.t += 3_600_000
  expect(session.isFresh(clock.t)).toBe(false)
  expect(session.beside).toBe(true)
  expect(calls).toHaveLength(2) // only the summon's own
})

test('F8 opens a 10 second window for the first words', () => {
  const { clock, session } = setup()
  expect(FRESH_MS).toBe(10_000)
  session.summon('hotkey', true)
  expect(session.isFresh(clock.t)).toBe(true)
  expect(session.isFresh(clock.t + 10_000)).toBe(true)
  expect(session.isFresh(clock.t + 10_001)).toBe(false)
  session.useFresh()
  expect(session.isFresh(clock.t + 1)).toBe(false)
  expect(session.beside).toBe(true)
})

test('words begun in the window stay fresh however late they are read', () => {
  const { clock, session } = setup()
  session.summon('hotkey', true)
  const startedAt = clock.t + 9_000
  clock.t += 25_000
  expect(session.isFresh(startedAt)).toBe(true)
})

test('words begun before the call are not fresh', () => {
  const { clock, session } = setup()
  session.summon('hotkey', true)
  expect(session.isFresh(clock.t - 1)).toBe(false)
})

test('"하루야, 크롬 켜 줘" opens no fresh window', () => {
  const { clock, session } = setup()
  session.summon('wake', false)
  expect(session.beside).toBe(true)
  expect(session.isFresh(clock.t)).toBe(false)
})

test('a call while already beside opens a new window and starts nothing again', () => {
  const { clock, calls, session } = setup()
  session.summon('wake', false)
  clock.t += 60_000
  session.summon('wake', false)
  expect(session.isFresh(clock.t)).toBe(false)
  session.summon('hotkey', true)
  expect(session.isFresh(clock.t)).toBe(true)
  expect(calls).toHaveLength(2)
})

test('"하루야" alone while beside opens a new window, and nothing while resting', () => {
  const { clock, calls, session } = setup()
  session.called()
  expect(session.isFresh(clock.t)).toBe(false)
  session.summon('hotkey', true)
  session.useFresh()
  clock.t += 60_000
  session.called()
  expect(session.isFresh(clock.t)).toBe(true)
  expect(session.isFresh(clock.t - 1)).toBe(false)
  expect(calls).toHaveLength(2)
})

test('after "하루야" alone the window runs from when it ended, not from when it was read', () => {
  const { clock, session } = setup()
  session.summon('wake', false)
  const ended = clock.t + 60_000
  clock.t = ended + 2_000 // Whisper took two seconds to read it
  session.called(ended)
  expect(session.isFresh(ended - 1)).toBe(false)
  expect(session.isFresh(ended)).toBe(true)
  expect(session.isFresh(ended + 500)).toBe(true) // begun while "하루야" was still being read
  expect(session.isFresh(ended + FRESH_MS)).toBe(true)
  expect(session.isFresh(ended + FRESH_MS + 1)).toBe(false)
})

test('dismiss stops listening once and says why', () => {
  const { clock, calls, session } = setup()
  expect(session.dismiss('menu')).toBe(false)
  expect(calls).toEqual([])
  session.summon('hotkey', true)
  calls.length = 0
  expect(session.dismiss('said')).toBe(true)
  expect(session.beside).toBe(false)
  expect(session.isFresh(clock.t)).toBe(false) // the window closes with it
  expect(session.dismiss('lock')).toBe(false)
  expect(calls).toEqual([
    ['listen', false, false],
    ['changed', false, 'said']
  ])
})

test('called again after a dismiss, listening starts again without the old window', () => {
  const { clock, calls, session } = setup()
  session.summon('hotkey', true)
  session.dismiss('game')
  calls.length = 0
  session.summon('wake', false)
  expect(session.isFresh(clock.t)).toBe(false)
  expect(calls).toEqual([
    ['listen', true, true],
    ['changed', true, null]
  ])
})
