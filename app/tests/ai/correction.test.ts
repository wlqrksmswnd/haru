import { expect, test } from 'vitest'
import { matchCorrection } from '../../src/main/ai/correction'

test.each([
  ['아니, 디스코드', '디스코드'],
  ['아니 디스코드', '디스코드'],
  ['아니요 디스코드', '디스코드'],
  ['아니 디코 말고 디스코드', '디스코드'],
  ['아니, 크롬이라고', '크롬'],
  ['아니야, 디스코드 말이야', '디스코드'],
  ['아니 크롬이야.', '크롬'],
  ['아니요, 디스코드요', '디스코드'],
  ['아니 디스코드 켜줘', '디스코드']
])('%s → %s', (text, name) => {
  expect(matchCorrection(text)).toEqual({ name })
})

test.each(['아니', '아니야', '아니요', '취소', '아니.', '디스코드 켜줘', '아니디스코드', '아니 말고'])(
  '%s → null',
  (text) => {
    expect(matchCorrection(text)).toBeNull()
  }
)
