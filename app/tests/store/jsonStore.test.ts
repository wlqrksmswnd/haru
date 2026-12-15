import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_CONFIG,
  DEFAULT_MEMORY,
  clampThreshold,
  clampCardSeconds,
  clampFontPx,
  clampOpacity,
  clampSize,
  migrateHotkeys,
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
  expect(s.get()).toEqual({
    lastProject: null,
    approvedCommands: {},
    characterPos: null,
    appAliases: {},
    projectAliases: {},
    claudeNotify: null,
    learnedPhrases: {},
    projectDescriptions: {},
    rules: [],
    macros: {},
    google: null,
    games: { include: [], exclude: [] },
    timers: [],
    routines: [],
    integrationTools: {}
  })
})

test('returns defaults for corrupt file', () => {
  const f = path.join(dir, 'a.json')
  fs.writeFileSync(f, '{not json')
  expect(new JsonStore(f, DEFAULT_MEMORY).get()).toEqual(DEFAULT_MEMORY)
})

test('file with a UTF-8 BOM (Notepad) loads', () => {
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, '\uFEFF' + JSON.stringify({ hotkey: 'Alt+H' }), 'utf8')
  const s = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me'))
  expect(s.get().hotkey).toBe('Alt+H')
  expect(s.loadError).toBeNull()
})

test('invalid JSON is moved aside to <name>.bad-<timestamp>, defaults used, loadError set', () => {
  const f = path.join(dir, 'config.json')
  // a hand-edited Windows path with an unescaped backslash: {"projectRoots": ["C:\Users"]}
  const broken = '{"projectRoots": ["C:\\Users"]}'
  fs.writeFileSync(f, broken)
  const s = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me'))
  expect(s.get().projectRoots).toEqual([path.join('C:/Users/me', 'Desktop')])
  expect(s.loadError).not.toBeNull()
  const bad = fs.readdirSync(dir).filter((n) => n.startsWith('config.json.bad-'))
  expect(bad).toHaveLength(1)
  expect(s.backupPath).toBe(path.join(dir, bad[0]))
  expect(fs.readFileSync(path.join(dir, bad[0]), 'utf8')).toBe(broken)
  expect(fs.existsSync(f)).toBe(false)
  // writing now cannot destroy the user's original
  s.update(() => {})
  expect(fs.readFileSync(path.join(dir, bad[0]), 'utf8')).toBe(broken)
})

test.each(['[1,2]', 'null', '"x"'])('non-object JSON %s is treated as bad too', (content) => {
  const f = path.join(dir, 'm.json')
  fs.writeFileSync(f, content)
  const s = new JsonStore(f, DEFAULT_MEMORY)
  expect(s.get()).toEqual(DEFAULT_MEMORY)
  expect(s.loadError).not.toBeNull()
  expect(fs.readdirSync(dir).some((n) => n.startsWith('m.json.bad-'))).toBe(true)
})

test('missing file is not an error', () => {
  const s = new JsonStore(path.join(dir, 'none.json'), DEFAULT_MEMORY)
  expect(s.loadError).toBeNull()
  expect(s.backupPath).toBeNull()
})

test('update persists immediately, creating parent dir, and reloads', () => {
  const f = path.join(dir, 'sub', 'm.json')
  const s = new JsonStore(f, DEFAULT_MEMORY)
  s.update((m) => {
    m.lastProject = 'C:/d/x'
    m.approvedCommands['C:/d/x'] = ['npm run dev']
  })
  const again = new JsonStore(f, DEFAULT_MEMORY).get()
  expect(again).toEqual({
    lastProject: 'C:/d/x',
    approvedCommands: { 'C:/d/x': ['npm run dev'] },
    characterPos: null,
    appAliases: {},
    projectAliases: {},
    claudeNotify: null,
    learnedPhrases: {},
    projectDescriptions: {},
    rules: [],
    macros: {},
    google: null,
    games: { include: [], exclude: [] },
    timers: [],
    routines: [],
    integrationTools: {}
  })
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
  expect(c.hotkey).toBe('F8')
  expect(c.hideHotkey).toBe('') // no hide key unless the user sets one (2026-12-06)
  expect(c.characterSize).toBe(140)
  expect(c.characterOpacity).toBe(1)
  expect(Array.isArray(c.shortcutDirs)).toBe(true)
})

test('clampThreshold: non-numbers fall back to 0.5, others clamp to 0.05..0.95', () => {
  expect(clampThreshold('x')).toBe(0.5)
  expect(clampThreshold(NaN)).toBe(0.5)
  expect(clampThreshold(Infinity)).toBe(0.5)
  expect(clampThreshold(0)).toBe(0.05)
  expect(clampThreshold(2)).toBe(0.95)
  expect(clampThreshold(0.3)).toBe(0.3)
})

test('old config.json without wake keys gets defaults', () => {
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, JSON.stringify({ hotkey: 'Alt+H' }))
  const c: Config = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get()
  expect(c.wakeWordEnabled).toBe(true)
  expect(c.wakeThreshold).toBe(0.5)
})

test('old config.json without safeMode is in safe mode', () => {
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, JSON.stringify({ hotkey: 'Alt+H' }))
  const c: Config = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get()
  expect(c.safeMode).toBe(true)
  expect(DEFAULT_CONFIG('C:/Users/me').safeMode).toBe(true)
})

test('memory defaults include empty alias maps', () => {
  expect(DEFAULT_MEMORY.appAliases).toEqual({})
  expect(DEFAULT_MEMORY.projectAliases).toEqual({})
  const f = path.join(dir, 'old.json')
  fs.writeFileSync(f, JSON.stringify({ lastProject: 'C:/x' }))
  expect(new JsonStore(f, DEFAULT_MEMORY).get().appAliases).toEqual({})
})

test('memory defaults include learnedPhrases (old file without the key)', () => {
  const f = path.join(dir, 'old.json')
  fs.writeFileSync(f, JSON.stringify({ lastProject: 'C:/d/x', appAliases: { 디코: 'Discord' } }))
  const m = new JsonStore(f, DEFAULT_MEMORY).get()
  expect(m.learnedPhrases).toEqual({})
  expect(m.appAliases).toEqual({ 디코: 'Discord' })
})

test('migrateHotkeys: undoes the stage-4 move (F7 listen, F8 hide) back to F8 listen, no hide key', () => {
  const moved = { ...DEFAULT_CONFIG('C:/Users/me'), hotkey: 'F7', hideHotkey: 'F8' }
  migrateHotkeys(moved)
  expect(moved).toMatchObject({ hotkey: 'F8', hideHotkey: '' })
  const custom = { ...DEFAULT_CONFIG('C:/Users/me'), hotkey: 'F7', hideHotkey: 'F9' }
  migrateHotkeys(custom)
  expect(custom).toMatchObject({ hotkey: 'F7', hideHotkey: 'F9' })
  const old = { ...DEFAULT_CONFIG('C:/Users/me'), hotkey: 'F8' }
  migrateHotkeys(old)
  expect(old).toMatchObject({ hotkey: 'F8', hideHotkey: '' })
})

test('old config.json without the new keys gets them', () => {
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, JSON.stringify({ hotkey: 'F8' }))
  const c: Config = new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get()
  expect(c.hotkey).toBe('F8')
  expect(c.hideHotkey).toBe('')
  expect(c.characterSize).toBe(140)
})

test('clampSize and clampOpacity', () => {
  expect(clampSize('x')).toBe(140)
  expect(clampSize(10)).toBe(80)
  expect(clampSize(999)).toBe(240)
  expect(clampSize(180)).toBe(180)
  expect(clampOpacity(undefined)).toBe(1)
  expect(clampOpacity(0)).toBe(0.2)
  expect(clampOpacity(0.6)).toBe(0.6)
  expect(clampOpacity(3)).toBe(1)
})

test('continuous listening is on by default, also for an old config.json', () => {
  expect(DEFAULT_CONFIG('C:/Users/me').continuousListening).toBe(true)
  const f = path.join(dir, 'c.json')
  fs.writeFileSync(f, JSON.stringify({ hotkey: 'F8', wakeWordEnabled: false }))
  expect(new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get().continuousListening).toBe(true)
  fs.writeFileSync(f, JSON.stringify({ continuousListening: false }))
  expect(new JsonStore(f, DEFAULT_CONFIG('C:/Users/me')).get().continuousListening).toBe(false)
})

test('sheet font size and card time are kept in range', () => {
  expect([clampFontPx('x'), clampFontPx(5), clampFontPx(99), clampFontPx(15.6)]).toEqual([14, 12, 20, 16])
  expect([clampCardSeconds(undefined), clampCardSeconds(1), clampCardSeconds(99), clampCardSeconds(6)]).toEqual([4, 3, 30, 6])
  expect(DEFAULT_CONFIG('C:/Users/me')).toMatchObject({ sheetFontSize: 14, resultCardSeconds: 4, sheetGlass: 'acrylic' })
})
