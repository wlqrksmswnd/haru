/** `count`: passed tests, `failed`: failed tests, when the output says. */
export type TaskResult = { ok: boolean; count?: number; failed?: number; failures: string[] }

const MAX_FAILURES = 10
const FAILURE = /FAIL|×|✗|✕|Error/

/** Distinct trimmed lines that match, in order, at most MAX_FAILURES. */
function pick(lines: string[], re: RegExp): string[] {
  const out: string[] = []
  for (const raw of lines) {
    const l = raw.trim()
    if (l === '' || !re.test(l) || out.includes(l)) continue
    out.push(l)
    if (out.length >= MAX_FAILURES) break
  }
  return out
}

/**
 * The summary line: vitest `Tests  1 failed | 318 passed (319)`, jest `Tests: 1 failed, 24
 * passed, 25 total`, pytest `1 failed, 3 passed in 0.30s` (with or without === around it).
 * The last one wins; vitest's `Test Files` line is not it.
 */
function summary(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim()
    if (/^Tests:?\s/.test(l)) return l
    if (/\d+ (passed|failed)\b.* in [\d.]+s\b/.test(l)) return l
  }
  return null
}

export function readTestResult(lines: string[], code: number | null): TaskResult {
  const ok = code === 0
  const s = summary(lines)
  const passed = s ? /(\d+) passed/.exec(s)?.[1] : undefined
  const failed = s ? /(\d+) failed/.exec(s)?.[1] : undefined
  return {
    ok,
    ...(passed !== undefined ? { count: Number(passed) } : {}),
    ...(failed !== undefined ? { failed: Number(failed) } : {}),
    failures: ok ? [] : pick(lines, FAILURE)
  }
}

export function readBuildResult(lines: string[], code: number | null): TaskResult {
  const ok = code === 0
  return { ok, failures: ok ? [] : pick(lines, /error/i) }
}
