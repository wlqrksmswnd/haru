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
