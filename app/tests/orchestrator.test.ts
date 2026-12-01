import { expect, test, vi } from 'vitest'
import { Orchestrator, type Deps, type HaruState } from '../src/main/orchestrator'
import type { Intent, Presentation, ToolOutcome } from '../src/main/commands/types'
import type { Project } from '../src/main/context/projects'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const proj: Project = { name: 'blog', path: 'C:\\p\\blog' }

function setup(over: Partial<Deps> = {}, intent: Intent | null = null) {
  const presented: Presentation[] = []
  const states: HaruState[] = []
  const ok = (text: string) => vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble(text) }))
  const deps: Deps = {
    match: vi.fn(() => intent),
    launchApp: ok('launched'),
    checkPort: ok('checked'),
    killPort: ok('killed'),
    resolveProject: vi.fn(async () => ({ project: proj })),
    openProject: ok('opened'),
    servers: {
      start: ok('started'),
      stop: ok('stopped'),
      restart: ok('restarted'),
      logs: vi.fn((): ToolOutcome => ({ present: bubble('logs') }))
    },
    rememberProject: vi.fn(),
    present: (p) => presented.push(p),
    setState: (s) => states.push(s),
    ...over
  }
  return { deps, presented, states, orch: new Orchestrator(deps) }
}

test('empty transcript → bubble "잘 못 들었어요", no tool called', async () => {
  const { deps, presented, orch } = setup()
  await orch.handleTranscript('   ')
  expect(presented).toEqual([bubble('잘 못 들었어요')])
  expect(deps.match).not.toHaveBeenCalled()
})

test('unmatched → bubble "아직 모르는 명령이에요: 오늘 날씨 어때"', async () => {
  const { presented, orch } = setup()
  await orch.handleTranscript('오늘 날씨 어때')
  expect(presented).toEqual([bubble('아직 모르는 명령이에요: 오늘 날씨 어때')])
})

function killSetup() {
  const run = vi.fn(async () => bubble('종료했어요'))
  const prompt: Presentation = {
    kind: 'card',
    title: '종료할까요?',
    rows: [],
    actions: [{ id: 'yes', label: '네' }, { id: 'no', label: '아니요' }]
  }
  const s = setup({ killPort: vi.fn(async () => ({ confirm: { prompt, run } })) })
  return { ...s, run, prompt }
}

test('confirm outcome presents prompt card; "응" runs it and presents result', async () => {
  const { orch, presented, run, prompt, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  expect(presented).toEqual([prompt])
  expect(run).not.toHaveBeenCalled()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(run).toHaveBeenCalledTimes(1)
  expect(presented[1]).toEqual(bubble('종료했어요'))
  // nothing pending afterwards
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(run).toHaveBeenCalledTimes(1)
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('card button "yes" works the same as saying 응', async () => {
  const { orch, presented, run, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalledTimes(1)
  expect(presented[1]).toEqual(bubble('종료했어요'))
})

test('"아니" cancels → bubble "취소했어요"', async () => {
  const { orch, presented, run, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(run).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('취소했어요'))
  await orch.handleAction('yes')
  expect(run).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('card button "no" cancels', async () => {
  const { orch, presented, run, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  await orch.handleAction('no')
  expect(run).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('취소했어요'))
})

test('confirm intent with nothing pending → bubble "확인할 게 없어요"', async () => {
  const { orch, presented } = setup({}, { kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(presented).toEqual([bubble('확인할 게 없어요')])
  await orch.handleAction('no')
  expect(presented[1]).toEqual(bubble('확인할 게 없어요'))
})

test('new command while confirm pending cancels the pending one and runs the new command', async () => {
  const { orch, presented, run, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'checkPort', port: 5173 })
  await orch.handleTranscript('5173 확인')
  expect(deps.checkPort).toHaveBeenCalledWith(5173)
  expect(presented[1]).toEqual(bubble('checked'))
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(run).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('project intents call resolveProject(spoken) and on {error} present bubble with that error', async () => {
  const kinds = ['openProject', 'startServer', 'stopServer', 'restartServer', 'showLogs'] as const
  for (const kind of kinds) {
    const { deps, presented, orch } = setup(
      { resolveProject: vi.fn(async () => ({ error: '어떤 프로젝트예요?' })) },
      { kind, project: '블로그' }
    )
    await orch.handleTranscript('x')
    expect(deps.resolveProject).toHaveBeenCalledWith('블로그')
    expect(presented).toEqual([bubble('어떤 프로젝트예요?')])
    expect(deps.rememberProject).not.toHaveBeenCalled()
    expect(deps.openProject).not.toHaveBeenCalled()
    expect(deps.servers.start).not.toHaveBeenCalled()
  }
})

test('successful project intents call rememberProject and the matching tool', async () => {
  const cases = [
    ['openProject', (d: Deps) => d.openProject, 'opened'],
    ['startServer', (d: Deps) => d.servers.start, 'started'],
    ['stopServer', (d: Deps) => d.servers.stop, 'stopped'],
    ['restartServer', (d: Deps) => d.servers.restart, 'restarted'],
    ['showLogs', (d: Deps) => d.servers.logs, 'logs']
  ] as const
  for (const [kind, pick, text] of cases) {
    const { deps, presented, orch } = setup({}, { kind, project: '블로그' })
    await orch.handleTranscript('x')
    expect(deps.rememberProject).toHaveBeenCalledWith(proj)
    expect(pick(deps)).toHaveBeenCalledWith(proj)
    expect(presented).toEqual([bubble(text)])
  }
})

test('launchApp passes the app name through', async () => {
  const { deps, presented, orch } = setup({}, { kind: 'launchApp', app: '크롬' })
  await orch.handleTranscript('x')
  expect(deps.launchApp).toHaveBeenCalledWith('크롬')
  expect(presented).toEqual([bubble('launched')])
  expect(deps.rememberProject).not.toHaveBeenCalled()
})

test('state goes working → idle around tool execution', async () => {
  const { states, orch } = setup({}, { kind: 'checkPort', port: 1 })
  await orch.handleTranscript('x')
  expect(states).toEqual(['working', 'idle'])
})

test('tool throwing → bubble "문제가 생겼어요: <message>" and state idle', async () => {
  const { states, presented, orch } = setup(
    { checkPort: vi.fn(async () => { throw new Error('boom') }) },
    { kind: 'checkPort', port: 1 }
  )
  await orch.handleTranscript('x')
  expect(presented).toEqual([bubble('문제가 생겼어요: boom')])
  expect(states).toEqual(['working', 'idle'])
})

test('pending run throwing → bubble "문제가 생겼어요: <message>", state idle, nothing pending', async () => {
  const run = vi.fn(async (): Promise<Presentation> => { throw new Error('nope') })
  const { orch, presented, states, deps } = setup({
    killPort: vi.fn(async () => ({ confirm: { prompt: bubble('정말?'), run } }))
  })
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('x')
  await orch.handleAction('yes')
  expect(presented[1]).toEqual(bubble('문제가 생겼어요: nope'))
  expect(states.at(-1)).toBe('idle')
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalledTimes(1)
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

// --- C1: pending confirmation can never outlive the card on screen ---

function pendingSetup(now = { t: 0 }) {
  const s = killSetup()
  const orch = new Orchestrator({ ...s.deps, now: () => now.t })
  return { ...s, orch, now }
}

async function askKill(orch: Orchestrator, deps: Deps): Promise<void> {
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000번 포트 꺼줘')
}

test('unmatched transcript clears pending; later "네" runs nothing', async () => {
  const { orch, presented, run, deps } = pendingSetup()
  await askKill(orch, deps)
  await orch.handleTranscript('오늘 날씨 어때') // match → null
  expect(presented[1]).toEqual(bubble('아직 모르는 명령이에요: 오늘 날씨 어때'))
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('네')
  expect(run).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('empty transcript clears pending; later "응" runs nothing', async () => {
  const { orch, presented, run, deps } = pendingSetup()
  await askKill(orch, deps)
  await orch.handleTranscript('  ')
  expect(presented[1]).toEqual(bubble('잘 못 들었어요'))
  await orch.handleAction('yes')
  expect(run).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('answering 30 s or more after the prompt → "확인 시간이 지났어요", nothing runs', async () => {
  const { orch, presented, run, deps, now } = pendingSetup({ t: 1_000 })
  await askKill(orch, deps)
  now.t = 1_000 + 30_000
  await orch.handleAction('yes')
  expect(run).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('확인 시간이 지났어요'))
  await orch.handleAction('yes')
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('answering just before 30 s still runs', async () => {
  const { orch, run, deps, now } = pendingSetup({ t: 1_000 })
  await askKill(orch, deps)
  now.t = 1_000 + 29_999
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalledTimes(1)
})

test('notify() with another presentation replaces the card and invalidates pending', async () => {
  const { orch, presented, run, deps } = pendingSetup()
  await askKill(orch, deps)
  orch.notify(bubble('blog 서버가 http://localhost:5173/ 에서 켜졌어요'))
  expect(presented[1]).toEqual(bubble('blog 서버가 http://localhost:5173/ 에서 켜졌어요'))
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('네')
  expect(run).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('notify() re-presenting the pending prompt itself keeps it pending', async () => {
  const { orch, run, deps, prompt } = pendingSetup()
  await askKill(orch, deps)
  orch.notify(prompt)
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalledTimes(1)
})

function choiceSetup() {
  const picks = [vi.fn(async () => bubble('dev 켬')), vi.fn(async () => bubble('start 켬'))]
  const prompt: Presentation = {
    kind: 'card',
    title: '어떤 스크립트로 켤까요?',
    rows: [],
    actions: [
      { id: 'pick:0', label: 'dev' },
      { id: 'pick:1', label: 'start' },
      { id: 'no', label: '취소' }
    ]
  }
  const start = vi.fn(async () => ({ confirm: { prompt, run: picks[0], choices: picks } }))
  const s = setup()
  s.deps.servers.start = start
  return { ...s, picks, prompt, start }
}

async function askStart(orch: Orchestrator, deps: Deps): Promise<void> {
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'startServer' })
  await orch.handleTranscript('서버 켜줘')
}

test('saying "2번" runs the second choice', async () => {
  const { orch, presented, picks, deps, prompt } = choiceSetup()
  await askStart(orch, deps)
  expect(presented).toEqual([prompt])
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'choose', index: 1 })
  await orch.handleTranscript('2번')
  expect(picks[1]).toHaveBeenCalledTimes(1)
  expect(picks[0]).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('start 켬'))
})

test('pick button runs that choice; "응" runs the first', async () => {
  const a = choiceSetup()
  await askStart(a.orch, a.deps)
  await a.orch.handleAction('pick:1')
  expect(a.picks[1]).toHaveBeenCalledTimes(1)

  const b = choiceSetup()
  await askStart(b.orch, b.deps)
  vi.mocked(b.deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await b.orch.handleTranscript('응')
  expect(b.picks[0]).toHaveBeenCalledTimes(1)
})

test('out-of-range choice closes the card and runs nothing', async () => {
  const { orch, presented, picks, deps } = choiceSetup()
  await askStart(orch, deps)
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'choose', index: 4 })
  await orch.handleTranscript('5번')
  expect(presented[1]).toEqual(bubble('2번까지만 있어요. 처음부터 다시 말해 주세요'))
  await orch.handleAction('pick:0')
  expect(picks[0]).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('고를 게 없어요'))
})

test('choose with a yes/no card or nothing pending → "고를 게 없어요"', async () => {
  const { orch, presented, run, deps } = killSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  await orch.handleAction('pick:0')
  expect(run).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('고를 게 없어요'))
})

test('reselect intent passes { reselect: true } to servers.start', async () => {
  const { orch, deps } = setup({}, { kind: 'startServer', reselect: true })
  await orch.handleTranscript('서버 다른 걸로 켜줘')
  expect(deps.servers.start).toHaveBeenCalledWith(proj, { reselect: true })
})
