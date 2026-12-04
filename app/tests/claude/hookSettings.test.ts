import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  HOOK_MARK,
  defaultClaudeSettingsPath,
  hasHaruHooks,
  hookCommand,
  readClaudeSettings,
  withHaruHooks,
  withoutHaruHooks,
  writeClaudeSettings
} from '../../src/main/claude/hookSettings'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-claude-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

type Group = { matcher?: string; hooks: { type: string; command: string }[] }
const hooksOf = (s: Record<string, unknown>, ev: string): Group[] =>
  ((s.hooks as Record<string, Group[]>) ?? {})[ev] ?? []

test('hookCommand has mark, port, token and never fails', () => {
  const c = hookCommand('Stop', 47615, 'abc123')
  expect(c).toContain(HOOK_MARK)
  expect(c).toContain('curl.exe')
  expect(c).toContain('http://127.0.0.1:47615/haru-notify/stop')
  expect(c).toContain('X-Haru-Token: abc123')
  expect(c).toContain('--connect-timeout 1')
  expect(c).toContain('-m 2')
  expect(c.endsWith('|| exit 0')).toBe(true)
  expect(c).not.toMatch(/Desktop|Haru\\|app\\/) // no repository path
  expect(hookCommand('Notification', 1, 't')).toContain('/haru-notify/notification')
})

test('adds Stop and Notification', () => {
  const s = withHaruHooks({}, 47615, 'tok')
  expect(hooksOf(s, 'Stop')).toEqual([
    { hooks: [{ type: 'command', command: hookCommand('Stop', 47615, 'tok') }] }
  ])
  expect(hooksOf(s, 'Notification')).toEqual([
    { hooks: [{ type: 'command', command: hookCommand('Notification', 47615, 'tok') }] }
  ])
})

test('keeps other hooks and keys', () => {
  const mine: Group = { matcher: '', hooks: [{ type: 'command', command: 'echo done' }] }
  const before = {
    permissions: { allow: ['Bash(ls)'] },
    hooks: { Stop: [mine], PreToolUse: [mine] }
  }
  const copy = structuredClone(before)
  const on = withHaruHooks(before, 1, 't')
  expect(before).toEqual(copy) // input untouched
  expect(on.permissions).toEqual({ allow: ['Bash(ls)'] })
  expect(hooksOf(on, 'Stop')[0]).toEqual(mine)
  expect(hooksOf(on, 'Stop')).toHaveLength(2)
  expect(hooksOf(on, 'PreToolUse')).toEqual([mine])
  expect(withoutHaruHooks(on)).toEqual(before)
})

test('adding twice keeps one (and takes the new port)', () => {
  const s = withHaruHooks(withHaruHooks({}, 1, 't'), 2, 't')
  expect(hooksOf(s, 'Stop')).toHaveLength(1)
  expect(hooksOf(s, 'Stop')[0].hooks[0].command).toContain('127.0.0.1:2/')
})

test('remove takes only haru hooks and empty containers', () => {
  const mixed: Group = {
    hooks: [
      { type: 'command', command: 'echo other' },
      { type: 'command', command: `x ${HOOK_MARK} y` }
    ]
  }
  const s = { model: 'opus', hooks: { Stop: [mixed], Notification: [{ hooks: [mixed.hooks[1]] }] } }
  expect(withoutHaruHooks(s)).toEqual({
    model: 'opus',
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }] }
  })
  expect(withoutHaruHooks(withHaruHooks({ model: 'opus' }, 1, 't'))).toEqual({ model: 'opus' })
})

test('hasHaruHooks', () => {
  expect(hasHaruHooks({})).toBe(false)
  expect(hasHaruHooks(null)).toBe(false)
  expect(
    hasHaruHooks({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo' }] }] } })
  ).toBe(false)
  expect(hasHaruHooks(withHaruHooks({}, 1, 't'))).toBe(true)
})

test('missing file → empty settings', () => {
  expect(readClaudeSettings(path.join(dir, 'nope.json'))).toEqual({ ok: true, settings: {} })
})

test('reads BOM', () => {
  const f = path.join(dir, 'settings.json')
  fs.writeFileSync(f, '\uFEFF{"model":"opus"}', 'utf8')
  expect(readClaudeSettings(f)).toEqual({ ok: true, settings: { model: 'opus' } })
})

test('invalid json is left alone', () => {
  const f = path.join(dir, 'settings.json')
  fs.writeFileSync(f, '{ broken', 'utf8')
  expect(readClaudeSettings(f)).toEqual({ ok: false, reason: 'invalid' })
  expect(fs.readFileSync(f, 'utf8')).toBe('{ broken')
})

test('shapes Haru would have to overwrite count as invalid', () => {
  const f = path.join(dir, 'settings.json')
  for (const text of [
    '[]',
    '3',
    '{"hooks":[]}',
    '{"hooks":{"Stop":{}}}',
    '{"hooks":{"Notification":"x"}}'
  ]) {
    fs.writeFileSync(f, text, 'utf8')
    expect(readClaudeSettings(f)).toEqual({ ok: false, reason: 'invalid' })
  }
})

test('write makes a backup and is atomic', () => {
  const f = path.join(dir, 'settings.json')
  fs.writeFileSync(f, '{"model":"opus"}', 'utf8')
  writeClaudeSettings(f, { model: 'sonnet' })
  expect(fs.readFileSync(`${f}.haru-bak`, 'utf8')).toBe('{"model":"opus"}')
  expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ model: 'sonnet' })
  expect(fs.readFileSync(f, 'utf8')).toBe('{\n  "model": "sonnet"\n}\n')
  expect(fs.existsSync(`${f}.tmp`)).toBe(false)
})

test('write creates the folder and needs no backup for a new file', () => {
  const f = path.join(dir, '.claude', 'settings.json')
  writeClaudeSettings(f, { a: 1 })
  expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ a: 1 })
  expect(fs.existsSync(`${f}.haru-bak`)).toBe(false)
})

test('defaultClaudeSettingsPath', () => {
  expect(defaultClaudeSettingsPath('C:\\Users\\me')).toBe('C:\\Users\\me\\.claude\\settings.json')
})

test("the user's own empty entries survive turning hooks on and off", () => {
  // An empty "hooks": {} or "Stop": [] that Haru then filled cannot be told apart from one
  // Haru created, so it goes on toggle-off; empties Haru never touched always stay.
  for (const before of [
    { hooks: { PreToolUse: [] } },
    { model: 'opus', hooks: { PreToolUse: [], Stop: [{ hooks: [] }] } },
    { hooks: { PreToolUse: [{ hooks: [] }] } }
  ]) {
    const copy = structuredClone(before)
    const on = withHaruHooks(before, 1, 't')
    expect(hasHaruHooks(on)).toBe(true)
    expect(withoutHaruHooks(on)).toEqual(copy)
    expect(withoutHaruHooks(before)).toEqual(copy) // nothing of Haru's: nothing changes
  }
  expect(withoutHaruHooks({ hooks: {} })).toEqual({ hooks: {} })
})

test('the backup keeps the file as it was before Haru first wrote it', () => {
  const f = path.join(dir, 'settings.json')
  fs.writeFileSync(f, '{"model":"opus"}', 'utf8')
  writeClaudeSettings(f, { model: 'sonnet' })
  writeClaudeSettings(f, { model: 'haiku' })
  expect(fs.readFileSync(`${f}.haru-bak`, 'utf8')).toBe('{"model":"opus"}')
})
