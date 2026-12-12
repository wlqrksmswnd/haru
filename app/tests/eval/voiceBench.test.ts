import { expect, test } from 'vitest'
import { scoreBench, type BenchRow } from '../../eval/voice/voiceBench'

const row = (ref: string, whisper: string, sherpa = '', empty: BenchRow['empty'] = null): BenchRow => ({
  n: 1,
  ref,
  whisper,
  sherpa,
  empty
})

test('a short answer Whisper missed but sherpa heard is right', () => {
  const s = scoreBench([row('응', '', '응', 'whisper_empty')])
  expect(s.short).toEqual({ ok: 1, n: 1 })
  expect(s.empty).toBe(1)
})

test('a command misheard as another fails; the same one passes', () => {
  const s = scoreBench([row('크롬 켜줘', '크롬 꺼줘'), row('하루야 크롬 열어줘', '하루야, 크롬 열어줘.')])
  expect(s.command).toEqual({ ok: 1, n: 2 })
})

test('a hallucination is not read as a command', () => {
  const s = scoreBench([row('응', '다음 영상에서 만나요.', '')])
  expect(s.hallucinationRun).toBe(0)
  expect(s.short).toEqual({ ok: 0, n: 1 })
})

test('two ears disagreeing on a short answer is a miss; sentences get a CER', () => {
  const s = scoreBench([row('응', '응', '아니'), row('오늘 날씨 어때', '오늘 날씨 어때')])
  expect(s.short).toEqual({ ok: 0, n: 1 })
  expect(s.sentenceCer).toBe(0)
})
