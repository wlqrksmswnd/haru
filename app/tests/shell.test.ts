import { expect, test } from 'vitest'
import { realExec } from '../src/main/shell'

// Runs node itself (not PowerShell): what realExec reports when a program ran and exited non-zero.
test('a program that exits 1 quietly keeps an empty stderr', async () => {
  const res = await realExec(process.execPath, ['-e', 'process.exit(1)'])
  expect(res).toEqual({ stdout: '', stderr: '', code: 1 })
})

test("a program's own stderr is kept", async () => {
  const res = await realExec(process.execPath, ['-e', "process.stderr.write('boom'); process.exit(2)"])
  expect(res).toEqual({ stdout: '', stderr: 'boom', code: 2 })
})

test('a program that cannot start says why', async () => {
  const res = await realExec('haru-no-such-program-xyz.exe', [])
  expect(res.code).toBe(1)
  expect(res.stderr).toMatch(/ENOENT/)
})
