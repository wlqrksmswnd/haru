/**
 * `npm run eval`: the evaluation set with the real Claude interpreter (needs ANTHROPIC_API_KEY or
 * another credential the SDK finds). Prints the score and writes eval/results/<time>.json.
 * It never fails on a low score: Haiku's answers vary a little from run to run.
 * EVAL_REPEAT=N runs the set N times (vitest refuses unknown flags like --repeat) and lists the
 * sentences that were wrong at least once.
 */
import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { expect, test } from 'vitest'
import { CASES } from './cases'
import {
  describe as show,
  liveInterpreter,
  runCase,
  summarize,
  summarizeRuns,
  type AiCall,
  type CaseResult
} from './harness'

const hasKey = !!process.env.ANTHROPIC_API_KEY || !!process.env.ANTHROPIC_AUTH_TOKEN

test.skipIf(!hasKey)('eval set with the real AI', async () => {
  const sink: { calls: AiCall[] } = { calls: [] }
  const interpreter = liveInterpreter(() => new Anthropic(), sink)
  const repeat = Math.max(1, Math.floor(Number(process.env.EVAL_REPEAT ?? '1')) || 1)
  const runs: CaseResult[][] = []
  for (let i = 0; i < repeat; i++) {
    const run: CaseResult[] = []
    for (const c of CASES) run.push(await runCase(c, interpreter, sink))
    runs.push(run)
  }
  const results = runs.flat()
  const s = summarize(results)
  const spread = summarizeRuns(runs)

  const lines = results.map((r) => {
    const mark = r.correct ? '✓' : '✗'
    const who = (r.handledBy ?? '-').padEnd(7)
    const asked = r.asked ? ' [확인]' : ''
    const ms = r.aiCalls.length ? ` ${r.aiCalls.map((c) => c.ms).join('+')}ms` : ''
    const miss = r.correct ? '' : `  기대 ${show(r.expect)} / 실제 ${show(r.actual)}`
    return `${mark} ${who} ${r.text}${asked}${ms}${miss}`
  })
  const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 100)}%`)
  const usd = (x: number | null) => (x === null ? '-' : `$${x.toFixed(5)}`)
  const report = [
      ...lines,
      '',
      `정확도 ${s.correct}/${s.cases} (${pct(s.accuracy)}), 잘못 실행 ${s.wrongActions}, 확인 카드 ${s.asked}`,
      `단계별: ${Object.entries(s.byLayer)
        .map(([k, v]) => `${k} ${v.correct}/${v.cases}`)
        .join(', ')}`,
      `처리: ${Object.entries(s.byHandler)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}, 맞힌 것 중 AI 없이 ${pct(s.noAiShare)}`,
      `AI 호출 ${s.ai.calls}번, 합계 ${usd(s.ai.totalUsd)}, 중앙값 ${usd(s.ai.medianUsd)} · ${s.ai.medianMs ?? '-'}ms (최대 ${s.ai.maxMs ?? '-'}ms), AI 오류 ${s.aiErrors}`,
      ...Object.entries(s.byModel).map(
        ([m, a]) =>
          `  ${m}: ${a.calls}번, 합계 ${usd(a.totalUsd)}, 중앙값 ${usd(a.medianUsd)} · ${a.medianMs ?? '-'}ms`
      ),
      ...(repeat > 1
        ? [
            `반복 ${spread.runs}번: 평균 ${pct(spread.meanAccuracy)} (최저 ${pct(spread.minAccuracy)}, 최고 ${pct(spread.maxAccuracy)}), 한 번 돌리는 비용 ${usd(s.ai.totalUsd / repeat)}`,
            `흔들림 ${spread.wobbly.length}개: ${spread.wobbly.map((w) => `${w.text} ${w.correct}/${w.of}`).join(', ') || '-'}`
          ]
        : [])
    ].join('\n')
  console.log(report)

  const dir = path.join(process.cwd(), 'eval', 'results')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  fs.writeFileSync(
    path.join(dir, `${stamp}.json`),
    JSON.stringify({ at: new Date().toISOString(), repeat, summary: s, spread, results }, null, 2)
  )
  fs.writeFileSync(path.join(dir, `${stamp}.txt`), report + '\n')
  // Only the harness itself can fail this: every case ran.
  expect(results.length).toBe(CASES.length * repeat)
})
