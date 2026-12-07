import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { findClaude, listWorkFiles, oldRunDirs } from '../../src/main/agent/agentFs'

test('findClaude: native install, then npm, then PATH; none → null', () => {
  const npm = 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'
  const base = { home: 'C:\\Users\\u', appData: 'C:\\Users\\u\\AppData\\Roaming', pathEnv: 'C:\\bin;"D:\\tools"' }
  expect(findClaude({ ...base, exists: (p) => p === npm || p === 'C:\\Users\\u\\.local\\bin\\claude.exe' })).toBe(
    'C:\\Users\\u\\.local\\bin\\claude.exe'
  )
  expect(findClaude({ ...base, exists: (p) => p === npm })).toBe(npm)
  expect(findClaude({ ...base, exists: (p) => p === 'D:\\tools\\claude.exe' })).toBe('D:\\tools\\claude.exe')
  expect(findClaude({ ...base, exists: () => false })).toBeNull()
})

test('listWorkFiles: files one level deep, newest first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-agent-'))
  try {
    fs.writeFileSync(path.join(dir, 'old.md'), 'a')
    fs.utimesSync(path.join(dir, 'old.md'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    fs.mkdirSync(path.join(dir, 'sub', 'deep'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'sub', 'new.pdf'), 'b')
    fs.writeFileSync(path.join(dir, 'sub', 'deep', 'hidden.txt'), 'c')
    expect(await listWorkFiles(dir)).toEqual([path.join(dir, 'sub', 'new.pdf'), path.join(dir, 'old.md')])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('oldRunDirs: only run folders older than 30 days', () => {
  const now = new Date(2026, 11, 7, 10, 0, 0)
  expect(oldRunDirs(['20261101-090000', '20261110-090000', 'notes', '20261207-095959'], now)).toEqual(['20261101-090000'])
})
