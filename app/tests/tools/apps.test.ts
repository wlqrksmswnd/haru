import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fakeExec } from '../helpers'
import { APP_ALIASES, findShortcut, hasShortcutNamed, launchAppTool, listShortcutNames } from '../../src/main/tools/apps'

let tmp: string
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'haru-apps-'))
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

test('aliases', () => {
  expect(APP_ALIASES['디스코드']).toBe('Discord')
  expect(APP_ALIASES['디코']).toBe('Discord')
  expect(APP_ALIASES['크롬']).toBe('Google Chrome')
  expect(APP_ALIASES['스팀']).toBe('Steam')
  expect(APP_ALIASES['스포티파이']).toBe('Spotify')
  expect(APP_ALIASES['브이에스코드']).toBe('Visual Studio Code')
})

test('findShortcut matches alias case-insensitively', async () => {
  await writeFile(path.join(tmp, 'discord.lnk'), '')
  expect(await findShortcut('디스코드', [tmp])).toBe(path.join(tmp, 'discord.lnk'))
})

test('findShortcut searches recursively and by original name', async () => {
  await mkdir(path.join(tmp, 'sub', 'deep'), { recursive: true })
  await writeFile(path.join(tmp, 'sub', 'deep', 'Notepad++.lnk'), '')
  await writeFile(path.join(tmp, 'sub', 'readme.txt'), '')
  expect(await findShortcut('notepad++', [tmp])).toBe(
    path.join(tmp, 'sub', 'deep', 'Notepad++.lnk')
  )
})

test('findShortcut ignores non-lnk, missing dirs, returns null on miss', async () => {
  await writeFile(path.join(tmp, 'Discord.txt'), '')
  expect(await findShortcut('디스코드', [path.join(tmp, 'nope'), tmp])).toBeNull()
})

test('findShortcut prefers "X.lnk" over "X 제거.lnk" even when the uninstaller comes first', async () => {
  await mkdir(path.join(tmp, 'A'))
  await mkdir(path.join(tmp, 'B'))
  await writeFile(path.join(tmp, 'A', 'WizTree 제거.lnk'), '')
  await writeFile(path.join(tmp, 'B', 'WizTree.lnk'), '')
  expect(await findShortcut('wiztree', [tmp])).toBe(path.join(tmp, 'B', 'WizTree.lnk'))
})

test.each([
  'Install Additional Tools for Node.js.lnk',
  'Uninstall Node.js.lnk',
  'Node.js 삭제.lnk',
  'Node.js Setup.lnk'
])('findShortcut never returns an installer/uninstaller: %s', async (name) => {
  await writeFile(path.join(tmp, name), '')
  expect(await findShortcut('node.js', [tmp])).toBeNull()
})

test('findShortcut allows an installer when the needle asks for it', async () => {
  await writeFile(path.join(tmp, 'Uninstall Node.js.lnk'), '')
  expect(await findShortcut('uninstall node', [tmp])).toBe(path.join(tmp, 'Uninstall Node.js.lnk'))
})

test('findShortcut: exact beats substring regardless of walk order', async () => {
  await mkdir(path.join(tmp, 'A'))
  await writeFile(path.join(tmp, 'A', 'Steam Support.lnk'), '')
  await writeFile(path.join(tmp, 'Steam.lnk'), '')
  expect(await findShortcut('스팀', [tmp])).toBe(path.join(tmp, 'Steam.lnk'))
})

test('findShortcut: prefix beats substring', async () => {
  await mkdir(path.join(tmp, 'A'))
  await writeFile(path.join(tmp, 'A', 'Open Discord Helper.lnk'), '')
  await writeFile(path.join(tmp, 'Discord PTB.lnk'), '')
  expect(await findShortcut('디스코드', [tmp])).toBe(path.join(tmp, 'Discord PTB.lnk'))
})

test('launchAppTool unknown app', async () => {
  const exec = fakeExec()
  const out = await launchAppTool(exec, '뭔앱', [tmp])
  expect(out).toEqual({ present: { kind: 'bubble', text: "'뭔앱' 바로가기를 못 찾았어요" }, miss: true })
  expect(exec.calls).toHaveLength(0)
})

test('launchAppTool starts shortcut via Start-Process', async () => {
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  const exec = fakeExec()
  const out = await launchAppTool(exec, '디스코드', [tmp])
  expect(out).toEqual({ present: { kind: 'bubble', text: '디스코드 켰어요' }, ok: true })
  expect(exec.calls[0].file).toBe('powershell.exe')
  expect(exec.calls[0].args[3]).toContain(
    `Start-Process -FilePath '${path.join(tmp, 'Discord.lnk')}'`
  )
})

test('launchAppTool escapes single quotes in path', async () => {
  const dir = path.join(tmp, "it's")
  await mkdir(dir)
  await writeFile(path.join(dir, 'Steam.lnk'), '')
  const exec = fakeExec()
  await launchAppTool(exec, '스팀', [tmp])
  const escaped = path.join(dir, 'Steam.lnk').replace(/'/g, "''")
  expect(exec.calls[0].args[3]).toContain(`-FilePath '${escaped}'`)
})

test('launchAppTool reports failure when PowerShell fails', async () => {
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  const out = await launchAppTool(fakeExec({ code: 1, stderr: 'boom' }), '디스코드', [tmp])
  expect(out).toEqual({ present: { kind: 'bubble', text: '디스코드 켜기에 실패했어요' } })
})

test.each(['‘', '’', '‚', '‛'])('launchAppTool doubles typographic quote U+%#', async (q) => {
  await writeFile(path.join(tmp, `Don${q}t Starve.lnk`), '')
  const exec = fakeExec()
  await launchAppTool(exec, `Don${q}t Starve`, [tmp])
  expect(exec.calls[0].args[3]).toContain(
    `-FilePath '${path.join(tmp, `Don${q}${q}t Starve.lnk`)}'`
  )
})

test('launchApp uses learned alias', async () => {
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  const exec = fakeExec()
  const out = await launchAppTool(exec, '디 코', [tmp], { 디코: 'Discord' })
  expect(out).toEqual({ present: { kind: 'bubble', text: '디 코 켰어요' }, ok: true })
  expect(exec.calls[0].args[3]).toContain(path.join(tmp, 'Discord.lnk'))
})

test('launchApp miss flag when not found', async () => {
  const out = await launchAppTool(fakeExec(), '디코', [tmp], { 디코: 'Nothing' })
  expect(out).toMatchObject({ miss: true })
  expect(out).not.toHaveProperty('ok')
})

test('launchApp ok flag on success, neither flag on failure', async () => {
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  expect(await launchAppTool(fakeExec(), 'Discord', [tmp])).toMatchObject({ ok: true })
  const failed = await launchAppTool(fakeExec({ code: 1 }), 'Discord', [tmp])
  expect(failed).not.toHaveProperty('ok')
  expect(failed).not.toHaveProperty('miss')
})

test('listShortcutNames skips installers, dedupes, caps 300', async () => {
  await mkdir(path.join(tmp, 'A'))
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  await writeFile(path.join(tmp, 'A', 'Discord.lnk'), '')
  await writeFile(path.join(tmp, 'A', 'Uninstall Discord.lnk'), '')
  await writeFile(path.join(tmp, 'A', 'Blender.lnk'), '')
  await writeFile(path.join(tmp, 'A', 'notes.txt'), '')
  expect(await listShortcutNames([tmp, path.join(tmp, 'missing')])).toEqual(['Blender', 'Discord'])

  await mkdir(path.join(tmp, 'many'))
  for (let i = 0; i < 310; i++) {
    await writeFile(path.join(tmp, 'many', `App${String(i).padStart(3, '0')}.lnk`), '')
  }
  const names = await listShortcutNames([tmp])
  expect(names).toHaveLength(300)
  expect(names[0]).toBe('App000')
})

test('learned alias that is itself a built-in alias name resolves through it', async () => {
  await writeFile(path.join(tmp, 'Google Chrome.lnk'), '')
  const out = await launchAppTool(fakeExec(), '디코', [tmp], { 디코: '크롬' })
  expect(out).toMatchObject({ ok: true })
})

test('"VS 코드" finds VS Code (aliases ignore spaces and case)', async () => {
  await writeFile(path.join(tmp, 'Visual Studio Code.lnk'), '')
  for (const said of ['VS 코드', 'vs코드', '브이에스 코드'])
    expect(await findShortcut(said, [tmp])).toBe(path.join(tmp, 'Visual Studio Code.lnk'))
})

test('hasShortcutNamed: the whole name or its alias only, never a part (stage 3.5-8)', async () => {
  await writeFile(path.join(tmp, '넷플릭스.lnk'), '')
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  await writeFile(path.join(tmp, 'Microsoft Word 2016.lnk'), '')
  expect(await hasShortcutNamed('넷플릭스', [tmp])).toBe(true)
  expect(await hasShortcutNamed('디코', [tmp])).toBe(true)
  expect(await hasShortcutNamed('word', [tmp])).toBe(false)
  expect(await hasShortcutNamed('아이유 좋은 날', [tmp])).toBe(false)
})
