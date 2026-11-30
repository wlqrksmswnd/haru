import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fakeExec } from '../helpers'
import { APP_ALIASES, findShortcut, launchAppTool } from '../../src/main/tools/apps'

let tmp: string
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'haru-apps-'))
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

test('aliases', () => {
  expect(APP_ALIASES['디스코드']).toBe('Discord')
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

test('launchAppTool unknown app', async () => {
  const exec = fakeExec()
  const out = await launchAppTool(exec, '뭔앱', [tmp])
  expect(out).toEqual({ present: { kind: 'bubble', text: "'뭔앱' 바로가기를 못 찾았어요" } })
  expect(exec.calls).toHaveLength(0)
})

test('launchAppTool starts shortcut via Start-Process', async () => {
  await writeFile(path.join(tmp, 'Discord.lnk'), '')
  const exec = fakeExec()
  const out = await launchAppTool(exec, '디스코드', [tmp])
  expect(out).toEqual({ present: { kind: 'bubble', text: '디스코드 켰어요' } })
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
