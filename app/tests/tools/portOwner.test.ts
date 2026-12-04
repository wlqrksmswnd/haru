import { expect, test, vi } from 'vitest'
import { fakeExec } from '../helpers'
import {
  checkPortTool,
  killPortTool,
  ownerProject,
  processChain,
  type PortContext,
  type ProcInfo
} from '../../src/main/tools/ports'
import type { ToolOutcome } from '../../src/main/commands/types'

const blog = { name: 'blog', path: 'C:\\p\\blog' }
const blogApi = { name: 'api', path: 'C:\\p\\blog\\api' }
const blog2 = { name: 'blog2', path: 'C:\\p\\blog2' }
const haru = { name: 'Haru', path: 'C:\\Users\\me\\Desktop\\Haru' }

const OWNER = '{"Id":18244,"ProcessName":"node"}'
const chainJson = (procs: ProcInfo[]): string => JSON.stringify(procs)
const proc = (pid: number, parentPid: number, commandLine: string): ProcInfo => ({
  pid,
  parentPid,
  commandLine
})

/** powershell calls: the port lookup answers OWNER, the chain lookup answers `chain`. */
function execWith(chain: ProcInfo[] | string, ownerNow: string[] = []) {
  let lookups = 0
  return fakeExec((file, args) => {
    if (file !== 'powershell.exe') return {}
    const script = args.at(-1) ?? ''
    if (script.includes('Win32_Process'))
      return { stdout: typeof chain === 'string' ? chain : chainJson(chain) }
    const now = lookups === 0 ? OWNER : (ownerNow[lookups - 1] ?? OWNER)
    lookups++
    return { stdout: now }
  })
}
const ctxOf =
  (c: Partial<PortContext> = {}) =>
  (): PortContext => ({
    owned: new Map(),
    projects: [blog, blogApi, blog2, haru],
    ...c
  })

test('processChain parses json and returns [] on failure', async () => {
  const procs = [proc(18244, 900, 'node vite'), proc(900, 4, 'powershell.exe')]
  const exec = fakeExec({ stdout: chainJson(procs) })
  expect(await processChain(exec, 18244)).toEqual(procs)
  const script = exec.calls[0].args.at(-1) ?? ''
  expect(script).toContain('18244')
  expect(script).toContain('Win32_Process')
  // a single object (PowerShell unwraps one-element arrays) and null command lines
  expect(
    await processChain(fakeExec({ stdout: '{"pid":5,"parentPid":1,"commandLine":null}' }), 5)
  ).toEqual([proc(5, 1, '')])
  expect(await processChain(fakeExec({ stdout: 'oops' }), 1)).toEqual([])
  expect(await processChain(fakeExec({ code: 1, stdout: '' }), 1)).toEqual([])
  expect(await processChain(fakeExec({ stdout: '[{"pid":"x"}]' }), 1)).toEqual([])
})

test('ownerProject prefers haru-owned', () => {
  const chain = [proc(18244, 900, 'node C:\\p\\blog2\\x.js'), proc(900, 1, 'powershell')]
  expect(ownerProject(chain, ctxOf({ owned: new Map([[900, haru]]) })())).toEqual({
    project: haru,
    owned: true
  })
})

test('ownerProject matches command line path, longest first', () => {
  const chain = [
    proc(1, 2, '"C:\\Program Files\\nodejs\\node.exe" c:/p/blog/api/node_modules/.bin/vite')
  ]
  expect(ownerProject(chain, ctxOf()())).toEqual({ project: blogApi, owned: false })
  // a parent's command line counts too; blog2 is not mistaken for blog
  const viaParent = [
    proc(1, 2, 'node server.js'),
    proc(2, 3, 'cmd /c cd /d C:\\p\\blog2 && npm start')
  ]
  expect(ownerProject(viaParent, ctxOf()())).toEqual({ project: blog2, owned: false })
  expect(ownerProject([proc(1, 2, 'node C:\\p\\blog\\index.js')], ctxOf()())).toEqual({
    project: blog,
    owned: false
  })
})

test('ownerProject null when nothing matches', () => {
  expect(ownerProject([proc(1, 2, 'node C:\\other\\x.js')], ctxOf()())).toBeNull()
  expect(ownerProject([], ctxOf()())).toBeNull()
  expect(ownerProject([proc(1, 2, 'node C:\\p\\blogx\\a.js')], ctxOf()())).toBeNull()
})

test('checkPort says project', async () => {
  const exec = execWith([proc(18244, 1, 'node C:\\p\\blog\\node_modules\\vite\\bin\\vite.js')])
  expect(await checkPortTool(exec, 3000, ctxOf())).toEqual({
    present: { kind: 'bubble', text: '3000번 포트는 blog의 node가 쓰고 있어요 (PID 18244)' }
  })
})

test('checkPort without match keeps old text and never shows command line', async () => {
  const exec = execWith([proc(18244, 1, 'node C:\\secret\\token=abc.js')])
  const out = await checkPortTool(exec, 3000, ctxOf())
  expect(out).toEqual({
    present: { kind: 'bubble', text: '3000번 포트는 node가 쓰고 있어요 (PID 18244)' }
  })
  // the chain lookup failing changes nothing either
  expect(await checkPortTool(execWith('oops'), 3000, ctxOf())).toEqual(out)
})

test('killPort card has project row', async () => {
  const exec = execWith([proc(18244, 1, 'node C:\\p\\blog\\x.js')])
  const out = await killPortTool(exec, 3000, ctxOf())
  if (!('confirm' in out)) throw new Error('expected confirm')
  const card = out.confirm.prompt
  if (card.kind !== 'card') throw new Error('expected card')
  expect(card.title).toBe('3000번 포트 프로세스 종료')
  expect(card.rows[0]).toEqual({ label: '프로젝트', value: 'blog' })
  expect(card.rows.map((r) => r.value).join(' ')).not.toContain('x.js')
  expect(await out.confirm.run()).toEqual({ kind: 'bubble', text: '종료했어요' })
  expect(exec.calls.at(-1)).toEqual({ file: 'taskkill', args: ['/PID', '18244', '/T', '/F'] })
})

test('killPort on haru server stops it through the manager', async () => {
  const exec = execWith([proc(18244, 900, 'node vite'), proc(900, 1, 'powershell')])
  const stopServer = vi.fn(async (): Promise<ToolOutcome> => ({
    present: { kind: 'bubble', text: 'blog 서버 껐어요' }
  }))
  const out = await killPortTool(exec, 3000, ctxOf({ owned: new Map([[900, blog]]) }), stopServer)
  if (!('confirm' in out)) throw new Error('expected confirm')
  const card = out.confirm.prompt
  if (card.kind !== 'card') throw new Error('expected card')
  expect(card.title).toBe('blog 서버를 끌까요?')
  expect(card.rows[0]).toEqual({ label: '프로젝트', value: 'blog' })
  expect(stopServer).not.toHaveBeenCalled()
  expect(await out.confirm.run()).toEqual({ kind: 'bubble', text: 'blog 서버 껐어요' })
  expect(stopServer).toHaveBeenCalledWith(blog)
  expect(exec.calls.some((c) => c.file === 'taskkill')).toBe(false)
})

test('killPort on haru server does not stop it when the port owner changed', async () => {
  const exec = execWith(
    [proc(18244, 900, 'node vite'), proc(900, 1, 'powershell')],
    ['{"Id":555,"ProcessName":"node"}']
  )
  const stopServer = vi.fn(async (): Promise<ToolOutcome> => ({
    present: { kind: 'bubble', text: 'x' }
  }))
  const out = await killPortTool(exec, 3000, ctxOf({ owned: new Map([[900, blog]]) }), stopServer)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(await out.confirm.run()).toEqual({
    kind: 'bubble',
    text: '포트 사용자가 바뀌어서 종료하지 않았어요'
  })
  expect(stopServer).not.toHaveBeenCalled()
})
