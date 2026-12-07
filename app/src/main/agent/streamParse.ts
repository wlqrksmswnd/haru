/**
 * One line of `claude -p --output-format stream-json --verbose` (shapes from Claude Code 2.1.336,
 * plan 2026-12-07-haru-delegate "기록"). Only what Haru shows is kept; other lines are null.
 */
export type StreamEvent =
  | { type: 'init'; sessionId: string }
  | { type: 'tool'; name: string }
  | {
      type: 'result'
      ok: boolean
      text: string
      sessionId?: string
      costUsd?: number
      errorStatus?: number | string
    }

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

export function parseStreamLine(line: string): StreamEvent | null {
  let v: unknown
  try {
    v = JSON.parse(line.replace(/^﻿/, '').trim())
  } catch {
    return null
  }
  const j = obj(v)
  if (!j) return null
  if (j.type === 'system' && j.subtype === 'init') {
    return typeof j.session_id === 'string' ? { type: 'init', sessionId: j.session_id } : null
  }
  if (j.type === 'assistant') {
    const content = obj(j.message)?.content
    if (!Array.isArray(content)) return null
    const tools = content.map(obj).filter((c) => c?.type === 'tool_use' && typeof c.name === 'string')
    const last = tools.at(-1)
    return last ? { type: 'tool', name: last.name as string } : null
  }
  if (j.type === 'result') {
    const out: StreamEvent = {
      type: 'result',
      ok: j.subtype === 'success' && j.is_error !== true,
      text: typeof j.result === 'string' ? j.result : ''
    }
    if (typeof j.session_id === 'string') out.sessionId = j.session_id
    if (typeof j.total_cost_usd === 'number') out.costUsd = j.total_cost_usd
    if (typeof j.api_error_status === 'number' || typeof j.api_error_status === 'string') {
      out.errorStatus = j.api_error_status
    }
    return out
  }
  return null
}
