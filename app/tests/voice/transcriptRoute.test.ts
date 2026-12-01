import { expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import { routeTranscript } from '../../src/main/voice/transcriptRoute'

test('hotkey empty → handle "" (orchestrator says 잘 못 들었어요)', () => {
  expect(routeTranscript('', 'hotkey')).toEqual({ kind: 'handle', text: '' })
})

test('hotkey text is passed through untouched', () => {
  expect(routeTranscript('하루야 서버 켜줘', 'hotkey')).toEqual({
    kind: 'handle',
    text: '하루야 서버 켜줘'
  })
})

test('wake without wake word → ignore', () => {
  expect(routeTranscript('오늘 하루 종일 바빴어', 'wake')).toEqual({
    kind: 'ignore',
    reason: 'no wake word'
  })
})

test('wake with empty transcript → ignore with its own reason', () => {
  expect(routeTranscript('', 'wake')).toEqual({ kind: 'ignore', reason: 'empty transcript' })
  expect(routeTranscript('  ', 'wake')).toEqual({ kind: 'ignore', reason: 'empty transcript' })
})

test('wake with only wake word → ignore', () => {
  expect(routeTranscript('하루야', 'wake')).toEqual({
    kind: 'ignore',
    reason: 'nothing after wake word'
  })
})

test('wake "하루야 서버 켜줘" → handle "서버 켜줘", which is startServer', () => {
  const r = routeTranscript('하루야 서버 켜줘', 'wake')
  expect(r).toEqual({ kind: 'handle', text: '서버 켜줘' })
  if (r.kind === 'handle') expect(matchIntent(r.text).kind).toBe('startServer')
})
