import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_CONFIG,
  DEFAULT_MEMORY,
  JsonStore,
  type Config
} from '../../src/main/store/jsonStore'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-store-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('returns defaults for missing file', () => {
  const s = new JsonStore(path.join(dir, 'a.json'), DEFAULT_MEMORY)
  expect(s.get()).toEqual({ lastProject: null, approvedCommands: {} })
})

test('returns defaults for corrupt file', () => {
  const f = path.join(dir, 'a.json')
  fs.writeFileSync(f, '{not json')
  expect(new JsonStore(f, DEFAULT_MEMORY).get()).toEqual(DEFAULT_MEMORY)
})

test('update persists immediately, creating parent dir, and reloads', () => {
  const f = path.join(dir, 'sub', 'm.json')
  const s = new JsonStore(f, DEFAULT_MEMORY)
  s.update((m) => {
    m.lastProject = 'C:/d/x'
    m.approvedCommands['C:/d/x'] = ['npm run dev']
  })
  const again = new JsonStore(f, DEFAULT_MEMORY).get()
  expect(again).toEqual({ lastProject: 'C:/d/x', approvedCommands: { 'C:/d/x': ['npm run dev'] } })
  expect(fs.existsSync(f + '.tmp')).toBe(false)
})

test('update does not mutate shared defaults', () => {
  const f = path.join(dir, 'm.json')
  new JsonStore(f, DEFAULT_MEMORY).update((m) => {
    m.approvedCommands['p'] = ['x']
  })
  expect(DEFAULT_MEMORY.approvedCommands).toEqual({})
})

test('loaded values are merged over defaults so new keys get defaults', () => {
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, JSON.stringify({ hotkey: 'Alt+H' }))
  const c: Config = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get()
  expect(c.hotkey).toBe('Alt+H')
  expect(c.projectRoots).toEqual([path.join('C:/Users/me', 'Desktop')])
  expect(c.characterImage).toBeNull()
})

test('DEFAULT_CONFIG basics', () => {
  const c = DEFAULT_CONFIG('C:/Users/me')
  expect(c.hotkey).toBe('Control+Shift+Space')
  expect(Array.isArray(c.shortcutDirs)).toBe(true)
})
