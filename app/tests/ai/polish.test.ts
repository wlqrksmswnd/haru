import { expect, test, vi } from 'vitest'
import { directSpeech, pickControl, polishDictation } from '../../src/main/ai/polish'

test('the polished answer is one line', async () => {
  const ask = vi.fn(async () => '내일 봐요.\n좋아요')
  expect(await polishDictation(ask, '음 그러니까 내일 봐요')).toBe('내일 봐요. 좋아요')
})

test('the system prompt forbids changing or adding words', async () => {
  const ask = vi.fn(async () => '내일 봐요')
  await polishDictation(ask, '음 내일 봐요')
  expect(ask.mock.calls[0][0]).toContain('말을 바꾸거나 더하지 마')
  expect(ask.mock.calls[0][1]).toBe('음 내일 봐요')
})

test('an answer under half the length keeps the words', async () => {
  const raw = '오늘 저녁에 같이 밥 먹을래요 일곱 시쯤 어때요'
  expect(await polishDictation(async () => '밥', raw)).toBe(raw)
})

test('no AI, or an empty or failed answer: the words, on one line', async () => {
  expect(await polishDictation(null, '내일\n봐요')).toBe('내일 봐요')
  expect(await polishDictation(async () => null, '내일 봐요')).toBe('내일 봐요')
  expect(await polishDictation(async () => '', '내일 봐요')).toBe('내일 봐요')
})

test('no call for empty words', async () => {
  const ask = vi.fn(async () => 'x')
  expect(await polishDictation(ask, '  ')).toBe('')
  expect(ask).not.toHaveBeenCalled()
})

test('directSpeech ends in one line too and falls back to the words', async () => {
  expect(await directSpeech(async () => '곧 갈게요.\n기다려요', '곧 간다고')).toBe('곧 갈게요. 기다려요')
  expect(await directSpeech(null, '곧 간다고')).toBe('곧 간다고')
  expect(await directSpeech(async () => '네', '오늘 저녁에 같이 밥 먹자고 전해 줘')).toBe('오늘 저녁에 같이 밥 먹자고 전해 줘')
})

test('a polish over 1.5x the words (an added explanation) keeps the words', async () => {
  const raw = '내일 봐요'
  expect(await polishDictation(async () => '내일 봐요. 참고로 이 글은 약속을 정하는 내용이에요', raw)).toBe(raw)
  expect(await polishDictation(async () => '내일 봐요요', raw)).toBe('내일 봐요요')
})

test('directSpeech may grow a short message but not past max(2x, +10)', async () => {
  expect(await directSpeech(async () => '10분 늦을 것 같아', '10분 늦는다')).toBe('10분 늦을 것 같아')
  const raw = '곧 간다고'
  expect(await directSpeech(async () => '곧 갈게요. 그리고 오늘 일정은 아래와 같습니다. 확인해 주세요', raw)).toBe(raw)
})

test('pickControl sends at most 80 names of 40 characters and returns the 0-based index', async () => {
  const names = Array.from({ length: 100 }, (_, i) => `버튼 ${i + 1} ${'가'.repeat(60)}`)
  const ask = vi.fn(async () => '3')
  expect(await pickControl(ask, '셔플', names)).toBe(2)
  const user = ask.mock.calls[0][1] as string
  expect(user).toContain('셔플')
  expect(user).toContain('80.')
  expect(user).not.toContain('81.')
  expect(user).not.toContain('가'.repeat(41))
})

test('pickControl says null for 0, no number, a number out of range or no AI', async () => {
  expect(await pickControl(async () => '0', '셔플', ['a', 'b'])).toBeNull()
  expect(await pickControl(async () => '없음', '셔플', ['a', 'b'])).toBeNull()
  expect(await pickControl(async () => '3', '셔플', ['a', 'b'])).toBeNull()
  expect(await pickControl(async () => null, '셔플', ['a', 'b'])).toBeNull()
  expect(await pickControl(null, '셔플', ['a', 'b'])).toBeNull()
  expect(await pickControl(async () => '2', '셔플', [])).toBeNull()
})
