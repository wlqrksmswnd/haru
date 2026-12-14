import { expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import { pickAnswer, pickSessionAnswer } from '../../src/main/voice/twoEars'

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

// Beside the user: the wake word may be in either text
const inSession = (whisper: string, partial: string | null): ReturnType<typeof pickSessionAnswer> =>
  pickSessionAnswer(whisper, partial, (t) => matchIntent(t))

test('in a session a no, a correction and a number each disagree with a yes, with or without "하루야"', () => {
  const pairs = [
    ['하루야, 아니', '응'],
    ['하루야, 아니요', '응'],
    ['하루야, 응', '하루야 아니'],
    ['응', '하루야 아니'],
    ['응', '멈춰'],
    ['아니, 엣지', '응'],
    ['아니 됐어', '응'],
    ['하루야, 1번', '응']
  ]
  for (const [w, p] of pairs) expect(inSession(w, p), `${w} / ${p}`).toEqual({ conflict: true })
})

test('in a session the same answer is Whisper\'s, as it wrote it', () => {
  expect(inSession('하루야, 응', '응')).toEqual({ text: '하루야, 응', from: 'whisper' })
  expect(inSession('아니', '아니, 엣지')).toEqual({ text: '아니', from: 'whisper' })
  expect(inSession('2번', null)).toEqual({ text: '2번', from: 'whisper' })
})

test('in a session sherpa fills in only for an empty or unread sentence', () => {
  expect(inSession('', '하루야 응')).toEqual({ text: '응', from: 'sherpa' })
  expect(inSession('하루야', '하루야 응')).toEqual({ text: '응', from: 'sherpa' })
  expect(inSession('다음 영상에서 만나요', '네')).toEqual({ text: '네', from: 'sherpa' })
  expect(inSession('하루야, 크롬 켜 줘', '응')).toBeNull()
  expect(inSession('하루야, 그거 있잖아', '응')).toBeNull() // the AI may read it
  expect(inSession('크롬 켜 줘', '응')).toBeNull()
  expect(inSession('', '이제 가 봐')).toBeNull()
  expect(inSession('', '응 그런데 잠깐만 기다려 봐')).toBeNull()
})
