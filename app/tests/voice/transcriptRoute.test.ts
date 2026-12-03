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

// sherpa already heard "하루야" before waking, so a misspelled or missing wake word in the
// Whisper transcript is still a command
test('wake with misspelled wake word → handle the whole text', () => {
  expect(routeTranscript('아로야 서버 켜줘', 'wake')).toEqual({
    kind: 'handle',
    text: '아로야 서버 켜줘'
  })
})

test('wake without wake word → handle trimmed text', () => {
  expect(routeTranscript('  서버 켜줘 ', 'wake')).toEqual({ kind: 'handle', text: '서버 켜줘' })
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
