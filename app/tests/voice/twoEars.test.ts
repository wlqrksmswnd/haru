import { expect, test } from 'vitest'
import { pickAnswer } from '../../src/main/voice/twoEars'

test('both hear the same answer, or only Whisper does: Whisper', () => {
  expect(pickAnswer('응', '응')).toEqual({ text: '응', from: 'whisper' })
  expect(pickAnswer('네', '크롬')).toEqual({ text: '네', from: 'whisper' })
  expect(pickAnswer('2번', null)).toEqual({ text: '2번', from: 'whisper' })
})

test('Whisper empty or a made-up sentence, sherpa an answer: sherpa', () => {
  expect(pickAnswer('', '응')).toEqual({ text: '응', from: 'sherpa' })
  expect(pickAnswer('다음 영상에서 만나요', '네')).toEqual({ text: '네', from: 'sherpa' })
  expect(pickAnswer('', ' 2번 ')).toEqual({ text: '2번', from: 'sherpa' })
})

test('both answers but different: a conflict', () => {
  expect(pickAnswer('응', '아니')).toEqual({ conflict: true })
  expect(pickAnswer('1번', '2번')).toEqual({ conflict: true })
})

test('neither is an answer: null (Whisper text as before)', () => {
  expect(pickAnswer('크롬 켜줘', null)).toBeNull()
  expect(pickAnswer('크롬 켜줘', '크롬 켜줘')).toBeNull()
  expect(pickAnswer('', '')).toBeNull()
})

test('a long sherpa text is not looked at', () => {
  expect(pickAnswer('', '응 그런데 잠깐만 기다려 봐')).toBeNull()
  expect(pickAnswer('응', '아니 그런데 잠깐만 기다려 봐')).toEqual({ text: '응', from: 'whisper' })
})
