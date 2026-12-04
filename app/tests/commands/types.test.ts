import { expect, test } from 'vitest'
import { isActionId } from '../../src/main/commands/types'

test('isActionId accepts copy and open:0, rejects open:x', () => {
  for (const ok of ['yes', 'no', 'pick:0', 'pick:12', 'copy', 'open:0', 'open:2']) {
    expect(isActionId(ok)).toBe(true)
  }
  for (const bad of ['open:x', 'open:', 'open:10', 'copy ', 'pick:x', 7, null]) {
    expect(isActionId(bad)).toBe(false)
  }
})

test('isActionId accepts showClaude', () => {
  expect(isActionId('showClaude')).toBe(true)
  expect(isActionId('showclaude')).toBe(false)
})

test('isActionId accepts forget', () => {
  expect(isActionId('forget')).toBe(true)
  expect(isActionId('forget:1')).toBe(false)
})
