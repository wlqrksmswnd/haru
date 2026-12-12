import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HistoryLog, MAX_HISTORY } from '../../src/main/learn/history'

// The cap tests do 2,600 real appends (~1s alone); a busy full run once passed 5s.
vi.setConfig({ testTimeout: 15_000 })

const DAY = 86_400_000
let dir: string
let file: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-history-'))
  file = path.join(dir, 'history.jsonl')
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('records and reads back', () => {
  const log = new HistoryLog(file, () => 123)
  log.record({ text: '8081 날려', source: 'hotkey', by: 'ai', kind: 'killPort', value: 8081, result: 'asked' })
  log.record({ text: null, source: 'hotkey', by: 'none', result: 'cancel' })
  expect(log.recent()).toEqual([
    { at: 123, text: '8081 날려', source: 'hotkey', by: 'ai', kind: 'killPort', value: 8081, result: 'asked' },
    { at: 123, text: null, source: 'hotkey', by: 'none', result: 'cancel' }
  ])
})

test('missing file reads as empty', () => {
  const log = new HistoryLog(file)
  expect(log.recent()).toEqual([])
  expect(log.noAiRate(7)).toBeNull()
})

test('question keeps no text', () => {
  const log = new HistoryLog(file)
  log.record({ text: '내일 날씨 어때', source: 'wake', by: 'ai', result: 'question' })
  expect(log.recent()[0].text).toBeNull()
  expect(fs.readFileSync(file, 'utf8')).not.toContain('날씨')
})

test('bad lines are skipped', () => {
  fs.writeFileSync(
    file,
    '{"at":1,"text":"a","source":"hotkey","by":"rule","result":"ok"}\nnot json\n[1]\n\n{"at":2,"text":"b","source":"hotkey","by":"rule","result":"ok"}\n'
  )
  expect(new HistoryLog(file).recent().map((e) => e.text)).toEqual(['a', 'b'])
})

test('write failure does not throw', () => {
  fs.mkdirSync(file) // a folder where the file should be
  const log = new HistoryLog(file)
  expect(() => log.record({ text: 'x', source: 'hotkey', by: 'rule', result: 'ok' })).not.toThrow()
  expect(log.recent()).toEqual([])
})

test('keeps the last 2000 lines', () => {
  let t = 0
  const log = new HistoryLog(file, () => t)
  for (let i = 0; i < 2050; i++) {
    t = i
    log.record({ text: `m${i}`, source: 'hotkey', by: 'rule', result: 'ok' })
  }
  const all = log.recent()
  expect(all.length).toBeLessThanOrEqual(Math.ceil(MAX_HISTORY * 1.25))
  expect(all[all.length - 1].text).toBe('m2049')
  // trimming keeps exactly the last MAX_HISTORY once it happens
  for (let i = 2050; i < 2600; i++) {
    t = i
    log.record({ text: `m${i}`, source: 'hotkey', by: 'rule', result: 'ok' })
  }
  const after = log.recent()
  expect(after.length).toBeLessThanOrEqual(Math.ceil(MAX_HISTORY * 1.25))
  expect(after.length).toBeGreaterThanOrEqual(MAX_HISTORY)
  expect(after[after.length - 1].text).toBe('m2599')
  expect(fs.existsSync(file + '.tmp')).toBe(false)
})

test('noAiRate counts only last N days', () => {
  let t = 0
  const log = new HistoryLog(file, () => t)
  t = 0
  log.record({ text: 'old', source: 'hotkey', by: 'ai', result: 'ok' })
  t = 10 * DAY
  log.record({ text: 'a', source: 'hotkey', by: 'rule', result: 'ok' })
  log.record({ text: 'b', source: 'hotkey', by: 'learned', result: 'ok' })
  log.record({ text: 'c', source: 'hotkey', by: 'learned', result: 'ok' })
  log.record({ text: 'd', source: 'hotkey', by: 'ai', result: 'ok' })
  log.record({ text: null, source: 'hotkey', by: 'none', result: 'cancel' }) // not counted
  log.record({ text: 'q', source: 'hotkey', by: 'ai', result: 'question' }) // questions are not commands
  log.record({ text: 'u', source: 'hotkey', by: 'ai', result: 'unknown' }) // nor is speech nobody understood
  expect(log.noAiRate(7)).toBeCloseTo(0.75)
})

test('frequency counts kinds, projects and apps', () => {
  const log = new HistoryLog(file)
  log.record({ text: 'a', source: 'hotkey', by: 'rule', kind: 'startServer', project: 'Path Mix', result: 'asked' })
  log.record({ text: 'b', source: 'hotkey', by: 'rule', kind: 'startServer', project: 'Path Mix', result: 'ok' })
  log.record({ text: 'c', source: 'hotkey', by: 'ai', kind: 'launchApp', value: 'Discord', result: 'ok' })
  log.record({ text: 'd', source: 'hotkey', by: 'rule', kind: 'killPort', value: 3000, result: 'miss' })
  const f = log.frequency()
  expect(f.kinds.get('startServer')).toBe(2)
  expect(f.kinds.get('launchApp')).toBe(1)
  expect(f.kinds.has('killPort')).toBe(false) // misses do not count
  expect(f.projects.get('Path Mix')).toBe(2)
  expect(f.apps.get('Discord')).toBe(1)
})

test('aiBudget: median of the last 50 AI calls, today and this month', () => {
  // 2026-12-07 10:00 local
  const now = new Date(2026, 11, 7, 10).getTime()
  let t = now
  const log = new HistoryLog(file, () => t)
  t = new Date(2026, 10, 30, 12).getTime() // last month: only in the median
  log.record({ text: 'a', source: 'hotkey', by: 'ai', result: 'ok', ai: [{ model: 'h', ms: 1000, usd: 0.5 }] })
  t = new Date(2026, 11, 1, 9).getTime() // this month
  log.record({ text: 'b', source: 'hotkey', by: 'ai', result: 'ok', ai: [{ model: 'h', ms: 3000, usd: 0.25 }] })
  t = new Date(2026, 11, 7, 9).getTime() // today, escalated: two calls
  log.record({
    text: 'c',
    source: 'hotkey',
    by: 'ai',
    result: 'ok',
    ai: [
      { model: 'h', ms: 2000, usd: 0.125 },
      { model: 's', ms: 4000, usd: 1 }
    ]
  })
  log.record({ text: 'd', source: 'hotkey', by: 'rule', result: 'ok' })
  t = now
  const b = log.aiBudget()
  expect(b.calls).toBe(4)
  expect(b.medianUsd).toBeCloseTo((0.25 + 0.5) / 2)
  expect(b.medianMs).toBe(2500)
  expect(b.todayUsd).toBeCloseTo(1.125)
  expect(b.monthUsd).toBeCloseTo(1.375)
  expect(log.aiBudget(2).calls).toBe(2) // the latest two calls only
})

test('aiBudget with no AI calls', () => {
  const log = new HistoryLog(file, () => 0)
  expect(log.aiBudget()).toEqual({ calls: 0, medianUsd: null, medianMs: null, todayUsd: 0, monthUsd: 0 })
})

test('noAiCount: the numerator of noAiRate', () => {
  let t = 0
  const log = new HistoryLog(file, () => t)
  log.record({ text: 'old', source: 'hotkey', by: 'rule', result: 'ok' })
  t = 10 * DAY
  for (const by of ['rule', 'rule', 'learned', 'ai'] as const) log.record({ text: 'x', source: 'hotkey', by, result: 'ok' })
  log.record({ text: 'q', source: 'hotkey', by: 'rule', result: 'unknown' })
  expect(log.noAiCount(7)).toBe(3)
  expect(log.noAiRate(7)).toBeCloseTo(0.75)
})
