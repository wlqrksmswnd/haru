import { expect, test } from 'vitest'
import { HAIKU, SONNET, costOf } from '../../src/main/ai/models'

test('Haiku: input, output, 1h cache write and read, per 1M tokens', () => {
  const usd = costOf(HAIKU, {
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_creation_input_tokens: 1_000_000,
    cache_read_input_tokens: 1_000_000
  })
  // 0.10 + 0.50 + 0.20 (1h write, 2x) + 0.01 (read, 0.1x)
  expect(usd).toBeCloseTo(0.81, 6)
})

test('Sonnet costs more and counts web searches', () => {
  const usd = costOf(SONNET, {
    input_tokens: 1000,
    output_tokens: 100,
    cache_read_input_tokens: 10_000,
    server_tool_use: { web_search_requests: 2 }
  })
  // 1000*2 + 100*10 + 10000*0.10 per 1M, plus 2 searches at $0.01
  expect(usd).toBeCloseTo((2000 + 1000 + 1000) / 1_000_000 + 0.02, 9)
})

test('an unknown model is priced as Sonnet (never under-reported)', () => {
  const u = { input_tokens: 1000, output_tokens: 0 }
  expect(costOf('claude-something-new', u)).toBe(costOf(SONNET, u))
})

test('Sonnet cache writes are priced at the 5-minute rate (1.25x) Haru uses for it', () => {
  expect(costOf(SONNET, { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(2.5)
})
