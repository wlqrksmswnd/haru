import { expect, test } from 'vitest'
import { readGameBarList } from '../../src/main/game/gameBar'
import { fakeExec } from '../helpers'

test('reads the Game Bar paths as a lowercase set', async () => {
  const exec = fakeExec({ stdout: 'C:\\Games\\A\\a.exe\r\n\r\n"D:\\B\\B.EXE"\r\n' })
  const set = await readGameBarList(exec)
  expect([...set]).toEqual(['c:\\games\\a\\a.exe', 'd:\\b\\b.exe'])
  expect(exec.calls[0].file).toBe('powershell.exe')
  expect(exec.calls[0].args.join(' ')).toContain('GameConfigStore')
})

test('a failed read is an empty list', async () => {
  expect((await readGameBarList(fakeExec({ code: 1, stderr: 'no' }))).size).toBe(0)
  expect((await readGameBarList(fakeExec({ stdout: '' }))).size).toBe(0)
})
