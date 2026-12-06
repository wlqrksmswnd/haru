import { expect, test } from 'vitest'
import { REPEAT_WINDOW_MS, shouldEscalate, type Recent } from '../../src/main/ai/escalate'

const at = 1_000_000
const recent = (norm: string, outcome: Recent['outcome'], ago = 10_000): Recent => ({
  norm,
  at: at - ago,
  outcome
})

test('① Haiku said it does not know a request: one more try with the bigger model', () => {
  expect(shouldEscalate({ kind: 'haikuUnknown', text: '하루 열어줘', ruleRead: true }, [])).toBe(true)
  expect(shouldEscalate({ kind: 'haikuUnknown', text: '디코 띄워봐', ruleRead: false }, [])).toBe(true)
  expect(shouldEscalate({ kind: 'haikuUnknown', text: '그거 날려줘.', ruleRead: false }, [])).toBe(true)
})

test('① not for small talk Haiku rightly did not take as a command (cost: eval 2026-12-06)', () => {
  for (const text of ['점심 뭐 먹지', '오늘 날씨 좋다', '잠깐만 기다려 봐', '하루 종일 코딩했어', '배포는 내일 하자', '이 코드 왜 안 돌아가지']) {
    expect(shouldEscalate({ kind: 'haikuUnknown', text, ruleRead: false }, [])).toBe(false)
  }
})

test('③ a "아니, ○○" correction the rules and aliases could not resolve', () => {
  expect(shouldEscalate({ kind: 'correctionUnresolved' }, [])).toBe(true)
})

test('② the same sentence again within 90 seconds after unknown, miss or no', () => {
  for (const outcome of ['unknown', 'miss', 'no'] as const) {
    expect(shouldEscalate({ kind: 'start', text: '하루 열어줘', now: at }, [recent('하루 열어', outcome)])).toBe(true)
  }
})

test('② wording differences that normalize the same still count ("좀", endings, punctuation)', () => {
  expect(
    shouldEscalate({ kind: 'start', text: '하루 좀 열어줘.', now: at }, [recent('하루 열어', 'unknown')])
  ).toBe(true)
})

test('② not after a success, not after 90 seconds, not for a different sentence', () => {
  const e = { kind: 'start' as const, text: '하루 열어줘', now: at }
  expect(shouldEscalate(e, [recent('하루 열어', 'ok')])).toBe(false)
  expect(shouldEscalate(e, [recent('하루 열어', 'unknown', REPEAT_WINDOW_MS + 1)])).toBe(false)
  expect(shouldEscalate(e, [recent('크롬 열어', 'unknown')])).toBe(false)
  expect(shouldEscalate(e, [])).toBe(false)
})

test('② only the latest try of that sentence decides (it worked the second time)', () => {
  const e = { kind: 'start' as const, text: '하루 열어줘', now: at }
  expect(shouldEscalate(e, [recent('하루 열어', 'unknown', 20_000), recent('하루 열어', 'ok', 5_000)])).toBe(false)
})
