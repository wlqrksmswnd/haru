import { expect, test } from 'vitest'
import { runCase, summarize, summarizeRuns, type CaseResult } from '../../eval/harness'

const result = (text: string, correct: boolean): CaseResult => ({
  text,
  layer: 'ai',
  expect: { do: 'nothing' },
  actions: [],
  actual: { do: 'nothing' },
  handledBy: null,
  asked: false,
  ai: [],
  aiCalls: [],
  correct,
  wrongAction: false,
  shown: []
})

test('summarizeRuns: mean, min, max and the sentences wrong at least once', () => {
  const s = summarizeRuns([
    [result('a', true), result('b', true)],
    [result('a', true), result('b', false)],
    [result('a', true), result('b', true)]
  ])
  expect(s.runs).toBe(3)
  expect(s.minAccuracy).toBe(0.5)
  expect(s.maxAccuracy).toBe(1)
  expect(s.meanAccuracy).toBeCloseTo(5 / 6)
  expect(s.wobbly).toEqual([{ text: 'b', layer: 'ai', correct: 2, of: 3 }])
})

test('summarize splits AI calls by model', () => {
  const call = (model: string, usd: number) => ({
    model,
    ms: 100,
    inputTokens: 1,
    outputTokens: 1,
    cacheWrite: 0,
    cacheRead: 0,
    searches: 0,
    usd
  })
  const r = { ...result('a', true), aiCalls: [call('h', 0.001), call('s', 0.01), call('h', 0.003)] }
  const s = summarize([r])
  expect(s.byModel.h.calls).toBe(2)
  expect(s.byModel.h.totalUsd).toBeCloseTo(0.004)
  expect(s.byModel.s.calls).toBe(1)
})

test('a learned seed that cannot be learned fails the case loudly', async () => {
  await expect(
    runCase({
      text: '크롬 켜줘',
      expect: { do: 'nothing' },
      layer: 'learned',
      // the rules read this as launchApp, so it is never learned as checkPort
      learned: [{ text: '크롬 켜줘', intent: { kind: 'checkPort', port: 1 } }]
    })
  ).rejects.toThrow('not learnable')
})
