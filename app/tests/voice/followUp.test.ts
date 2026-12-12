import { expect, test, vi } from 'vitest'
import { FollowUp } from '../../src/main/voice/followUp'

function setup(listen = true) {
  const start = vi.fn(() => listen)
  const f = new FollowUp(start)
  return { f, start }
}

test('a card waiting after speech opens one follow-up per card', () => {
  const { f, start } = setup()
  const card = {}
  expect(f.afterSpeech(card)).toBe(true)
  expect(f.afterSpeech(card)).toBe(false) // same card: once
  expect(f.afterSpeech({})).toBe(true) // a new card (e.g. a choice led to a confirm)
  expect(start).toHaveBeenCalledTimes(2)
})

test('nothing waiting → no follow-up', () => {
  const { f, start } = setup()
  expect(f.afterSpeech(null)).toBe(false)
  expect(start).not.toHaveBeenCalled()
})

test('a recording already under way → false, and the card may try again later', () => {
  const { f, start } = setup(false)
  const card = {}
  expect(f.afterSpeech(card)).toBe(false)
  start.mockReturnValue(true)
  expect(f.afterSpeech(card)).toBe(true)
})

test('again() listens once more for the same card', () => {
  let starts = 0
  const f = new FollowUp(() => {
    starts++
    return true
  })
  const card = {}
  expect(f.afterSpeech(card)).toBe(true)
  expect(f.afterSpeech(card)).toBe(false)
  expect(f.again()).toBe(true)
  expect(starts).toBe(2)
})
