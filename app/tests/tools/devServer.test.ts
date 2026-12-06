import { expect, test, vi } from 'vitest'
import path from 'node:path'
import { fakeExec } from '../helpers'
import {
  DevServerManager,
  devServerArgs,
  extractUrl,
  serverScripts,
  type ChildLike,
  type Spawner
} from '../../src/main/tools/devServer'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import type { Exec } from '../../src/main/shell'
import type { Memory } from '../../src/main/store/jsonStore'

const project = { name: 'Path Mix', path: 'C:\\proj\\path-mix' }

class FakeChild implements ChildLike {
  lineCbs: ((l: string) => void)[] = []
  exitCbs: ((c: number | null) => void)[] = []
  constructor(public pid: number | undefined) {}
  onLine(cb: (l: string) => void): void {
    this.lineCbs.push(cb)
  }
  onExit(cb: (c: number | null) => void): void {
    this.exitCbs.push(cb)
  }
  emit(line: string): void {
    this.lineCbs.forEach((cb) => cb(line))
  }
  exit(code: number | null): void {
    this.exitCbs.forEach((cb) => cb(code))
  }
}

type Setup = {
  mgr: DevServerManager
  children: FakeChild[]
  spawned: { cmd: string; cwd: string; env?: Record<string, string> }[]
  exec: ReturnType<typeof fakeExec>
  mem: Memory
  notes: Presentation[]
}

function setup(
  opts: {
    approved?: boolean
    pkg?: unknown | (() => unknown)
    /** subfolder name → its package.json */
    subs?: Record<string, unknown>
    /** folders that have node_modules (default: all) */
    deps?: string[]
  } = {}
): Setup {
  const children: FakeChild[] = []
  const spawned: { cmd: string; cwd: string; env?: Record<string, string> }[] = []
  const spawn: Spawner = (cmd, cwd, env) => {
    spawned.push(env ? { cmd, cwd, env } : { cmd, cwd })
    const c = new FakeChild(1000 + children.length)
    children.push(c)
    return c
  }
  const exec = fakeExec()
  const mem: Memory = {
    lastProject: null,
    characterPos: null,
    approvedCommands: opts.approved ? { [project.path]: ['npm run dev'] } : {}
  }
  const update = vi.fn((fn: (m: Memory) => void) => fn(mem))
  const memory = { get: () => mem, update } as never
  const notes: Presentation[] = []
  const subs = opts.subs ?? {}
  const readPkg = (dir: string): unknown => {
    const sub = Object.keys(subs).find((name) => dir === path.join(project.path, name))
    if (sub) return subs[sub]
    const p = opts.pkg === undefined ? { scripts: { dev: 'vite' } } : opts.pkg
    return typeof p === 'function' ? (p as () => unknown)() : p
  }
  const mgr = new DevServerManager(
    spawn,
    exec,
    memory,
    (p) => notes.push(p),
    readPkg,
    () => Object.keys(subs),
    (dir) => opts.deps === undefined || opts.deps.includes(dir)
  )
  return { mgr, children, spawned, exec, mem, notes }
}

const text = (o: ToolOutcome): string => {
  if (!('present' in o)) throw new Error('expected present')
  const p = o.present
  if (p.kind !== 'bubble') throw new Error('expected bubble')
  return p.text
}

test('serverScripts lists server-like scripts, dev/start/serve first, with their bodies', () => {
  expect(serverScripts({ scripts: { dev: 'vite' } })).toEqual([{ name: 'dev', body: 'vite' }])
  expect(
    serverScripts({
      scripts: {
        build: 'next build',
        android: 'expo start --android',
        start: 'expo start',
        lint: 'eslint',
        test: 'vitest run',
        dev: 'node scripts/dev.mjs',
        'dev:stop': 'node scripts/dev.mjs --stop',
        'build:cmudict': 'node x',
        postinstall: 'wxt prepare',
        server: 'node scripts/dev.mjs --server'
      }
    }).map((s) => s.name)
  ).toEqual(['dev', 'start', 'android', 'server'])
  expect(serverScripts({})).toEqual([])
  expect(serverScripts(null)).toEqual([])
  expect(serverScripts('x')).toEqual([])
  expect(serverScripts({ scripts: { dev: 1 } })).toEqual([])
})

test('extractUrl finds first URL and ignores plain text', () => {
  expect(extractUrl('  ➜  Local:   http://localhost:5173/')).toBe('http://localhost:5173/')
  expect(extractUrl('ready on http://127.0.0.1:3000, also http://x:1')).toBe(
    'http://127.0.0.1:3000'
  )
  expect(extractUrl('compiled successfully')).toBeNull()
})

test('first start asks confirm; yes remembers command and spawns', async () => {
  const { mgr, spawned, mem } = setup()
  const out = await mgr.start(project)
  expect('confirm' in out).toBe(true)
  if (!('confirm' in out)) return
  expect(out.confirm.prompt).toEqual({
    kind: 'card',
    title: 'Path Mix에서 npm run dev 실행할까요?',
    rows: [{ label: 'dev', value: 'vite' }],
    actions: [
      { id: 'yes', label: '예' },
      { id: 'no', label: '아니오' }
    ]
  })
  expect(spawned).toHaveLength(0)
  expect(mem.approvedCommands[project.path]).toBeUndefined()
  const res = await out.confirm.run()
  expect(res).toEqual({ kind: 'bubble', text: 'Path Mix 서버 켜는 중이에요' })
  expect(mem.approvedCommands[project.path]).toEqual(['npm run dev'])
  expect(spawned).toEqual([{ cmd: 'npm run dev', cwd: project.path }])
})

test('approved command spawns immediately', async () => {
  const { mgr, spawned } = setup({ approved: true })
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(spawned).toHaveLength(1)
})

test('approval is not duplicated when running confirm twice', async () => {
  const { mgr, mem, spawned } = setup()
  const out = await mgr.start(project)
  if (!('confirm' in out)) throw new Error('expected confirm')
  await out.confirm.run()
  const again = await out.confirm.run()
  expect(mem.approvedCommands[project.path]).toEqual(['npm run dev'])
  expect(spawned).toHaveLength(1)
  expect(again).toEqual({ kind: 'bubble', text: 'Path Mix 서버는 이미 켜져 있어요' })
})

test('URL in output notifies once, with ANSI codes stripped', async () => {
  const { mgr, children, notes } = setup({ approved: true })
  await mgr.start(project)
  children[0].emit(
    '  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m'
  )
  children[0].emit('  Network: http://192.168.0.2:5173/')
  expect(notes).toEqual([
    { kind: 'bubble', text: 'Path Mix 서버가 http://localhost:5173/ 에서 켜졌어요' }
  ])
})

test('nonzero exit notifies with code', async () => {
  const { mgr, children, notes } = setup({ approved: true })
  await mgr.start(project)
  children[0].exit(1)
  expect(notes).toEqual([
    {
      kind: 'bubble',
      text: 'Path Mix 서버가 꺼졌어요 (코드 1). 로그 보여줘 라고 하면 볼 수 있어요'
    }
  ])
  // no longer running -> can start again
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
})

test('start when already running', async () => {
  const { mgr, spawned } = setup({ approved: true })
  await mgr.start(project)
  expect(text(await mgr.start(project))).toBe('Path Mix 서버는 이미 켜져 있어요')
  expect(spawned).toHaveLength(1)
})

test('no dev/start script, missing or throwing package.json', async () => {
  const msg = 'Path Mix에 서버를 켤 스크립트가 없어요'
  expect(text(await setup({ pkg: {} }).mgr.start(project))).toBe(msg)
  expect(text(await setup({ pkg: null }).mgr.start(project))).toBe(msg)
  const thrower = setup({
    pkg: () => {
      throw new Error('ENOENT')
    }
  })
  expect(text(await thrower.mgr.start(project))).toBe(msg)
})

test('stop kills process tree without exit notification', async () => {
  const { mgr, children, exec, notes } = setup({ approved: true })
  await mgr.start(project)
  expect(text(await mgr.stop(project))).toBe('Path Mix 서버 껐어요')
  expect(exec.calls).toEqual([{ file: 'taskkill', args: ['/PID', '1000', '/T', '/F'] }])
  children[0].exit(1)
  expect(notes).toEqual([])
  expect(text(await mgr.stop(project))).toBe('Path Mix 켜진 서버가 없어요')
})

test('stop failure keeps server tracked', async () => {
  const failing = (async () => ({ stdout: '', stderr: 'denied', code: 1 })) as Exec
  const mem: Memory = {
    lastProject: null,
    characterPos: null,
    approvedCommands: { [project.path]: ['npm run dev'] }
  }
  const mgr = new DevServerManager(
    () => new FakeChild(5),
    failing,
    { get: () => mem, update: () => {} } as never,
    () => {},
    () => ({ scripts: { dev: 'x' } }),
    () => [],
    () => true
  )
  await mgr.start(project)
  expect(text(await mgr.stop(project))).toBe('Path Mix 서버를 끄지 못했어요')
  expect(text(await mgr.start(project))).toBe('Path Mix 서버는 이미 켜져 있어요')
})

test('restart stops then starts, ignoring old exit', async () => {
  const { mgr, children, spawned, exec, notes } = setup({ approved: true })
  await mgr.start(project)
  const out = await mgr.restart(project)
  expect(text(out)).toBe('Path Mix 서버 켜는 중이에요')
  expect(exec.calls).toHaveLength(1)
  expect(spawned).toHaveLength(2)
  children[0].exit(1) // old process finally reports exit
  expect(notes).toEqual([])
  expect(text(await mgr.start(project))).toBe('Path Mix 서버는 이미 켜져 있어요') // new one still tracked
})

test('restart when not running just starts (still confirms first time)', async () => {
  const a = setup({ approved: true })
  expect(text(await a.mgr.restart(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(a.exec.calls).toHaveLength(0)
  const b = setup()
  expect('confirm' in (await b.mgr.restart(project))).toBe(true)
})

test('logs returns a log panel with the last 100 lines, ANSI stripped, ring buffer of 500', async () => {
  const { mgr, children } = setup({ approved: true })
  await mgr.start(project)
  for (let i = 1; i <= 600; i++) children[0].emit(`\x1b[31mline ${i}\x1b[0m`)
  const out = mgr.logs(project)
  if (!('present' in out) || out.present.kind !== 'log') throw new Error('expected log')
  expect(out.present.title).toBe('Path Mix 로그')
  expect(out.present.running).toBe(true)
  expect(out.present.lines).toHaveLength(100)
  expect(out.present.lines[0]).toBe('line 501')
  expect(out.present.lines[99]).toBe('line 600')
  const all = mgr.logs(project, 1000)
  if (!('present' in all) || all.present.kind !== 'log') throw new Error('expected log')
  expect(all.present.lines).toHaveLength(500)
  expect(all.present.lines[0]).toBe('line 101')
})

test('stopAll kills every running tree, stays quiet on exit, and continues past failures', async () => {
  const other = { name: 'Other', path: 'C:\\proj\\other' }
  const children: FakeChild[] = []
  const mem: Memory = {
    lastProject: null,
    characterPos: null,
    approvedCommands: { [project.path]: ['npm run dev'], [other.path]: ['npm run dev'] }
  }
  const exec = fakeExec((_file, args) => (args[1] === '1000' ? { code: 1, stderr: 'denied' } : {}))
  const notes: Presentation[] = []
  const mgr = new DevServerManager(
    () => {
      const c = new FakeChild(1000 + children.length)
      children.push(c)
      return c
    },
    exec,
    { get: () => mem, update: () => {} } as never,
    (p) => notes.push(p),
    () => ({ scripts: { dev: 'vite' } }),
    () => [],
    () => true
  )
  await mgr.start(project)
  await mgr.start(other)
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  await mgr.stopAll()
  expect(errSpy).toHaveBeenCalledTimes(1)
  errSpy.mockRestore()
  expect(exec.calls).toEqual([
    { file: 'taskkill', args: ['/PID', '1000', '/T', '/F'] },
    { file: 'taskkill', args: ['/PID', '1001', '/T', '/F'] }
  ])
  children.forEach((c) => c.exit(1))
  expect(notes).toEqual([])
  expect(text(await mgr.stop(other))).toBe('Other 켜진 서버가 없어요')
})

test('stopAll with nothing running does nothing', async () => {
  const { mgr, exec } = setup()
  await mgr.stopAll()
  expect(exec.calls).toEqual([])
})

function managerWith(spawn: Spawner, notes: Presentation[] = []): DevServerManager {
  const mem: Memory = {
    lastProject: null,
    characterPos: null,
    approvedCommands: { [project.path]: ['npm run dev'] }
  }
  return new DevServerManager(
    spawn,
    fakeExec(),
    { get: () => mem, update: () => {} } as never,
    (p) => notes.push(p),
    () => ({ scripts: { dev: 'vite' } }),
    () => [],
    () => true
  )
}

test('spawn without a pid is not tracked and reports failure; start works again', async () => {
  let calls = 0
  const mgr = managerWith(() => {
    calls++
    return new FakeChild(undefined)
  })
  expect(text(await mgr.start(project))).toBe('서버를 시작하지 못했어요')
  expect(text(await mgr.stop(project))).toBe('Path Mix 켜진 서버가 없어요')
  expect(text(await mgr.start(project))).toBe('서버를 시작하지 못했어요')
  expect(calls).toBe(2)
})

test('confirmed first start with a failed spawn reports failure', async () => {
  const failing = new DevServerManager(
    () => new FakeChild(undefined),
    fakeExec(),
    { get: () => ({ lastProject: null, approvedCommands: {} }), update: () => {} } as never,
    () => {},
    () => ({ scripts: { dev: 'vite' } })
  )
  const out = await failing.start(project)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(await out.confirm.run()).toEqual({ kind: 'bubble', text: '서버를 시작하지 못했어요' })
})

test('a child that exits immediately is not left tracked; start works again', async () => {
  class InstantExit extends FakeChild {
    override onExit(cb: (c: number | null) => void): void {
      cb(null)
    }
  }
  let calls = 0
  const notes: Presentation[] = []
  const mgr = managerWith(() => new InstantExit(4000 + calls++), notes)
  await mgr.start(project)
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(calls).toBe(2)
})

test('dev server powershell runs non-interactive with execution policy bypass', () => {
  expect(devServerArgs('npm run dev')).toEqual([
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    'npm run dev'
  ])
})

test('logs stay available after exit; none -> bubble', async () => {
  const { mgr, children } = setup({ approved: true })
  expect(text(mgr.logs(project))).toBe('Path Mix 로그가 아직 없어요')
  await mgr.start(project)
  children[0].emit('boom')
  children[0].exit(1)
  const out = mgr.logs(project, 5)
  if (!('present' in out) || out.present.kind !== 'log') throw new Error('expected log')
  expect(out.present.lines).toEqual(['boom'])
  expect(out.present.running).toBe(false)
})

const expoPkg = {
  scripts: { start: 'expo start', dev: 'node scripts/dev.mjs', build: 'x', web: 'expo start --web' }
}

test('several scripts → choice card with real commands; picking one launches and remembers it first', async () => {
  const { mgr, spawned, mem } = setup({ pkg: expoPkg })
  mem.approvedCommands[project.path] = ['npm run old']
  const out = await mgr.start(project)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(out.confirm.prompt).toEqual({
    kind: 'card',
    title: 'Path Mix 서버를 어떤 스크립트로 켤까요?',
    rows: [
      { label: '1. dev', value: 'node scripts/dev.mjs' },
      { label: '2. start', value: 'expo start' },
      { label: '3. web', value: 'expo start --web' },
      { label: '', value: "'1번'처럼 말해도 돼요. 고른 건 기억해 둘게요" }
    ],
    actions: [
      { id: 'pick:0', label: 'dev' },
      { id: 'pick:1', label: 'start' },
      { id: 'pick:2', label: 'web' },
      { id: 'no', label: '취소' }
    ]
  })
  expect(out.confirm.choices).toHaveLength(3)
  expect(await out.confirm.choices![1]()).toEqual({
    kind: 'bubble',
    text: 'Path Mix 서버 켜는 중이에요'
  })
  expect(spawned).toEqual([{ cmd: 'npm run start', cwd: project.path }])
  expect(mem.approvedCommands[project.path]).toEqual(['npm run start', 'npm run old'])
})

test('remembered choice launches without asking; the most recent choice wins', async () => {
  const { mgr, spawned, mem } = setup({ pkg: expoPkg })
  mem.approvedCommands[project.path] = ['npm run start', 'npm run dev']
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(spawned[0].cmd).toBe('npm run start')
})

test('reselect asks again even with a remembered script, and the new pick moves to the front', async () => {
  const { mgr, spawned, mem } = setup({ pkg: expoPkg })
  mem.approvedCommands[project.path] = ['npm run dev']
  const out = await mgr.start(project, { reselect: true })
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(spawned).toHaveLength(0)
  await out.confirm.choices![1]()
  expect(mem.approvedCommands[project.path]).toEqual(['npm run start', 'npm run dev'])
})

test('starts a subfolder server when root has none', async () => {
  const { mgr, spawned, mem } = setup({
    pkg: null,
    subs: { app: { scripts: { dev: 'electron-vite dev', test: 'vitest' } }, voice: null }
  })
  const out = await mgr.start(project)
  if (!('confirm' in out)) throw new Error('expected confirm')
  expect(out.confirm.prompt).toEqual({
    kind: 'card',
    title: 'Path Mix에서 app> npm run dev 실행할까요?',
    rows: [{ label: 'app: dev', value: 'electron-vite dev' }],
    actions: [
      { id: 'yes', label: '예' },
      { id: 'no', label: '아니오' }
    ]
  })
  expect(await out.confirm.run()).toEqual({ kind: 'bubble', text: 'Path Mix 서버 켜는 중이에요' })
  expect(spawned).toEqual([{ cmd: 'npm run dev', cwd: path.join(project.path, 'app') }])
  expect(mem.approvedCommands[project.path]).toEqual(['app> npm run dev'])
  // remembered next time: starts at once in the same folder
  await mgr.stop(project)
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(spawned[1]).toEqual({ cmd: 'npm run dev', cwd: path.join(project.path, 'app') })
})

test('several subfolder servers → choice card labelled by folder', async () => {
  const { mgr } = setup({
    pkg: null,
    subs: { site: { scripts: { dev: 'vite' } }, api: { scripts: { start: 'node .' } } }
  })
  const out = await mgr.start(project)
  if (!('confirm' in out)) throw new Error('expected confirm')
  const card = out.confirm.prompt
  if (card.kind !== 'card') throw new Error('expected card')
  expect(card.rows.slice(0, 2)).toEqual([
    { label: '1. site: dev', value: 'vite' },
    { label: '2. api: start', value: 'node .' }
  ])
  expect(card.actions?.map((a) => a.label)).toEqual(['site: dev', 'api: start', '취소'])
})

test('root server keeps old remembered command (subfolders ignored)', async () => {
  const { mgr, spawned } = setup({ approved: true, subs: { app: { scripts: { dev: 'x' } } } })
  expect(text(await mgr.start(project))).toBe('Path Mix 서버 켜는 중이에요')
  expect(spawned).toEqual([{ cmd: 'npm run dev', cwd: project.path }])
})

test('ownedPids maps each running server root pid to its project', async () => {
  const { mgr } = setup({ approved: true })
  expect(mgr.ownedPids()).toEqual(new Map())
  await mgr.start(project)
  expect(mgr.ownedPids()).toEqual(new Map([[1000, project]]))
  await mgr.stop(project)
  expect(mgr.ownedPids()).toEqual(new Map())
})

test('dev servers are spawned without extra env', async () => {
  const { mgr, spawned } = setup({ approved: true })
  await mgr.start(project)
  expect(spawned[0].env).toBeUndefined()
})

test('packages not installed: install first, then the server, in one process', async () => {
  const { mgr, spawned } = setup({ approved: true, deps: [] })
  expect(text(await mgr.start(project))).toBe(
    'Path Mix에 패키지가 없어서 npm install부터 하고 서버를 켜요'
  )
  expect(spawned).toEqual([
    { cmd: 'npm install; if ($LASTEXITCODE -eq 0) { npm run dev }', cwd: project.path }
  ])
})

test('packages in the project root count for a subfolder script (workspaces)', async () => {
  const { mgr, spawned } = setup({
    approved: true,
    subs: { app: { scripts: { dev: 'x' } } },
    deps: [project.path]
  })
  await mgr.start(project)
  expect(spawned[0].cmd).not.toContain('install')
})
