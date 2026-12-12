import { expect, test } from 'vitest'
import { SpeechTimer } from '../../src/main/voice/speechTimer'

function timer(): { t: SpeechTimer; clock: { now: number } } {
  const clock = { now: 0 }
  return { t: new SpeechTimer(() => clock.now), clock }
}

test('ended → heard → reacted → done gives the three times; only the first reaction counts', () => {
  const { t, clock } = timer()
  clock.now = 1000
  t.ended()
  clock.now = 1400
  t.heard()
  clock.now = 1500
  t.reacted()
  clock.now = 1900
  t.reacted()
  clock.now = 2600
  expect(t.done()).toEqual({ asrMs: 400, firstMs: 500, doneMs: 1600 })
})

test('without speechEnd the transcript is the start and there is no asrMs', () => {
  const { t, clock } = timer()
  clock.now = 1000
  t.heard()
  clock.now = 1300
  expect(t.done()).toEqual({ doneMs: 300 })
})

test('done clears: a second done is null; a reaction before anything is ignored', () => {
  const { t, clock } = timer()
  t.reacted()
  expect(t.done()).toBeNull()
  clock.now = 10
  t.heard()
  expect(t.done()).not.toBeNull()
  expect(t.done()).toBeNull()
  expect(t.startedAt).toBeNull()
})

test('a reaction between speechEnd and the transcript counts (an early run)', () => {
  const { t, clock } = timer()
  clock.now = 100
  t.ended()
  expect(t.startedAt).toBe(100)
  clock.now = 300
  t.reacted()
  clock.now = 900
  t.heard()
  clock.now = 1000
  expect(t.done()).toEqual({ asrMs: 800, firstMs: 200, doneMs: 900 })
})
