/**
 * `npm run eval:voice`: the recorded bench (voice/data/bench) scored with the app's own rules
 * (stage 3.6 ①). Run `python -m haru_voice.train.export_bench` in voice/ first; without its
 * transcripts.jsonl this is skipped. Measures only: never fails on a missed target.
 */
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'vitest'
import { scoreBench, type BenchRow } from './voice/voiceBench'

const file = path.join(__dirname, '..', '..', 'voice', 'data', 'bench', 'transcripts.jsonl')
const has = fs.existsSync(file)
if (!has) console.log(`[eval:voice] ${file} 없음: voice/에서 python -m haru_voice.train.export_bench 먼저`)

const pct = (ok: number, n: number): string => (n === 0 ? '-' : `${Math.round((ok / n) * 100)}%`)
const mark = (pass: boolean): string => (pass ? '목표 안' : '목표 밖')

test.skipIf(!has)('voice bench from the recordings', () => {
  const rows = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as BenchRow)
  const s = scoreBench(rows)
  const emptyRate = rows.length ? s.empty / rows.length : 0
  const lines = [
    `녹음 ${rows.length}개`,
    `짧은 답: ${s.short.ok}/${s.short.n} (${pct(s.short.ok, s.short.n)}, 목표 95% 이상, ${mark(s.short.n === 0 || s.short.ok / s.short.n >= 0.95)})`,
    `명령: ${s.command.ok}/${s.command.n} (${pct(s.command.ok, s.command.n)})`,
    `빈 받아쓰기: ${s.empty} (${Math.round(emptyRate * 100)}%, 목표 3% 이하, ${mark(emptyRate <= 0.03)})`,
    `환각이 명령으로: ${s.hallucinationRun} (목표 0, ${mark(s.hallucinationRun === 0)})`,
    `문장 CER: ${s.sentenceCer === null ? '-' : `${(s.sentenceCer * 100).toFixed(1)}%`}`
  ]
  console.log(lines.join('\n'))
  const d = new Date()
  const p2 = (x: number): string => String(x).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`
  const out = path.join(__dirname, 'results', `voice-${stamp}.json`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify({ rows: rows.length, ...s }, null, 2), 'utf8')
  console.log(`[eval:voice] ${out}`)
})
