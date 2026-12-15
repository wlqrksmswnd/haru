import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { VoiceStatsLog } from '../../src/main/learn/voiceStats'

const DAY = 86_400_000
let dir: string
let file: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-vs-'))
  file = path.join(dir, 'voiceStats.jsonl')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('summary: medians by who handled it, empty rate, last 7 days only', () => {
  const clock = { now: 10 * DAY }
  const log = new VoiceStatsLog(file, () => clock.now)
  clock.now = 1 * DAY // 9 days before the summary: left out
  log.record({ source: 'hotkey', by: 'rule', firstMs: 9000, doneMs: 9000 })
  clock.now = 10 * DAY - 1000
  log.record({ source: 'hotkey', by: 'rule', firstMs: 300, doneMs: 1000 })
  log.record({ source: 'wake', by: 'learned', firstMs: 500, doneMs: 2000 })
  log.record({ source: 'hotkey', by: 'ai', firstMs: 1200, doneMs: 5000, early: 'diff' })
  log.record({ source: 'hotkey', doneMs: 100, empty: 'hallucination', early: 'same' })
  clock.now = 10 * DAY
  const s = log.summary()
  expect(s.recordings).toBe(4)
  expect(s.fast).toEqual({ firstMs: 400, doneMs: 1500 })
  expect(s.ai).toEqual({ firstMs: 1200, doneMs: 5000 })
  expect(s.emptyRate).toBe(0.25)
  expect(s.hallucinations).toBe(1)
  expect(s.early).toBe(2)
  expect(s.earlySame).toBe(1)
})

test('no sentence in the file, and only known fields', () => {
  const log = new VoiceStatsLog(file, () => 5)
  log.record({ source: 'hotkey', by: 'rule', doneMs: 10, text: '크롬 켜줘' } as never)
  const raw = fs.readFileSync(file, 'utf8')
  expect(raw).not.toContain('text')
  expect(raw).not.toContain('크롬')
  expect(JSON.parse(raw)).toEqual({ at: 5, source: 'hotkey', by: 'rule', doneMs: 10 })
})

test('broken lines are skipped; an empty file gives an empty summary', () => {
  const log = new VoiceStatsLog(file, () => 100)
  expect(log.summary()).toEqual({
    recordings: 0,
    fast: { firstMs: null, doneMs: null },
    ai: { firstMs: null, doneMs: null },
    emptyRate: null,
    hallucinations: 0,
    early: 0,
    earlySame: 0,
    ignored: 0
  })
  fs.writeFileSync(file, '{"at":50,"source":"hotkey","by":"rule","doneMs":7}\n{"at":6\n', 'utf8')
  expect(log.recent()).toHaveLength(1)
})

test('never throws when the file cannot be written', () => {
  const log = new VoiceStatsLog(path.join(file, 'nope', 'x.jsonl'))
  fs.writeFileSync(file, 'not a dir', 'utf8')
  expect(() => log.record({ source: 'hotkey' })).not.toThrow()
})

test('an ignored line counts only in ignored, and survives loading', () => {
  const clock = { now: 10 * DAY }
  const log = new VoiceStatsLog(file, () => clock.now)
  log.record({ source: 'hotkey', by: 'rule', firstMs: 300, doneMs: 1000 })
  log.record({ source: 'hotkey', doneMs: 100, empty: 'hallucination' })
  const before = log.summary()
  log.record({ source: 'session', ignored: 3, text: '크롬 켜줘', by: 'ai', doneMs: 9, empty: 'silence' } as never)
  log.record({ source: 'session', ignored: 2 })
  const raw = fs.readFileSync(file, 'utf8')
  expect(raw).not.toContain('크롬')
  expect(raw.split('\n')[2]).toBe(JSON.stringify({ at: 10 * DAY, source: 'session', ignored: 3 }))
  const s = new VoiceStatsLog(file, () => clock.now).summary()
  expect(s.ignored).toBe(5)
  expect({ ...s, ignored: 0 }).toEqual({ ...before, ignored: 0 })
  expect(s.recordings).toBe(2)
  expect(s.emptyRate).toBe(0.5)
  expect(log.recent()).toHaveLength(4)
})

test('ignored is 0 with no ignored lines; zero or bad counts write no field', () => {
  const log = new VoiceStatsLog(file, () => 5)
  log.record({ source: 'hotkey', ignored: 0 })
  log.record({ source: 'hotkey', ignored: Number.NaN })
  expect(fs.readFileSync(file, 'utf8')).not.toContain('ignored')
  expect(log.summary().ignored).toBe(0)
})
