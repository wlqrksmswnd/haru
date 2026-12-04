import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HistoryLog, MAX_HISTORY } from '../../src/main/learn/history'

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
