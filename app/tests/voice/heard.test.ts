import { expect, test } from 'vitest'
import { heardFor } from '../../src/main/voice/heard'

const shown = { hidden: false, ignored: false }

test('partial text is shown live, but not while Haru is hidden', () => {
  expect(heardFor({ type: 'partial', text: '하루 서버' }, shown)).toEqual({ text: '하루 서버', final: false })
  expect(heardFor({ type: 'partial', text: '하루 서버' }, { ...shown, hidden: true })).toBeUndefined()
})

test('a transcript becomes the final line, even while hidden', () => {
  const t = { type: 'transcript', text: '하루 서버 켜줘', source: 'hotkey' } as const
  expect(heardFor(t, shown)).toEqual({ text: '하루 서버 켜줘', final: true })
  expect(heardFor(t, { ...shown, hidden: true })).toEqual({ text: '하루 서버 켜줘', final: true })
})

test('an ignored or empty transcript clears the line', () => {
  expect(heardFor({ type: 'transcript', text: '영상 소리', source: 'wake' }, { ...shown, ignored: true })).toBeNull()
  expect(heardFor({ type: 'transcript', text: '  ', source: 'hotkey' }, shown)).toBeNull()
})

test('error and crash clear the line; other events leave it alone', () => {
  expect(heardFor({ type: 'error', message: 'mic' }, shown)).toBeNull()
  expect(heardFor({ type: 'crashed' }, shown)).toBeNull()
  expect(heardFor({ type: 'gaveUp' }, shown)).toBeNull()
  expect(heardFor({ type: 'listening' }, shown)).toBeUndefined()
  expect(heardFor({ type: 'ready', device: 'cuda' }, shown)).toBeUndefined()
})
