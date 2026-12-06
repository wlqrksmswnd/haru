import { expect, test } from 'vitest'
import { fakeExec } from '../helpers'
import {
  findPortOwner,
  killPortTool,
  checkPortTool,
  killProcessTree
} from '../../src/main/tools/ports'
import { runPowerShell } from '../../src/main/shell'

const OWNER = '{"Id":18244,"ProcessName":"node"}'

test('runPowerShell passes script as a single -Command arg', async () => {
  const exec = fakeExec()
  await runPowerShell(exec, 'Get-Date')
  const { file, args } = exec.calls[0]
  expect(file).toBe('powershell.exe')
  expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
  expect(args).toHaveLength(4)
  expect(args[3]).toContain('[Console]::OutputEncoding=[Text.Encoding]::UTF8;')
  expect(args[3]).toContain('Get-Date')
})

test('findPortOwner parses PowerShell JSON', async () => {
  const exec = fakeExec({ stdout: OWNER })
  expect(await findPortOwner(exec, 3000)).toEqual({ pid: 18244, name: 'node' })
  expect(exec.calls[0].args[3]).toContain('-LocalPort 3000')
})

test('findPortOwner empty output -> null', async () => {
  expect(await findPortOwner(fakeExec({ stdout: '  \n' }), 3000)).toBeNull()
})

test.each(['oops', '{"Id":"x","ProcessName":"node"}', '[]', 'null'])(
  'findPortOwner throws on unparsable or wrong-shaped output %s',
  async (stdout) => {
    await expect(findPortOwner(fakeExec({ stdout }), 3000)).rejects.toThrow()
  }
)

test('checkPortTool lookup failure -> bubble, not "free"', async () => {
  const out = await checkPortTool(fakeExec({ stdout: 'oops' }), 3000)
  expect(out).toEqual({ present: { kind: 'bubble', text: '3000번 포트를 확인하지 못했어요' } })
})

test('killPortTool lookup failure -> bubble, no confirm, no taskkill', async () => {
  const exec = fakeExec({ stdout: 'oops' })
  const out = await killPortTool(exec, 3000)
  expect(out).toEqual({ present: { kind: 'bubble', text: '3000번 포트를 확인하지 못했어요' } })
  expect(exec.calls.some((c) => c.file === 'taskkill')).toBe(false)
})

test('findPortOwner: no listener exits 1 with nothing on stderr (PowerShell 5.1) -> null', async () => {
  // Get-NetTCPConnection -ErrorAction SilentlyContinue still sets $? = false when nothing matches
  expect(await findPortOwner(fakeExec({ code: 1, stdout: '', stderr: '' }), 3000)).toBeNull()
})

test('findPortOwner throws when powershell fails with empty output', async () => {
  await expect(findPortOwner(fakeExec({ code: 1, stderr: 'x' }), 3000)).rejects.toThrow()
})

test.each([0, 65536, -1, 1.5, NaN])(
  'findPortOwner rejects bad port %s without running',
  async (p) => {
    const exec = fakeExec({ stdout: OWNER })
    await expect(findPortOwner(exec, p)).rejects.toThrow()
    expect(exec.calls).toHaveLength(0)
  }
)

test('checkPortTool in use', async () => {
  const out = await checkPortTool(fakeExec({ stdout: OWNER }), 3000)
  expect(out).toEqual({
    present: { kind: 'bubble', text: '3000번 포트는 node가 쓰고 있어요 (PID 18244)' }
  })
})

test('checkPortTool free', async () => {
  const out = await checkPortTool(fakeExec({ stdout: '' }), 3000)
  expect(out).toEqual({ present: { kind: 'bubble', text: '3000번 포트는 비어 있어요' } })
})

test('checkPortTool bad port -> bubble, no exec', async () => {
  const exec = fakeExec({ stdout: OWNER })
  const out = await checkPortTool(exec, 70000)
  expect(out).toEqual({ present: { kind: 'bubble', text: '포트 번호가 이상해요: 70000' } })
  expect(exec.calls).toHaveLength(0)
})

test('killPortTool bad port -> bubble, no exec', async () => {
  const exec = fakeExec({ stdout: OWNER })
  const out = await killPortTool(exec, 0)
  expect(out).toEqual({ present: { kind: 'bubble', text: '포트 번호가 이상해요: 0' } })
  expect(exec.calls).toHaveLength(0)
})

test('killPortTool returns confirm; run() calls taskkill', async () => {
  const exec = fakeExec((file) => (file === 'powershell.exe' ? { stdout: OWNER } : {}))
  const out = await killPortTool(exec, 3000)
  if (!('confirm' in out)) throw new Error('expected confirm')
  const prompt = out.confirm.prompt
  if (prompt.kind !== 'card') throw new Error('expected card')
  expect(prompt.title).toBe('3000번 포트 프로세스 종료')
  const values = prompt.rows.map((r) => r.value).join(' ')
  expect(values).toContain('node')
  expect(values).toContain('18244')
  expect(prompt.actions?.map((a) => a.id)).toEqual(['yes', 'no'])
  const before = exec.calls.length
  expect(await out.confirm.run()).toEqual({ kind: 'bubble', text: '종료했어요' })
  // C1d: the owner is looked up again right before killing, then taskkill runs
  expect(exec.calls.length).toBe(before + 2)
  expect(exec.calls.at(-2)?.file).toBe('powershell.exe')
  expect(exec.calls.at(-1)).toEqual({ file: 'taskkill', args: ['/PID', '18244', '/T', '/F'] })
})

test.each([
  ['a different pid', '{"Id":999,"ProcessName":"node"}'],
  ['a different name', '{"Id":18244,"ProcessName":"chrome"}'],
  ['nobody (port now free)', '']
])('killPortTool run() does not kill when the port owner changed to %s', async (_, now) => {
  let lookups = 0
  const exec = fakeExec((file) =>
    file === 'powershell.exe' ? { stdout: lookups++ === 0 ? OWNER : now } : {}
  )
  const out = await killPortTool(exec, 3000)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(await out.confirm.run()).toEqual({
    kind: 'bubble',
    text: '포트 사용자가 바뀌어서 종료하지 않았어요'
  })
  expect(exec.calls.some((c) => c.file === 'taskkill')).toBe(false)
})

test('killPortTool run() does not kill when the re-check fails', async () => {
  let lookups = 0
  const exec = fakeExec((file) =>
    file === 'powershell.exe' ? { stdout: lookups++ === 0 ? OWNER : 'oops' } : {}
  )
  const out = await killPortTool(exec, 3000)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(await out.confirm.run()).toEqual({
    kind: 'bubble',
    text: '3000번 포트를 확인하지 못했어요'
  })
  expect(exec.calls.some((c) => c.file === 'taskkill')).toBe(false)
})

test('killPortTool does not kill before confirmation', async () => {
  const exec = fakeExec({ stdout: OWNER })
  await killPortTool(exec, 3000)
  expect(exec.calls.some((c) => c.file === 'taskkill')).toBe(false)
})

test('killPortTool free port -> bubble, no confirm', async () => {
  const out = await killPortTool(fakeExec({ stdout: '' }), 3000)
  expect(out).toEqual({ present: { kind: 'bubble', text: '3000번 포트는 비어 있어요' } })
})

test('killPortTool run() reports failure when taskkill fails', async () => {
  const exec = fakeExec((file) =>
    file === 'powershell.exe' ? { stdout: OWNER } : { code: 1, stderr: 'access denied' }
  )
  const out = await killPortTool(exec, 3000)
  if (!('confirm' in out)) throw new Error('expected confirm')
  const res = await out.confirm.run()
  expect(res.kind).toBe('bubble')
  expect(res.kind === 'bubble' && res.text).toContain('종료하지 못했어요')
})

test('killProcessTree throws on nonzero exit', async () => {
  await expect(killProcessTree(fakeExec({ code: 128, stderr: 'x' }), 1)).rejects.toThrow()
})
