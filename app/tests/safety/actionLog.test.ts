import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ACTION_LOG_MAX, ActionLog } from '../../src/main/safety/actionLog'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'haru-actions-'))
const entry = (command: string) => ({ by: 'haru' as const, command, class: 'ask' as const, result: 'ok' as const })

describe('ActionLog', () => {
  test('recent: newest first, with the time it was written', () => {
    let t = 100
    const log = new ActionLog(path.join(tmp(), 'actions.jsonl'), () => t)
    log.record(entry('taskkill /PID 1'))
    t = 200
    log.record(entry('taskkill /PID 2'))
    expect(log.recent()).toEqual([
      { at: 200, ...entry('taskkill /PID 2') },
      { at: 100, ...entry('taskkill /PID 1') }
    ])
    expect(log.recent(1)).toHaveLength(1)
  })

  test('keeps the latest lines only', () => {
    const log = new ActionLog(path.join(tmp(), 'actions.jsonl'))
    for (let i = 0; i < ACTION_LOG_MAX + 50; i++) log.record(entry(`c${i}`))
    const lines = fs.readFileSync(log.file, 'utf8').trim().split('\n')
    expect(lines.length).toBeLessThanOrEqual(ACTION_LOG_MAX)
    expect(log.recent(1)[0].command).toBe(`c${ACTION_LOG_MAX + 49}`)
  })

  test('skips broken lines', () => {
    const file = path.join(tmp(), 'actions.jsonl')
    fs.writeFileSync(file, '{"at":1,"by":"haru","command":"a","class":"ask","result":"ok"}\n{"at":2,"by\n')
    expect(new ActionLog(file).recent().map((e) => e.command)).toEqual(['a'])
  })

  test('makes the folder when it is missing', () => {
    const file = path.join(tmp(), 'deep', 'er', 'actions.jsonl')
    new ActionLog(file).record(entry('x'))
    expect(fs.existsSync(file)).toBe(true)
  })
})
