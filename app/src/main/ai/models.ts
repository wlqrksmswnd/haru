/** The models Haru calls: Haiku normally, Sonnet when Haiku did not understand (escalation). */
export const HAIKU = 'claude-haiku-5-5'
export const SONNET = 'claude-sonnet-5-5'

/** cacheWrite: at the TTL Haru uses for that model (Haiku 1h = 2x input, Sonnet 5m = 1.25x). */
type Price = { input: number; output: number; cacheWrite: number; cacheRead: number }

/**
 * USD per 1M tokens, list prices (claude-api skill, models table cached 2026-11-03, read
 * 2026-12-06). Haiku: prompts up to 100K tokens (Haru's are ~10K).
 */
const PRICES: Record<string, Price> = {
  [HAIKU]: { input: 0.1, output: 0.5, cacheWrite: 0.2, cacheRead: 0.01 },
  [SONNET]: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }
}
/** Web search: $10 per 1,000 searches. */
const SEARCH_USD = 0.01

/** The parts of the API's `usage` that cost money. */
export type UsageLike = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  server_tool_use?: { web_search_requests?: number | null } | null
}

/** What one request cost. A model not in the table is priced as Sonnet (never under-reported). */
export function costOf(model: string, u: UsageLike): number {
  const p = PRICES[model] ?? PRICES[SONNET]
  const tokens =
    u.input_tokens * p.input +
    u.output_tokens * p.output +
    (u.cache_creation_input_tokens ?? 0) * p.cacheWrite +
    (u.cache_read_input_tokens ?? 0) * p.cacheRead
  return tokens / 1_000_000 + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH_USD
}
