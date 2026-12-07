import { expect, test, vi } from 'vitest'
import { directSpeech, polishDictation } from '../../src/main/ai/polish'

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
