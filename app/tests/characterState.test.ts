import { expect, test } from 'vitest'
import { CharacterState } from '../src/main/characterState'
import type { HaruState } from '../src/main/orchestrator'

function setup() {
  const sent: HaruState[] = []
  return { sent, c: new CharacterState((s) => sent.push(s)) }
}

test('with no utterance ever open, every state goes out as it came', () => {
  const { sent, c } = setup()
  const states: HaruState[] = ['listening', 'working', 'idle', 'idle', 'working', 'listening', 'idle']
  states.forEach((s) => c.set(s))
  expect(sent).toEqual(states)
})

test('the end of work does not wipe listening while an utterance is open', () => {
  const { sent, c } = setup()
  c.set('working')
  c.hear('listening')
  c.set('idle')
  expect(sent).toEqual(['working', 'listening'])
  c.hear('idle')
  expect(sent).toEqual(['working', 'listening', 'idle'])
})

test('the end of an utterance does not wipe working', () => {
  const { sent, c } = setup()
  c.hear('listening')
  c.set('working')
  c.hear('idle')
  expect(sent).toEqual(['listening', 'working'])
  c.set('idle')
  expect(sent).toEqual(['listening', 'working', 'idle'])
})

test('resting: the last word of the orchestrator or a one-shot recording goes out', () => {
  const { sent, c } = setup()
  c.record('listening')
  c.set('working')
  c.record('listening')
  c.set('idle')
  c.set('working')
  c.record('idle')
  expect(sent).toEqual(['listening', 'working', 'listening', 'idle', 'working', 'idle'])
})

test('beside: the end of work does not wipe a one-shot recording, nor its end the work', () => {
  const { sent, c } = setup()
  c.stay(true)
  expect(sent).toEqual([])
  c.set('working')
  c.record('listening') // "받아써줘" with another command still at work
  expect(sent.at(-1)).toBe('working')
  c.set('idle')
  expect(sent.at(-1)).toBe('listening')
  c.set('working')
  c.record('idle')
  expect(sent.at(-1)).toBe('working')
  c.set('idle')
  expect(sent.at(-1)).toBe('idle')
})

test('beside: an utterance and a one-shot recording each end on their own', () => {
  const { sent, c } = setup()
  c.stay(true)
  c.hear('listening')
  c.record('listening')
  c.hear('idle')
  expect(sent.at(-1)).toBe('listening')
  c.record('idle')
  expect(sent.at(-1)).toBe('idle')
})

test('called or sent back during a recording: it stays shown until it ends', () => {
  const { sent, c } = setup()
  c.record('listening')
  c.stay(true)
  c.set('working')
  c.set('idle')
  expect(sent.at(-1)).toBe('listening')
  const n = sent.length
  c.stay(false)
  expect(sent).toHaveLength(n) // still recording: nothing changed
  c.record('idle')
  expect(sent.at(-1)).toBe('idle')
  c.stay(true)
  c.set('idle')
  expect(sent.at(-1)).toBe('idle') // nothing stuck
})

test('called while work goes on that a recording had covered: working shows again', () => {
  const { sent, c } = setup()
  c.set('working') // an early run
  c.record('idle')
  expect(sent.at(-1)).toBe('idle')
  c.stay(true)
  expect(sent.at(-1)).toBe('working')
  c.set('idle')
  expect(sent.at(-1)).toBe('idle')
})
