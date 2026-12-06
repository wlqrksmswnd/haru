import { expect, test, vi } from 'vitest'
import { fakeExec } from '../helpers'
import { TASK_ENV, TASK_TIMEOUT_MS, TaskRunner, taskCommand } from '../../src/main/tools/taskRunner'
import type { Part } from '../../src/main/tools/projectParts'
import type { ChildLike, Spawner } from '../../src/main/tools/devServer'
import { HOLD_MS, type Presentation, type ToolOutcome } from '../../src/main/commands/types'
import type { Memory } from '../../src/main/store/jsonStore'

const project = { name: 'Haru', path: 'C:\\p\\Haru' }
const app: Part = {
  label: 'app',
  dir: 'C:\\p\\Haru\\app',
  npm: { scripts: { test: 'vitest', build: 'vite build' } }
}
const voice: Part = {
  label: 'voice',
  dir: 'C:\\p\\Haru\\voice',
  pytest: { python: 'C:\\p\\Haru\\voice\\.venv\\Scripts\\python.exe' }
}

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
  emit(...lines: string[]): void {
    lines.forEach((l) => this.lineCbs.forEach((cb) => cb(l)))
  }
  exit(code: number | null): void {
    this.exitCbs.forEach((cb) => cb(code))
  }
}

function setup(
  parts: Part[],
  approved: string[] = [],
  execResult: Parameters<typeof fakeExec>[0] = {},
  summarize?: (lines: string[]) => Promise<string | null>
) {
  const children: FakeChild[] = []
  const spawned: { cmd: string; cwd: string; env?: Record<string, string> }[] = []
  const spawn: Spawner = (cmd, cwd, env) => {
    spawned.push({ cmd, cwd, env })
    const c = new FakeChild(2000 + children.length)
    children.push(c)
    return c
  }
  const exec = fakeExec(execResult)
  const mem = { approvedCommands: { [project.path]: approved } } as unknown as Memory
  const memory = { get: () => mem, update: (fn: (m: Memory) => void) => fn(mem) } as never
  const notes: Presentation[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const runner = new TaskRunner(
    spawn,
    exec,
    memory,
    (p) => notes.push(p),
    () => parts,
    (fn, ms) => void timers.push({ fn, ms }),
    summarize
  )
  return { runner, children, spawned, exec, mem, notes, timers }
}

const say = (o: ToolOutcome): string => {
  if (!('present' in o) || o.present.kind !== 'bubble') throw new Error('expected bubble')
  return o.present.text
}
const confirmOf = (o: ToolOutcome) => {
  if (!('confirm' in o)) throw new Error('expected confirm')
  return o.confirm
}

test('taskCommand: npm scripts and pytest', () => {
  expect(taskCommand(app, 'test')).toBe('npm run test')
  expect(taskCommand(app, 'build')).toBe('npm run build')
  expect(taskCommand({ ...app, npm: { scripts: {} } }, 'test')).toBeNull()
  expect(taskCommand(voice, 'test')).toBe(
    "& 'C:\\p\\Haru\\voice\\.venv\\Scripts\\python.exe' -m pytest -q"
  )
  expect(taskCommand(voice, 'build')).toBeNull()
  expect(
    taskCommand({ label: 'x', dir: 'd', pytest: { python: "C:\\it's\\python.exe" } }, 'test')
  ).toBe("& 'C:\\it''s\\python.exe' -m pytest -q")
  expect(taskCommand({ label: 'x', dir: 'd', pytest: { python: 'python' } }, 'test')).toBe(
    "& 'python' -m pytest -q"
  )
})

test('no parts → 테스트가 없어요', () => {
  const { runner } = setup([])
  expect(say(runner.run(project, 'test'))).toBe('Haru에 테스트가 없어요')
})

test('python build → 빌드할 게 없어요', () => {
  const { runner } = setup([voice])
  expect(say(runner.run(project, 'build'))).toBe('Haru에 빌드할 게 없어요')
})

test('single remembered part runs at once', () => {
  const { runner, spawned } = setup([app], ['app> npm run test'])
  expect(say(runner.run(project, 'test'))).toBe('app 테스트 돌리는 중이에요')
  expect(spawned.map((s) => [s.cmd.endsWith('npm run test'), s.cwd])).toEqual([[true, app.dir]])
})

test('first run asks to confirm, and yes remembers and runs', async () => {
  const { runner, spawned, mem } = setup([app])
  const c = confirmOf(runner.run(project, 'test'))
  expect(c.prompt).toEqual({
    kind: 'card',
    title: 'Haru에서 npm run test 실행할까요?',
    rows: [{ label: 'app', value: 'npm run test' }],
    actions: [
      { id: 'yes', label: '예' },
      { id: 'no', label: '아니오' }
    ]
  })
  expect(spawned).toEqual([])
  expect(await c.run()).toEqual({ kind: 'bubble', text: 'app 테스트 돌리는 중이에요' })
  expect(spawned).toHaveLength(1)
  expect(mem.approvedCommands[project.path]).toEqual(['app> npm run test'])
})

test('several parts show a choice card with 모두', () => {
  const { runner } = setup([app, voice], ['app> npm run test'])
  const c = confirmOf(runner.run(project, 'test'))
  expect(c.prompt).toEqual({
    kind: 'card',
    title: 'Haru 어디서 테스트를 돌릴까요?',
    rows: [
      { label: '1. app', value: 'npm run test' },
      { label: '2. voice', value: taskCommand(voice, 'test') },
      { label: '3. 모두', value: '차례로 전부' },
      { label: '', value: "'2번'처럼 말해도 돼요" }
    ],
    actions: [
      { id: 'pick:0', label: 'app' },
      { id: 'pick:1', label: 'voice' },
      { id: 'pick:2', label: '모두' },
      { id: 'no', label: '취소' }
    ]
  })
  expect(c.choices).toHaveLength(3)
})

test('choosing 모두 runs each in order and remembers both', async () => {
  const { runner, spawned, children, mem, notes } = setup([app, voice])
  const c = confirmOf(runner.run(project, 'test'))
  expect(await c.choices![2]()).toEqual({
    kind: 'bubble',
    text: 'app, voice 테스트 돌리는 중이에요'
  })
  expect(mem.approvedCommands[project.path]).toEqual([
    'app> npm run test',
    `voice> ${taskCommand(voice, 'test')}`
  ])
  expect(spawned).toHaveLength(1) // one at a time
  expect(spawned[0].cwd).toBe(app.dir)
  children[0].emit('      Tests  319 passed (319)')
  children[0].exit(0)
  expect(spawned).toHaveLength(2)
  expect(spawned[1].cwd).toBe(voice.dir)
  expect(notes).toEqual([])
  children[1].emit('3 passed in 0.1s')
  children[1].exit(0)
  expect(notes).toEqual([
    { kind: 'bubble', text: 'app 테스트 통과 (319개) · voice 테스트 통과 (3개)', holdMs: HOLD_MS }
  ])
})

test('passes CI env and a UTF-8 console', () => {
  const { runner, spawned } = setup([app], ['app> npm run test'])
  runner.run(project, 'test')
  expect(spawned[0].env).toEqual(TASK_ENV)
  expect(TASK_ENV).toEqual({
    CI: 'true',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    PYTHONIOENCODING: 'utf-8'
  })
  expect(spawned[0].cmd).toBe('[Console]::OutputEncoding=[Text.Encoding]::UTF8; npm run test')
})

test('pass bubble is held', () => {
  const { runner, children, notes } = setup([app], ['app> npm run test'])
  runner.run(project, 'test')
  children[0].emit('\x1b[32mdone\x1b[0m')
  children[0].exit(0)
  expect(notes).toEqual([{ kind: 'bubble', text: 'app 테스트 통과', holdMs: HOLD_MS }])
})

test('failure card lists failing lines, one line per part', () => {
  const { runner, children, notes } = setup([app, voice], ['app> npm run test'])
  const c = confirmOf(runner.run(project, 'test'))
  void c.choices![2]()
  children[0].emit(' FAIL  tests/a.test.ts > adds', '      Tests  1 failed | 2 passed (3)')
  children[0].exit(1)
  children[1].emit('2 passed in 0.1s')
  children[1].exit(0)
  expect(notes).toEqual([
    {
      kind: 'card',
      title: 'Haru 테스트 실패',
      rows: [
        { label: 'app', value: '실패 1개' },
        { label: 'voice', value: '통과 (2개)' },
        { label: '', value: 'FAIL  tests/a.test.ts > adds' },
        { label: '', value: "'테스트 로그 보여줘'로 전체를 볼 수 있어요" }
      ],
      holdMs: HOLD_MS
    }
  ])
})

test('a part that cannot start counts as failed and the rest still run', async () => {
  const { runner, notes } = setup([app])
  const spawnless = new TaskRunner(
    () => new FakeChild(undefined),
    fakeExec(),
    {
      get: () => ({ approvedCommands: { [project.path]: ['app> npm run test'] } }),
      update: () => {}
    } as never,
    (p) => notes.push(p),
    () => [app],
    () => {}
  )
  void runner
  spawnless.run(project, 'test')
  expect(notes).toEqual([
    {
      kind: 'card',
      title: 'Haru 테스트 실패',
      rows: [
        { label: 'app', value: '실행하지 못했어요' },
        { label: '', value: "'테스트 로그 보여줘'로 전체를 볼 수 있어요" }
      ],
      holdMs: HOLD_MS
    }
  ])
  // nothing left running
  expect(say(spawnless.run(project, 'test'))).not.toContain('이미')
})

test('build result', () => {
  const { runner, children, notes } = setup([app], ['app> npm run build'])
  expect(say(runner.run(project, 'build'))).toBe('app 빌드하는 중이에요')
  children[0].exit(0)
  expect(notes).toEqual([{ kind: 'bubble', text: 'app 빌드 성공', holdMs: HOLD_MS }])
})

test('already running', () => {
  const { runner } = setup([app], ['app> npm run test', 'app> npm run build'])
  runner.run(project, 'test')
  expect(say(runner.run(project, 'test'))).toBe('이미 테스트 중이에요')
  expect(say(runner.run(project, 'build'))).toBe('이미 테스트 중이에요')
})

test('times out after 10 minutes', async () => {
  const { runner, children, exec, notes, timers } = setup([app], ['app> npm run test'])
  runner.run(project, 'test')
  expect(timers.map((t) => t.ms)).toEqual([TASK_TIMEOUT_MS])
  expect(TASK_TIMEOUT_MS).toBe(600_000)
  timers[0].fn()
  await vi.waitFor(() => expect(notes).toHaveLength(1))
  expect(exec.calls).toEqual([{ file: 'taskkill', args: ['/PID', '2000', '/T', '/F'] }])
  expect(notes).toEqual([
    { kind: 'bubble', text: 'Haru 테스트가 10분이 넘어서 멈췄어요', holdMs: HOLD_MS }
  ])
  children[0].exit(1) // killed: no second notice
  expect(notes).toHaveLength(1)
  expect(say(runner.run(project, 'test'))).toBe('app 테스트 돌리는 중이에요')
})

test('an old timeout does not stop a later run', () => {
  const { runner, children, exec, notes, timers } = setup([app], ['app> npm run test'])
  runner.run(project, 'test')
  children[0].exit(0)
  runner.run(project, 'test')
  timers[0].fn() // the first run's timer
  expect(exec.calls).toEqual([])
  expect(notes).toHaveLength(1) // only the first result
})

test('stop kills the tree, stays quiet, and the next part does not start', async () => {
  const { runner, children, exec, notes, spawned } = setup([app, voice])
  void confirmOf(runner.run(project, 'test')).choices![2]()
  expect(say(await runner.stop(project))).toBe('Haru 테스트 멈췄어요')
  expect(exec.calls).toEqual([{ file: 'taskkill', args: ['/PID', '2000', '/T', '/F'] }])
  children[0].exit(1)
  expect(spawned).toHaveLength(1)
  expect(notes).toEqual([])
  expect(say(await runner.stop(project))).toBe('돌고 있는 테스트나 빌드가 없어요')
})

test('logs', () => {
  const { runner, children } = setup([app], ['app> npm run test'])
  expect(say(runner.logs(project))).toBe('테스트나 빌드 로그가 아직 없어요')
  runner.run(project, 'test')
  children[0].emit('\x1b[31mline one\x1b[0m')
  const o = runner.logs(project)
  expect(o).toEqual({
    present: {
      kind: 'log',
      title: 'Haru 테스트 로그',
      lines: ['> app: npm run test', 'line one'],
      running: true
    }
  })
  children[0].exit(0)
  const after = runner.logs(project)
  expect('present' in after && after.present.kind === 'log' && after.present.running).toBe(false)
})

test('stopAll kills every running task quietly', async () => {
  const { runner, exec, children, notes } = setup([app], ['app> npm run test'])
  runner.run(project, 'test')
  await runner.stopAll()
  expect(exec.calls).toHaveLength(1)
  children[0].exit(1)
  expect(notes).toEqual([])
})

test('a failed stop keeps the run tracked and its result still comes', async () => {
  const { runner, children, notes } = setup([app], ['app> npm run test'], {
    code: 1,
    stderr: 'denied'
  })
  runner.run(project, 'test')
  expect(say(await runner.stop(project))).toBe('Haru 테스트를 멈추지 못했어요')
  expect(say(runner.run(project, 'test'))).toBe('이미 테스트 중이에요')
  children[0].emit('      Tests  3 passed (3)')
  children[0].exit(0)
  expect(notes).toEqual([{ kind: 'bubble', text: 'app 테스트 통과 (3개)', holdMs: HOLD_MS }])
})

test('a stop whose kill fails because the process already ended counts as stopped', async () => {
  let children: FakeChild[] = []
  const s = setup([app], ['app> npm run test'], () => {
    children[0].exit(1) // ended on its own while taskkill ran
    return { code: 128, stderr: 'not found' }
  })
  children = s.children
  s.runner.run(project, 'test')
  expect(say(await s.runner.stop(project))).toBe('Haru 테스트 멈췄어요')
  expect(s.notes).toEqual([])
  expect(say(s.runner.run(project, 'test'))).toBe('app 테스트 돌리는 중이에요')
})

test('a timeout whose kill fails says so and keeps tracking the run', async () => {
  const { runner, children, notes, timers } = setup([app], ['app> npm run test'], { code: 1 })
  runner.run(project, 'test')
  timers[0].fn()
  await vi.waitFor(() => expect(notes).toHaveLength(1))
  expect(notes[0]).toEqual({
    kind: 'bubble',
    text: 'Haru 테스트가 10분이 넘었는데 멈추지 못했어요',
    holdMs: HOLD_MS
  })
  expect(say(runner.run(project, 'test'))).toBe('이미 테스트 중이에요')
  children[0].exit(1)
  expect(notes).toHaveLength(2)
  expect(notes[1].kind).toBe('card')
})

test('a failure gets the AI summary as the first row, from the failed part only', async () => {
  const got: string[][] = []
  const summarize = async (lines: string[]): Promise<string | null> => {
    got.push(lines)
    return 'foo 테스트에서 값이 다름'
  }
  const { runner, children, notes } = setup([app, voice], ['app> npm run test'], {}, summarize)
  void confirmOf(runner.run(project, 'test')).choices![2]()
  children[0].emit('ok line', '      Tests  3 passed (3)')
  children[0].exit(0)
  children[1].emit('FAILED tests/test_x.py::test_foo', '1 failed in 0.1s')
  children[1].exit(1)
  await vi.waitFor(() => expect(notes).toHaveLength(1))
  expect(got).toEqual([['FAILED tests/test_x.py::test_foo', '1 failed in 0.1s']])
  const card = notes[0]
  if (card.kind !== 'card') throw new Error('expected card')
  expect(card.rows![0]).toEqual({ label: 'AI', value: 'foo 테스트에서 값이 다름' })
  expect(card.rows![1]).toEqual({ label: 'app', value: '통과 (3개)' })
})

test('no AI row when the summary is null or fails', async () => {
  for (const summarize of [async () => null, () => Promise.reject(new Error('x'))]) {
    const { runner, children, notes } = setup([app], ['app> npm run test'], {}, summarize)
    runner.run(project, 'test')
    children[0].emit(' FAIL  tests/a.test.ts > adds', '      Tests  1 failed (1)')
    children[0].exit(1)
    await vi.waitFor(() => expect(notes).toHaveLength(1))
    const card = notes[0]
    if (card.kind !== 'card') throw new Error('expected card')
    expect(card.rows!.some((r) => r.label === 'AI')).toBe(false)
    expect(card.rows![0]).toEqual({ label: 'app', value: '실패 1개' })
  }
})

test('a pass does not ask for a summary', () => {
  const summarize = vi.fn(async () => 'x')
  const { runner, children, notes } = setup([app], ['app> npm run test'], {}, summarize)
  runner.run(project, 'test')
  children[0].exit(0)
  expect(notes).toHaveLength(1)
  expect(summarize).not.toHaveBeenCalled()
})

test('busy while a build or test runs (stage 3.5-4 "빌드 끝나면 알려줘")', () => {
  const { runner } = setup([app], ['app> npm run test'])
  expect(runner.busy()).toBe(false)
  runner.run(project, 'test')
  expect(runner.busy()).toBe(true)
})
