import { matchIntent } from '../../src/main/commands/matcher'
import type { Intent } from '../../src/main/commands/types'
import { splitWakeWord } from '../../src/main/commands/wakeWord'
import { sameIntent } from '../../src/main/voice/earlyRun'
import { pickAnswer } from '../../src/main/voice/twoEars'
import type { EmptyReason } from '../../src/main/voice/voiceClient'

/** One line of voice/data/bench/transcripts.jsonl (python -m haru_voice.train.export_bench). */
export type BenchRow = { n: number; ref: string; whisper: string; sherpa: string; empty: EmptyReason | null }

/**
 * short: card answers (confirm/choose), read with both ears as the app does. command: the other
 * commands, from Whisper. empty: empty Whisper transcripts. hallucinationRun: a made-up Whisper
 * sentence read as a command (the target is 0). sentenceCer: the reference sentences no rule
 * reads (questions), as a character error rate; null when there are none.
 */
export type BenchScore = {
  short: { ok: number; n: number }
  command: { ok: number; n: number }
  empty: number
  hallucinationRun: number
  sentenceCer: number | null
}

/**
 * The sentences Whisper makes up on quiet audio (the same list as HALLUCINATIONS in
 * voice/haru_voice/transcriber.py), normalized: no spaces or punctuation, lower case.
 */
const HALLUCINATIONS = new Set([
  '다음영상에서만나요',
  '시청해주셔서감사합니다',
  '구독과좋아요부탁드립니다',
  '구독과좋아요',
  'mbc뉴스이덕영입니다',
  '끝까지시청해주셔서감사합니다',
  '오늘도시청해주셔서감사합니다'
])

const norm = (s: string): string => s.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()
const unwake = (s: string): string => {
  const { heard, rest } = splitWakeWord(s)
  return (heard ? rest : s).trim()
}

function edit(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return d[b.length]
}

const same = (got: Intent | null, want: Intent): boolean => got !== null && sameIntent(got, want)

export function scoreBench(rows: BenchRow[], match: (t: string) => Intent | null = (t) => matchIntent(t)): BenchScore {
  const s: BenchScore = { short: { ok: 0, n: 0 }, command: { ok: 0, n: 0 }, empty: 0, hallucinationRun: 0, sentenceCer: null }
  const cers: number[] = []
  for (const r of rows) {
    const whisper = unwake(r.whisper)
    if (r.whisper.trim() === '' || r.empty) s.empty++
    if (HALLUCINATIONS.has(norm(r.whisper)) && match(whisper) !== null) s.hallucinationRun++
    const want = match(unwake(r.ref))
    if (want === null) {
      const ref = norm(unwake(r.ref))
      cers.push(edit(ref, norm(whisper)) / Math.max(1, ref.length))
    } else if (want.kind === 'confirm' || want.kind === 'choose') {
      s.short.n++
      const pick = pickAnswer(whisper, unwake(r.sherpa), match)
      const text = pick === null ? whisper : 'conflict' in pick ? null : pick.text
      if (text !== null && same(match(text), want)) s.short.ok++
    } else {
      s.command.n++
      if (same(match(whisper), want)) s.command.ok++
    }
  }
  if (cers.length) s.sentenceCer = cers.reduce((a, b) => a + b, 0) / cers.length
  return s
}
