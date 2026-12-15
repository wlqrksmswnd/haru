import { describe, expect, test, vi } from 'vitest'
import { matchIntent as matchIntentReal } from '../src/main/commands/matcher'
import { Orchestrator, type Deps, type HaruState } from '../src/main/orchestrator'
import type { Intent, PresentMeta, Presentation, ToolOutcome } from '../src/main/commands/types'
import type { Project } from '../src/main/context/projects'
import { TimerBook, type TimerEntry } from '../src/main/routine/timers'
import { RoutineBook } from '../src/main/routine/routines'
import { HOLD_MS } from '../src/main/commands/types'
import { SpotifyService } from '../src/main/spotify/service'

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
    tasks: {
      run: vi.fn((): ToolOutcome => ({ present: bubble('running') })),
      stop: ok('task stopped'),
      logs: vi.fn((): ToolOutcome => ({ present: bubble('task logs') }))
    },
    rememberProject: vi.fn(),
    learnAlias: vi.fn(),
    copy: vi.fn(),
    openUrl: vi.fn(),
    showClaude: ok('shown'),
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
    actions: [
      { id: 'yes', label: '네' },
      { id: 'no', label: '아니요' }
    ]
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
    {
      checkPort: vi.fn(async () => {
        throw new Error('boom')
      })
    },
    { kind: 'checkPort', port: 1 }
  )
  await orch.handleTranscript('x')
  expect(presented).toEqual([{ ...bubble('문제가 생겼어요: boom'), tone: 'danger' }])
  expect(states).toEqual(['working', 'idle'])
})

test('pending run throwing → bubble "문제가 생겼어요: <message>", state idle, nothing pending', async () => {
  const run = vi.fn(async (): Promise<Presentation> => {
    throw new Error('nope')
  })
  const { orch, presented, states, deps } = setup({
    killPort: vi.fn(async () => ({ confirm: { prompt: bubble('정말?'), run } }))
  })
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('x')
  await orch.handleAction('yes')
  expect(presented[1]).toEqual({ ...bubble('문제가 생겼어요: nope'), tone: 'danger' })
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

// ---------------------------------------------------------------------------
// AI fallback (phase 3-1)

type AiResult = import('../src/main/ai/types').AiResult

/** setup() plus a fake interpreter that returns the queued results in order. */
function aiSetup(results: AiResult[], over: Partial<Deps> = {}, now = { t: 0 }) {
  const interpret = vi.fn(async (): Promise<AiResult> => results.shift() ?? { kind: 'unknown' })
  const context = vi.fn(async () => ({ apps: ['Discord', 'Google Chrome'], projects: ['blog'] }))
  const s = setup({
    ai: { interpreter: { interpret }, context },
    now: () => now.t,
    ...over
  })
  return { ...s, interpret, context, now }
}

/** launchApp that finds Discord, Google Chrome and 크롬, and misses anything else. */
const launcher = () =>
  vi.fn(async (app: string): Promise<ToolOutcome> =>
    ['Discord', 'Google Chrome', '크롬'].includes(app)
      ? { present: bubble(`${app} 켰어요`), ok: true }
      : { present: bubble(`'${app}' 바로가기를 못 찾았어요`), miss: true }
  )
const aiLaunch = (app: string, spokenName?: string): AiResult => ({
  kind: 'intent',
  intent: { kind: 'launchApp', app },
  ...(spokenName ? { spokenName } : {})
})

test('unknown rule goes to AI and runs its intent', async () => {
  const prompt: Presentation = { kind: 'card', title: '8081 끌까요?', rows: [] }
  const killPort = vi.fn(async (): Promise<ToolOutcome> => ({
    confirm: { prompt, run: async () => bubble('껐어요') }
  }))
  const { orch, presented, interpret, context } = aiSetup(
    [{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }],
    { killPort }
  )
  await orch.handleTranscript('8081에 있는 거 꺼줘')
  // now: reminders made by the AI count from when the sentence was said (stage 3.5-4)
  expect(interpret).toHaveBeenCalledWith('8081에 있는 거 꺼줘', {
    apps: ['Discord', 'Google Chrome'],
    projects: ['blog'],
    now: 0
  })
  expect(context).toHaveBeenCalled()
  expect(killPort).toHaveBeenCalledWith(8081)
  expect(presented).toEqual([prompt])
  await orch.handleAction('yes')
  expect(presented[1]).toEqual(bubble('껐어요'))
})

test('rule miss falls back to AI', async () => {
  const launchApp = launcher()
  const { orch, presented, deps, interpret } = aiSetup([aiLaunch('Discord', '디코')], {
    launchApp,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디코' }))
  })
  await orch.handleTranscript('디코 켜줘')
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['디코', 'Discord'])
  expect(interpret).toHaveBeenCalledTimes(1)
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '디코', 'Discord')
  expect(presented).toEqual([bubble("Discord 켰어요 · '디코'를 기억했어요")])
})

test('rule miss on a spoken project also falls back to AI', async () => {
  const resolveProject = vi.fn(async (spoken?: string) =>
    spoken === 'blog'
      ? { project: proj }
      : { error: `'${spoken}' 프로젝트를 못 찾았어요`, miss: true as const }
  )
  const openProject = vi.fn(async (): Promise<ToolOutcome> => ({
    present: bubble('blog 열었어요'),
    ok: true
  }))
  const { orch, presented, deps } = aiSetup(
    [{ kind: 'intent', intent: { kind: 'openProject', project: 'blog' }, spokenName: '블로그' }],
    {
      resolveProject,
      openProject,
      match: vi.fn(() => ({ kind: 'openProject' as const, project: '블로그' }))
    }
  )
  await orch.handleTranscript('블로그 열어줘')
  expect(deps.learnAlias).toHaveBeenCalledWith('project', '블로그', 'blog')
  expect(presented).toEqual([bubble("blog 열었어요 · '블로그'를 기억했어요")])
})

test('AI launchApp without learning shows AI note; no learn when tool not ok', async () => {
  const { orch, presented, deps } = aiSetup(
    [aiLaunch('Discord', 'discord'), aiLaunch('Discord', '디코')],
    {
      launchApp: launcher()
    }
  )
  await orch.handleTranscript('discord 좀')
  expect(presented[0]).toEqual(bubble('Discord 켰어요 · AI가 알아들었어요'))
  expect(deps.learnAlias).not.toHaveBeenCalled()

  vi.mocked(deps.launchApp).mockResolvedValueOnce({ present: bubble('Discord 켜기에 실패했어요') })
  await orch.handleTranscript('디코 좀')
  expect(presented[1]).toEqual(bubble('Discord 켜기에 실패했어요'))
  expect(deps.learnAlias).not.toHaveBeenCalled()
})

test('answer short → bubble, long or sourced or command → card with copy and source buttons', async () => {
  const base = { kind: 'answer' as const, title: 'q', copyText: '', command: false, sources: [] }
  const { orch, presented } = aiSetup([
    { ...base, text: '5173이에요.', copyText: '5173이에요.' },
    {
      ...base,
      title: 'vite 기본 포트 뭐야?',
      text: '기본 포트는 5173이에요.\n바꾸려면 server.port를 써요.',
      copyText: '기본 포트는 5173이에요.\n바꾸려면 server.port를 써요.',
      sources: [
        { host: 'vite.dev', url: 'https://vite.dev/config' },
        { host: 'github.com', url: 'https://github.com/vitejs/vite' }
      ]
    },
    {
      ...base,
      text: '`npm cache clean --force`',
      copyText: 'npm cache clean --force',
      command: true
    },
    { ...base, text: '가'.repeat(41), copyText: '가'.repeat(41) }
  ])
  await orch.handleTranscript('q1')
  // Answers stay long enough to read and close on a click.
  expect(presented[0]).toEqual({ kind: 'bubble', text: '5173이에요.', holdMs: 30_000 })
  await orch.handleTranscript('q2')
  expect(presented[1]).toEqual({
    kind: 'card',
    title: 'vite 기본 포트 뭐야?',
    rows: [
      { label: '', value: '기본 포트는 5173이에요.' },
      { label: '', value: '바꾸려면 server.port를 써요.' },
      { label: '', value: '출처: vite.dev, github.com' }
    ],
    actions: [
      { id: 'copy', label: '복사' },
      { id: 'open:0', label: 'vite.dev' },
      { id: 'open:1', label: 'github.com' }
    ],
    dismiss: true
  })
  await orch.handleTranscript('q3')
  expect(presented[2]).toMatchObject({ kind: 'card', actions: [{ id: 'copy', label: '복사' }] })
  await orch.handleTranscript('q4')
  expect(presented[3]).toMatchObject({ kind: 'card' })
})

test('answers are shown and copied without markdown', async () => {
  const base = { kind: 'answer' as const, title: 'q', command: false, sources: [] }
  const md = 'Vite의 기본 포트는 **5173**입니다.\n- `--port`로 바꿔요'
  const { orch, presented, deps } = aiSetup([
    { ...base, text: '**5173**이에요.', copyText: '**5173**이에요.' },
    { ...base, text: md, copyText: md, sources: [{ host: 'vite.dev', url: 'https://vite.dev' }] }
  ])
  await orch.handleTranscript('q1')
  expect(presented[0]).toMatchObject({ kind: 'bubble', text: '5173이에요.' })
  await orch.handleTranscript('q2')
  expect(presented[1]).toMatchObject({
    kind: 'card',
    rows: [
      { label: '', value: 'Vite의 기본 포트는 5173입니다.' },
      { label: '', value: '• --port로 바꿔요' },
      { label: '', value: '출처: vite.dev' }
    ]
  })
  await orch.handleAction('copy')
  expect(deps.copy).toHaveBeenCalledWith('Vite의 기본 포트는 5173입니다.\n• --port로 바꿔요')
})

const cmdAnswer: AiResult = {
  kind: 'answer',
  title: 'npm 캐시 지우는 명령 뭐야?',
  text: '`npm cache clean --force`로 지워요.',
  copyText: 'npm cache clean --force',
  command: true,
  sources: [
    { host: 'docs.npmjs.com', url: 'https://docs.npmjs.com/cli/cache' },
    { host: 'bad.example', url: 'javascript:alert(1)' }
  ]
}

test('copy button copies command', async () => {
  const { orch, presented, deps } = aiSetup([cmdAnswer])
  await orch.handleTranscript('npm 캐시 지우는 명령 뭐야?')
  await orch.handleAction('copy')
  expect(deps.copy).toHaveBeenCalledWith('npm cache clean --force')
  expect(presented[1]).toEqual(bubble('복사했어요'))
})

test('copy after another presentation → 복사할 게 없어요', async () => {
  const { orch, presented, deps } = aiSetup([cmdAnswer])
  await orch.handleTranscript('npm 캐시 지우는 명령 뭐야?')
  orch.notify(bubble('서버가 꺼졌어요'))
  await orch.handleAction('copy')
  expect(deps.copy).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('복사할 게 없어요'))
})

test('open button opens source url and keeps the card', async () => {
  const { orch, presented, deps } = aiSetup([cmdAnswer])
  await orch.handleTranscript('npm 캐시 지우는 명령 뭐야?')
  await orch.handleAction('open:0')
  expect(deps.openUrl).toHaveBeenCalledWith('https://docs.npmjs.com/cli/cache')
  expect(presented).toHaveLength(1)
  await orch.handleAction('copy') // the answer is still live
  expect(deps.copy).toHaveBeenCalled()
})

test('open ignores non-http url and bad index', async () => {
  const { orch, presented, deps } = aiSetup([cmdAnswer])
  await orch.handleTranscript('npm 캐시 지우는 명령 뭐야?')
  await orch.handleAction('open:1')
  await orch.handleAction('open:7')
  expect(deps.openUrl).not.toHaveBeenCalled()
  expect(presented).toHaveLength(1)
})

test('AI unknown after rule miss shows the miss message', async () => {
  const { orch, presented } = aiSetup([{ kind: 'unknown' }], {
    launchApp: launcher(),
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '어쩌구' }))
  })
  await orch.handleTranscript('어쩌구 켜줘')
  expect(presented).toEqual([bubble("'어쩌구' 바로가기를 못 찾았어요")])
})

test('AI unknown without a rule → 아직 모르는 명령이에요', async () => {
  const { orch, presented } = aiSetup([{ kind: 'unknown' }])
  await orch.handleTranscript('뭐라뭐라')
  expect(presented).toEqual([bubble('아직 모르는 명령이에요: 뭐라뭐라')])
})

test('no key notice once', async () => {
  const noKey: AiResult = { kind: 'error', reason: 'noKey' }
  const { orch, presented, deps } = aiSetup([noKey, noKey])
  await orch.handleTranscript('뭐라뭐라')
  expect(presented[0]).toEqual(bubble('AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)'))
  await orch.handleTranscript('뭐라뭐라')
  expect(presented[1]).toEqual(bubble('아직 모르는 명령이에요: 뭐라뭐라'))
  // rule commands keep working
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'checkPort', port: 3000 })
  await orch.handleTranscript('3000번 포트 확인해줘')
  expect(presented[2]).toEqual(bubble('checked'))
})

test('AI failed → AI가 응답하지 않아요', async () => {
  const { orch, presented } = aiSetup([{ kind: 'error', reason: 'failed', detail: 'timeout' }])
  await orch.handleTranscript('뭐라뭐라')
  expect(presented).toEqual([bubble('AI가 응답하지 않아요')])
})

test('working state during AI call', async () => {
  const { orch, states, interpret } = aiSetup([])
  interpret.mockImplementationOnce(async () => {
    expect(states.at(-1)).toBe('working')
    return { kind: 'unknown' }
  })
  await orch.handleTranscript('뭐라뭐라')
  expect(interpret).toHaveBeenCalled()
  expect(states.at(-1)).toBe('idle')
})

test('no AI when ai:false', async () => {
  const { orch, presented, interpret } = aiSetup([aiLaunch('Discord', '디코')], {
    launchApp: launcher(),
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '어쩌구' }))
  })
  await orch.handleTranscript('어쩌구 켜줘', { ai: false })
  expect(interpret).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble("'어쩌구' 바로가기를 못 찾았어요")])
})

/** "디코 켜줘" → AI picks Discord and learns 디코. */
async function afterAiLaunch(now = { t: 0 }) {
  const s = aiSetup(
    [aiLaunch('Discord', '디코'), aiLaunch('Google Chrome', '크롬')],
    { launchApp: launcher() },
    now
  )
  await s.orch.handleTranscript('디코 켜줘')
  vi.mocked(s.deps.learnAlias).mockClear()
  return s
}

test('correction reruns with corrected name and relearns', async () => {
  const { orch, presented, deps, interpret } = await afterAiLaunch()
  await orch.handleTranscript('아니, 크롬')
  expect(deps.launchApp).toHaveBeenLastCalledWith('크롬')
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '디코', '크롬')
  expect(presented[1]).toEqual(bubble("크롬 켰어요 · '디코'를 크롬으로 고쳤어요"))
  expect(interpret).toHaveBeenCalledTimes(1)
  // the correction's own result can be corrected again
  await orch.handleTranscript('아니 디스코드 말고 Discord')
  expect(deps.learnAlias).toHaveBeenLastCalledWith('app', '디코', 'Discord')
  expect(interpret).toHaveBeenCalledTimes(1)
})

test('correction to an unknown name → Sonnet tries it (③), then 못 찾았어요', async () => {
  const { orch, presented, deps, interpret } = await afterAiLaunch()
  interpret.mockResolvedValueOnce({ kind: 'unknown' })
  await orch.handleTranscript('아니, 노션')
  expect(presented[1]).toEqual(bubble("'노션'을 못 찾았어요"))
  expect(deps.learnAlias).not.toHaveBeenCalled()
  expect(interpret).toHaveBeenCalledTimes(2)
  expect(interpret.mock.calls[1]).toEqual(['노션 켜줘', expect.anything(), { model: 'claude-sonnet-5-5' }])
})

test('project correction reopens and relearns', async () => {
  const news: Project = { name: 'news', path: 'C:\\p\\news' }
  const resolveProject = vi.fn(async (spoken?: string) =>
    spoken === 'blog'
      ? { project: proj }
      : spoken === '뉴스'
        ? { project: news }
        : { error: 'x', miss: true as const }
  )
  const openProject = vi.fn(async (p: Project): Promise<ToolOutcome> => ({
    present: bubble(`${p.name} 열었어요`),
    ok: true
  }))
  const { orch, presented, deps } = aiSetup(
    [{ kind: 'intent', intent: { kind: 'openProject', project: 'blog' }, spokenName: '블로그' }],
    { resolveProject, openProject }
  )
  await orch.handleTranscript('블로그 좀')
  await orch.handleTranscript('아니, 뉴스')
  expect(openProject).toHaveBeenLastCalledWith(news)
  expect(deps.rememberProject).toHaveBeenLastCalledWith(news)
  expect(deps.learnAlias).toHaveBeenLastCalledWith('project', '블로그', 'news')
  expect(presented[1]).toEqual(bubble("news 열었어요 · '블로그'를 뉴스로 고쳤어요"))
})

test('correction after 30s is ignored', async () => {
  const now = { t: 0 }
  const { orch, interpret } = await afterAiLaunch(now)
  now.t = 30_000
  await orch.handleTranscript('아니, 크롬')
  expect(interpret).toHaveBeenCalledTimes(2)
})

test('correction while confirm pending cancels', async () => {
  const run = vi.fn(async () => bubble('껐어요'))
  const prompt: Presentation = { kind: 'card', title: '끌까요?', rows: [] }
  const { orch, presented, deps, interpret } = await afterAiLaunch()
  vi.mocked(deps.killPort).mockResolvedValueOnce({ confirm: { prompt, run } })
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000번 포트 꺼줘')
  const launches = vi.mocked(deps.launchApp).mock.calls.length
  await orch.handleTranscript('아니, 디스코드')
  expect(presented.at(-1)).toEqual(bubble('취소했어요'))
  expect(run).not.toHaveBeenCalled()
  expect(deps.launchApp).toHaveBeenCalledTimes(launches)
  expect(deps.learnAlias).not.toHaveBeenCalled()
  expect(interpret).toHaveBeenCalledTimes(1)
})

test('lastAi dropped when another presentation appears', async () => {
  const { orch, interpret } = await afterAiLaunch()
  orch.notify(bubble('서버가 꺼졌어요'))
  await orch.handleTranscript('아니, 크롬')
  expect(interpret).toHaveBeenCalledTimes(2)
})

// ── notifyWhenFree: notices wait for a pending confirm/choice card ──

function deferSetup() {
  let t = 0
  const timers: { fn: () => void; ms: number }[] = []
  const s = killSetup()
  const orch = new Orchestrator({
    ...s.deps,
    now: () => t,
    schedule: (fn, ms) => void timers.push({ fn, ms })
  })
  const runTimers = (): void => {
    const due = timers.splice(0)
    due.forEach((d) => d.fn())
  }
  return { ...s, orch, timers, runTimers, advance: (ms: number) => (t += ms) }
}
const notice: Presentation = {
  kind: 'bubble',
  text: 'blog: Claude Code 작업 끝났어요',
  holdMs: 600_000
}

test('notifyWhenFree shows at once when nothing is pending', () => {
  const { orch, presented } = deferSetup()
  orch.notifyWhenFree(notice)
  expect(presented).toEqual([notice])
})

test('deferred notice waits for pending confirm', async () => {
  const { orch, presented, run, prompt, deps, timers, runTimers } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  orch.notifyWhenFree(notice)
  expect(presented).toEqual([prompt]) // the card stays
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(run).toHaveBeenCalledTimes(1) // the confirm was still alive
  expect(presented).toEqual([prompt, bubble('종료했어요')])
  expect(timers.some((x) => x.ms === 5_000)).toBe(true)
  runTimers()
  expect(presented).toEqual([prompt, bubble('종료했어요'), notice])
  runTimers() // further callbacks do nothing
  expect(presented).toHaveLength(3)
})

test('only the latest deferred notice is shown', async () => {
  const { orch, presented, deps, runTimers } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  const second: Presentation = { kind: 'bubble', text: 'second' }
  orch.notifyWhenFree(notice)
  orch.notifyWhenFree(second)
  await orch.handleAction('no')
  runTimers()
  expect(presented.slice(1)).toEqual([bubble('취소했어요'), second])
})

test('deferred notice shows when the confirm times out', async () => {
  const { orch, presented, prompt, deps, timers, runTimers, advance } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  advance(10_000)
  orch.notifyWhenFree(notice)
  expect(timers.map((x) => x.ms)).toContain(20_000) // until the confirm expires
  advance(20_000)
  runTimers()
  expect(presented).toEqual([prompt, notice])
})

test('a deferred notice is deferred again when a new card is pending at flush time', async () => {
  const { orch, presented, prompt, deps, runTimers } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  orch.notifyWhenFree(notice)
  await orch.handleAction('no') // flush scheduled
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘') // a new card before the flush
  runTimers()
  expect(presented.at(-1)).toEqual(prompt)
  await orch.handleAction('no')
  runTimers()
  expect(presented.at(-1)).toEqual(notice)
})

test('showClaude action presents the tool outcome', async () => {
  const showClaude = vi.fn(async (): Promise<ToolOutcome> => ({
    present: bubble('Claude 열었어요')
  }))
  const { orch, presented } = setup({ showClaude })
  await orch.handleAction('showClaude')
  expect(showClaude).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([bubble('Claude 열었어요')])
})

test('showClaude intent runs tool', async () => {
  const { orch, deps, presented } = setup({}, { kind: 'showClaude' })
  await orch.handleTranscript('클로드 보여줘')
  expect(deps.showClaude).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([bubble('shown')])
})

test('runTests resolves project and calls tasks.run', async () => {
  const { orch, deps, presented } = setup({}, { kind: 'runTests', project: 'blog' })
  await orch.handleTranscript('blog 테스트 돌려줘')
  expect(deps.resolveProject).toHaveBeenCalledWith('blog')
  expect(deps.rememberProject).toHaveBeenCalledWith(proj)
  expect(deps.tasks.run).toHaveBeenCalledWith(proj, 'test')
  expect(presented).toEqual([bubble('running')])
})

test('runBuild calls tasks.run with build', async () => {
  const { orch, deps } = setup({}, { kind: 'runBuild' })
  await orch.handleTranscript('빌드해줘')
  expect(deps.tasks.run).toHaveBeenCalledWith(proj, 'build')
})

test('stopTests', async () => {
  const { orch, deps, presented } = setup({}, { kind: 'stopTests' })
  await orch.handleTranscript('테스트 멈춰')
  expect(deps.tasks.stop).toHaveBeenCalledWith(proj)
  expect(presented).toEqual([bubble('task stopped')])
})

test('showTestLogs', async () => {
  const { orch, deps, presented } = setup({}, { kind: 'showTestLogs' })
  await orch.handleTranscript('테스트 로그 보여줘')
  expect(deps.tasks.logs).toHaveBeenCalledWith(proj)
  expect(presented).toEqual([bubble('task logs')])
})

test('choice card from tasks works with 2번', async () => {
  const pick1 = vi.fn(async () => bubble('voice 테스트 돌리는 중이에요'))
  const prompt: Presentation = { kind: 'card', title: '어디서?', rows: [] }
  const { orch, deps, presented } = setup({}, { kind: 'runTests' })
  vi.mocked(deps.tasks.run).mockReturnValueOnce({
    confirm: { prompt, run: vi.fn(), choices: [vi.fn(), pick1, vi.fn()] }
  })
  await orch.handleTranscript('테스트 돌려줘')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'choose', index: 1 })
  await orch.handleTranscript('2번')
  expect(pick1).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([prompt, bubble('voice 테스트 돌리는 중이에요')])
})

// ---------------------------------------------------------------------------
// Phrase learning (phase 3-3)

type LearnedMatch = import('../src/main/learn/phrases').LearnedMatch
type Candidate = import('../src/main/learn/candidates').Candidate

function learnSetup(
  results: AiResult[] = [],
  over: Partial<Deps> = {},
  opts: { matches?: Record<string, LearnedMatch[]>; candidates?: Candidate[]; now?: { t: number } } = {}
) {
  const learning = {
    match: vi.fn((t: string): LearnedMatch[] => opts.matches?.[t] ?? []),
    learn: vi.fn((): string | null => 'learned-key'),
    used: vi.fn(),
    forget: vi.fn(),
    candidates: vi.fn(async (): Promise<Candidate[]> => opts.candidates ?? []),
    record: vi.fn(),
    stats: vi.fn(() => ({ phrases: 23, noAiRate: 0.81 as number | null }))
  }
  const s = aiSetup(results, { learning, ...over }, opts.now)
  return { ...s, learning }
}

const confirmKill = () => {
  const prompt: Presentation = {
    kind: 'card',
    title: '8081 끌까요?',
    rows: [],
    actions: [
      { id: 'yes', label: '네' },
      { id: 'no', label: '아니요' }
    ]
  }
  const run = vi.fn(async () => bubble('껐어요'))
  const killPort = vi.fn(async (): Promise<ToolOutcome> => ({ confirm: { prompt, run } }))
  return { prompt, run, killPort }
}

const learnedKill: Record<string, LearnedMatch[]> = {
  '3000 날려': [{ key: 'port|{} 날려', intent: { kind: 'killPort', port: 3000 } }]
}
const learnedCheck: Record<string, LearnedMatch[]> = {
  '3000 뭐야': [{ key: 'port|{} 뭐야', intent: { kind: 'checkPort', port: 3000 } }]
}

test('learned phrase runs without AI', async () => {
  const { orch, presented, interpret, learning, deps } = learnSetup([], {}, { matches: learnedCheck })
  await orch.handleTranscript('3000 뭐야')
  expect(deps.checkPort).toHaveBeenCalledWith(3000)
  expect(interpret).not.toHaveBeenCalled()
  expect(learning.used).toHaveBeenCalledWith('port|{} 뭐야')
  expect(learning.learn).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble('checked')])
})

test('rule wins over learned phrase', async () => {
  const { orch, deps, learning } = learnSetup([], {
    match: vi.fn(() => ({ kind: 'startServer' as const }))
  }, { matches: { '서버 켜줘': [{ key: 'k', intent: { kind: 'killPort', port: 1 } }] } })
  await orch.handleTranscript('서버 켜줘')
  expect(deps.servers.start).toHaveBeenCalled()
  expect(deps.killPort).not.toHaveBeenCalled()
  expect(learning.match).not.toHaveBeenCalled()
})

test('learned app miss tries the next match, then AI', async () => {
  const launchApp = launcher()
  const resolveProject = vi.fn(async (spoken?: string) => ({
    error: `'${spoken}' 프로젝트를 못 찾았어요`,
    miss: true as const
  }))
  const { orch, presented, interpret, learning } = learnSetup([{ kind: 'unknown' }], { launchApp, resolveProject }, {
    matches: {
      '어쩌구 열어': [
        { key: 'app|{} 열어', intent: { kind: 'launchApp', app: '어쩌구' } },
        { key: 'project|{} 열어', intent: { kind: 'openProject', project: '어쩌구' } }
      ]
    }
  })
  await orch.handleTranscript('어쩌구 열어')
  expect(launchApp).toHaveBeenCalledWith('어쩌구')
  expect(resolveProject).toHaveBeenCalledWith('어쩌구')
  expect(interpret).toHaveBeenCalledTimes(2) // Haiku, then Sonnet (escalation ①)
  expect(learning.used).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble("'어쩌구' 바로가기를 못 찾았어요")]) // the first miss
  // a slot phrase missed on the name said, not on itself: kept
  expect(learning.forget).not.toHaveBeenCalled()
})

test('learned phrase with a fixed name that misses is forgotten; the AI result is learned instead', async () => {
  const launchApp = launcher()
  const { orch, interpret, learning } = learnSetup([aiLaunch('Discord', '디코')], { launchApp }, {
    matches: { '디코 띄워': [{ key: 'none|디코 띄워', intent: { kind: 'launchApp', app: 'Dicsord' } }] }
  })
  await orch.handleTranscript('디코 띄워')
  expect(launchApp).toHaveBeenNthCalledWith(1, 'Dicsord')
  expect(learning.forget).toHaveBeenCalledWith('none|디코 띄워')
  expect(interpret).toHaveBeenCalledTimes(1)
  expect(launchApp).toHaveBeenLastCalledWith('Discord')
  expect(learning.learn).toHaveBeenCalled()
})

test('AI intent is learned when run, with a note', async () => {
  const { orch, presented, learning } = learnSetup([
    { kind: 'intent', intent: { kind: 'checkPort', port: 8081 } }
  ])
  await orch.handleTranscript('8081 뭐야?')
  expect(learning.learn).toHaveBeenCalledWith('8081 뭐야?', { kind: 'checkPort', port: 8081 }, undefined)
  expect(presented).toEqual([bubble("checked · '8081 뭐야'를 기억했어요")])
})

test('AI killPort is learned only after yes', async () => {
  const { killPort, prompt, run } = confirmKill()
  const { orch, presented, learning } = learnSetup(
    [{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }],
    { killPort }
  )
  await orch.handleTranscript('8081 날려')
  expect(presented).toEqual([prompt]) // the same card as by rule
  expect(learning.learn).not.toHaveBeenCalled()
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalled()
  expect(learning.learn).toHaveBeenCalledWith('8081 날려', { kind: 'killPort', port: 8081 }, undefined)
  expect(presented[1]).toEqual(bubble("껐어요 · '8081 날려'를 기억했어요"))
})

test('not learned after cancel', async () => {
  const { killPort } = confirmKill()
  const { orch, presented, learning } = learnSetup(
    [{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }],
    { killPort }
  )
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('no')
  expect(learning.learn).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('취소했어요'))
})

test('AI server choice card: learned when a script is picked', async () => {
  const picks = [vi.fn(async () => bubble('dev 켬'))]
  const prompt: Presentation = { kind: 'card', title: '어떤 스크립트?', rows: [] }
  const start = vi.fn(async (): Promise<ToolOutcome> => ({ confirm: { prompt, run: picks[0], choices: picks } }))
  const s = learnSetup([{ kind: 'intent', intent: { kind: 'startServer' } }])
  s.deps.servers.start = start
  await s.orch.handleTranscript('서버 좀 띄워')
  expect(s.learning.learn).not.toHaveBeenCalled()
  await s.orch.handleAction('pick:0')
  expect(s.learning.learn).toHaveBeenCalledWith('서버 좀 띄워', { kind: 'startServer' }, undefined)
})

test('rule miss with same kind learns alias but not template', async () => {
  const { orch, presented, deps, learning } = learnSetup([aiLaunch('Discord', '디코')], {
    launchApp: launcher(),
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디코' }))
  })
  await orch.handleTranscript('디코 켜줘')
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '디코', 'Discord')
  expect(learning.learn).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble("Discord 켰어요 · '디코'를 기억했어요")])
})

test('AI app command with no rule learns both alias and template; alias note wins', async () => {
  const { orch, presented, deps, learning } = learnSetup([aiLaunch('Discord', '디코')], {
    launchApp: launcher()
  })
  await orch.handleTranscript('디코 띄워봐')
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '디코', 'Discord')
  expect(learning.learn).toHaveBeenCalledWith('디코 띄워봐', { kind: 'launchApp', app: 'Discord' }, '디코')
  expect(presented).toEqual([bubble("Discord 켰어요 · '디코'를 기억했어요")])
})

test('AI app command not learned when the tool failed', async () => {
  const { orch, learning } = learnSetup([aiLaunch('Discord', 'discord')], {
    launchApp: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('Discord 켜기에 실패했어요') }))
  })
  await orch.handleTranscript('discord 띄워봐')
  expect(learning.learn).not.toHaveBeenCalled()
})

test('a failing save never hides the result', async () => {
  const { orch, presented, learning } = learnSetup([
    { kind: 'intent', intent: { kind: 'checkPort', port: 8081 } }
  ])
  learning.learn.mockImplementation(() => {
    throw new Error('disk full')
  })
  await orch.handleTranscript('8081 뭐야')
  expect(presented).toEqual([bubble('checked')])
})

const portCandidates: Candidate[] = [
  { label: '8081번 포트 확인', intent: { kind: 'checkPort', port: 8081 } },
  { label: '8081번 포트 끄기', intent: { kind: 'killPort', port: 8081 } }
]
const candidateCard: Presentation = {
  kind: 'card',
  title: "'8081 날려'를 못 알아들었어요",
  rows: [
    { label: '1번', value: '8081번 포트 확인' },
    { label: '2번', value: '8081번 포트 끄기' }
  ],
  actions: [
    { id: 'pick:0', label: '1번' },
    { id: 'pick:1', label: '2번' },
    { id: 'no', label: '취소' }
  ]
}

test('candidate card when AI does not know; picking runs and learns', async () => {
  const { orch, presented, deps, learning } = learnSetup([{ kind: 'unknown' }], {}, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  expect(learning.candidates).toHaveBeenCalledWith('8081 날려')
  expect(presented).toEqual([candidateCard])
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'choose', index: 0 })
  await orch.handleTranscript('1번')
  expect(deps.checkPort).toHaveBeenCalledWith(8081)
  expect(learning.learn).toHaveBeenCalledWith('8081 날려', { kind: 'checkPort', port: 8081 }, undefined)
  expect(presented[1]).toEqual(bubble("checked · '8081 날려'를 기억했어요"))
})

test('candidate leads to confirm card', async () => {
  const { killPort, prompt, run } = confirmKill()
  const { orch, presented, learning } = learnSetup([{ kind: 'unknown' }], { killPort }, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('pick:1')
  expect(killPort).toHaveBeenCalledWith(8081)
  expect(presented[1]).toMatchObject({ kind: "card", title: prompt.kind === "card" ? prompt.title : "" })
  expect(learning.learn).toHaveBeenCalledWith('8081 날려', { kind: 'killPort', port: 8081 }, undefined)
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalled()
})

test('"응" on a candidate card runs and learns nothing', async () => {
  const { orch, presented, deps, learning } = learnSetup([{ kind: 'unknown' }], {}, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('yes')
  expect(deps.checkPort).not.toHaveBeenCalled()
  expect(learning.learn).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('몇 번인지 골라 주세요'))
})

test('no candidates → miss message or 아직 모르는 명령이에요', async () => {
  const a = learnSetup([{ kind: 'unknown' }])
  await a.orch.handleTranscript('뭐라뭐라')
  expect(a.presented).toEqual([bubble('아직 모르는 명령이에요: 뭐라뭐라')])
  const b = learnSetup([{ kind: 'error', reason: 'failed' }])
  await b.orch.handleTranscript('뭐라뭐라')
  expect(b.presented).toEqual([bubble('AI가 응답하지 않아요')])
})

test('AI failed with candidates → candidate card', async () => {
  const { orch, presented } = learnSetup([{ kind: 'error', reason: 'failed' }], {}, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  expect(presented).toEqual([candidateCard])
})

test('no key → notice once, then candidate card', async () => {
  const noKey: AiResult = { kind: 'error', reason: 'noKey' }
  const { orch, presented } = learnSetup([noKey, noKey], {}, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  expect(presented[0]).toEqual(bubble('AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)'))
  await orch.handleTranscript('8081 날려')
  expect(presented[1]).toEqual(candidateCard)
})

test('ai:false uses learned phrases but no candidate card', async () => {
  const { killPort, prompt, run } = confirmKill()
  const { orch, presented, interpret, learning } = learnSetup([], { killPort }, {
    matches: learnedKill,
    candidates: portCandidates
  })
  await orch.handleTranscript('3000 날려', { ai: false, source: 'wake' })
  expect(killPort).toHaveBeenCalledWith(3000)
  expect(run).not.toHaveBeenCalled()
  expect(presented[0]).toMatchObject({ kind: 'card', title: prompt.kind === 'card' ? prompt.title : '' })
  await orch.handleTranscript('8081 날려', { ai: false, source: 'wake' })
  expect(learning.candidates).not.toHaveBeenCalled()
  expect(interpret).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('아직 모르는 명령이에요: 8081 날려'))
})

test('misheard forgets the last learned phrase', async () => {
  const now = { t: 0 }
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck, now })
  await orch.handleTranscript('3000 뭐야')
  now.t = 29_000
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).toHaveBeenCalledWith('port|{} 뭐야')
  expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
  // only once
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(presented[2]).toEqual(bubble('잊을 게 없어요'))
})

test('misheard still forgets a few minutes later, while nothing else was shown', async () => {
  const now = { t: 0 }
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck, now })
  await orch.handleTranscript('3000 뭐야')
  now.t = 4 * 60_000
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).toHaveBeenCalledWith('port|{} 뭐야')
  expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
})

test('misheard after another command → 잊을 게 없어요', async () => {
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck })
  await orch.handleTranscript('3000 뭐야')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'checkPort', port: 5173 })
  await orch.handleTranscript('5173 확인')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).not.toHaveBeenCalled()
  expect(presented[2]).toEqual(bubble('잊을 게 없어요'))
})

test('bare 아니 after 30s forgets nothing (a plain 아니 is common speech)', async () => {
  const now = { t: 0 }
  const { orch, deps, learning } = learnSetup([], {}, { matches: learnedCheck, now })
  await orch.handleTranscript('3000 뭐야')
  now.t = 30_000
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(learning.forget).not.toHaveBeenCalled()
})

test('misheard after 5 minutes → 잊을 게 없어요', async () => {
  const now = { t: 0 }
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck, now })
  await orch.handleTranscript('3000 뭐야')
  now.t = 5 * 60_000
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('잊을 게 없어요'))
})

test('bare 아니 forgets when nothing pending', async () => {
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck })
  await orch.handleTranscript('3000 뭐야')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(learning.forget).toHaveBeenCalledWith('port|{} 뭐야')
  expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
})

test('forget button on learned confirm card cancels and forgets', async () => {
  const { killPort, prompt, run } = confirmKill()
  const { orch, presented, learning, deps } = learnSetup([], { killPort }, { matches: learnedKill })
  await orch.handleTranscript('3000 날려')
  expect(presented[0]).toEqual({
    ...prompt,
    actions: [...(prompt.kind === 'card' ? prompt.actions ?? [] : []), { id: 'forget', label: '잘못 알아들었어' }]
  })
  await orch.handleAction('forget')
  expect(run).not.toHaveBeenCalled()
  expect(learning.forget).toHaveBeenCalledWith('port|{} 날려')
  expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(presented[2]).toEqual(bubble('확인할 게 없어요'))
})

test('plain 아니 on a learned confirm card only cancels', async () => {
  const { killPort } = confirmKill()
  const { orch, presented, learning, deps } = learnSetup([], { killPort }, { matches: learnedKill })
  await orch.handleTranscript('3000 날려')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(learning.forget).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('취소했어요'))
})

test('misheard with a card that no learned phrase brought up cancels it', async () => {
  const { killPort, run } = confirmKill()
  const { orch, presented, deps, learning } = learnSetup([], {
    killPort,
    match: vi.fn(() => ({ kind: 'killPort' as const, port: 3000 }))
  })
  await orch.handleTranscript('3000번 포트 꺼')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(run).not.toHaveBeenCalled()
  expect(learning.forget).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('취소했어요'))
})

test('잊을 게 없어요', async () => {
  const { orch, presented } = learnSetup([], {}, {})
  orch['deps'].match = vi.fn(() => ({ kind: 'misheard' as const }))
  await orch.handleTranscript('잘못 알아들었어')
  expect(presented).toEqual([bubble('잊을 게 없어요')])
})

test('learned launchApp can be corrected with 아니, ○○', async () => {
  const { orch, presented, deps } = learnSetup([], { launchApp: launcher() }, {
    matches: {
      '크롬 띄워': [{ key: 'app|{} 띄워', intent: { kind: 'launchApp', app: '크롬' }, spoken: '크롬' }]
    }
  })
  await orch.handleTranscript('크롬 띄워')
  expect(presented[0]).toEqual(bubble('크롬 켰어요'))
  await orch.handleTranscript('아니, Discord')
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '크롬', 'Discord')
})

test('learningStats bubble', async () => {
  const { orch, presented, learning } = learnSetup([], {
    match: vi.fn(() => ({ kind: 'learningStats' as const }))
  })
  await orch.handleTranscript('얼마나 배웠어')
  expect(presented[0]).toEqual(bubble('배운 표현 23개, 최근 7일 AI 없이 처리한 비율 81%'))
  learning.stats.mockReturnValueOnce({ phrases: 0, noAiRate: null })
  await orch.handleTranscript('얼마나 배웠어')
  expect(presented[1]).toEqual(bubble('배운 표현 0개'))
})

test('records one entry per utterance with by and result', async () => {
  const { orch, learning, deps } = learnSetup([aiLaunch('Discord', '디코')], {
    launchApp: launcher()
  })
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'checkPort', port: 3000 })
  await orch.handleTranscript('3000번 포트 확인')
  expect(learning.record).toHaveBeenLastCalledWith({
    text: '3000번 포트 확인',
    source: 'hotkey',
    by: 'rule',
    kind: 'checkPort',
    value: 3000,
    result: 'ok'
  })
  // a rule miss that the AI then handled is recorded once, as the AI's
  learning.record.mockClear()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'launchApp', app: '디코' })
  await orch.handleTranscript('디코 켜줘', { source: 'wake' })
  expect(learning.record).toHaveBeenCalledTimes(1)
  expect(learning.record).toHaveBeenCalledWith({
    text: '디코 켜줘',
    source: 'wake',
    by: 'ai',
    kind: 'launchApp',
    value: 'Discord',
    result: 'ok'
  })
})

test('project, confirm, cancel and unknown are recorded', async () => {
  const { killPort } = confirmKill()
  const { orch, learning, deps } = learnSetup([{ kind: 'unknown' }], { killPort })
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'startServer' })
  await orch.handleTranscript('서버 켜줘')
  expect(learning.record).toHaveBeenLastCalledWith(
    expect.objectContaining({ by: 'rule', kind: 'startServer', project: 'blog', result: 'ok' })
  )
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 8081 })
  await orch.handleTranscript('8081번 포트 꺼')
  expect(learning.record).toHaveBeenLastCalledWith(
    expect.objectContaining({ by: 'rule', kind: 'killPort', value: 8081, result: 'asked' })
  )
  await orch.handleAction('no')
  expect(learning.record).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: null, by: 'none', result: 'cancel' })
  )
  await orch.handleTranscript('뭐라뭐라')
  expect(learning.record).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: '뭐라뭐라', by: 'none', result: 'unknown' })
  )
})

test('answer recorded as question', async () => {
  const { orch, learning } = learnSetup([cmdAnswer])
  await orch.handleTranscript('npm 캐시 지우는 명령 뭐야?')
  expect(learning.record).toHaveBeenCalledWith(
    expect.objectContaining({ by: 'ai', result: 'question' })
  )
})

test('candidate card works without an AI back end (rules-only mode)', async () => {
  const s = learnSetup([], { ai: undefined }, { candidates: portCandidates })
  await s.orch.handleTranscript('8081 날려')
  expect(s.presented).toEqual([candidateCard])
})

// Review fixes (2026-12-04): forgetting a phrase right after it was learned, and no
// learning from a command that could not find its project.

test('misheard right after the AI taught a phrase forgets it', async () => {
  const { orch, presented, deps, learning } = learnSetup([
    { kind: 'intent', intent: { kind: 'checkPort', port: 8081 } }
  ])
  await orch.handleTranscript('8081 뭐야')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).toHaveBeenCalledWith('learned-key')
  expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
})

test('misheard right after yes on an AI confirm card forgets what it taught', async () => {
  const { killPort } = confirmKill()
  const { orch, deps, learning } = learnSetup(
    [{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }],
    { killPort }
  )
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('yes')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).toHaveBeenCalledWith('learned-key')
})

test('misheard right after a candidate pick forgets what it taught', async () => {
  const { orch, deps, learning } = learnSetup([{ kind: 'unknown' }], {}, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('pick:0')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(learning.forget).toHaveBeenCalledWith('learned-key')
})

test('AI project command not learned when no project could be found', async () => {
  const { orch, presented, learning } = learnSetup(
    [{ kind: 'intent', intent: { kind: 'startServer' } }],
    { resolveProject: vi.fn(async () => ({ error: '어느 프로젝트인지 모르겠어요' })) }
  )
  await orch.handleTranscript('서버 좀 띄워')
  expect(learning.learn).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble('어느 프로젝트인지 모르겠어요')])
})

test('candidate project command not learned when no project could be found', async () => {
  const { orch, learning } = learnSetup(
    [{ kind: 'unknown' }],
    { resolveProject: vi.fn(async () => ({ error: '어느 프로젝트인지 모르겠어요' })) },
    { candidates: [{ label: '서버 켜기', intent: { kind: 'startServer' } }] }
  )
  await orch.handleTranscript('그거 켜')
  await orch.handleAction('pick:0')
  expect(learning.learn).not.toHaveBeenCalled()
})

// Fresh-review fixes (2026-12-04)

test('됐어 or 그만 do not forget a learned phrase', async () => {
  const { orch, presented, deps, learning } = learnSetup([], {}, { matches: learnedCheck })
  await orch.handleTranscript('3000 뭐야')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('됐어')
  expect(learning.forget).not.toHaveBeenCalled()
  expect(presented[1]).toEqual(bubble('확인할 게 없어요'))
})

test('아니야 still forgets a learned phrase', async () => {
  const { orch, deps, learning } = learnSetup([], {}, { matches: learnedCheck })
  await orch.handleTranscript('3000 뭐야')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니야.')
  expect(learning.forget).toHaveBeenCalledWith('port|{} 뭐야')
})

test('correcting a fixed-value learned app phrase adds no alias to the real name and forgets it', async () => {
  const { orch, deps, learning } = learnSetup([], { launchApp: launcher() }, {
    matches: { '디 코 띄워': [{ key: 'none|디 코 띄워', intent: { kind: 'launchApp', app: 'Discord' } }] }
  })
  await orch.handleTranscript('디 코 띄워')
  await orch.handleTranscript('아니, 크롬')
  expect(deps.launchApp).toHaveBeenLastCalledWith('크롬')
  expect(deps.learnAlias).not.toHaveBeenCalled()
  expect(learning.forget).toHaveBeenCalledWith('none|디 코 띄워')
})

test('a candidate that leads to a confirm card gets the forget button', async () => {
  const { killPort, run } = confirmKill()
  const { orch, presented, deps, learning } = learnSetup([{ kind: 'unknown' }], { killPort }, { candidates: portCandidates })
  await orch.handleTranscript('8081 날려')
  await orch.handleAction('pick:1')
  const card = presented[1]
  expect(card.kind === 'card' && card.actions?.map((a) => a.id)).toEqual(['yes', 'no', 'forget'])
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
  await orch.handleTranscript('잘못 알아들었어')
  expect(run).not.toHaveBeenCalled()
  expect(learning.forget).toHaveBeenCalledWith('learned-key')
  expect(presented[2]).toEqual(bubble('그 말은 잊을게요'))
})

// --- 비슷한 이름 맞추기 (voice accuracy B3) ---

test('guessed app name runs with a note', async () => {
  const launchApp = launcher()
  const guessName = vi.fn(async (kind: 'app' | 'project', spoken: string) =>
    kind === 'app' && spoken === '그럼' ? '크롬' : null
  )
  const { orch, presented, interpret } = aiSetup([], {
    launchApp,
    guessName,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '그럼' }))
  })
  await orch.handleTranscript('그럼 켜줘')
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['그럼', '크롬'])
  expect(interpret).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble("크롬 켰어요 · '크롬'으로 알아들었어요")])
})

test('guessed project name runs with a note', async () => {
  const resolveProject = vi.fn(async (spoken?: string) =>
    spoken === 'blog'
      ? { project: proj }
      : { error: `'${spoken}' 프로젝트를 못 찾았어요`, miss: true as const }
  )
  const openProject = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('blog 열었어요'), ok: true }))
  const { orch, presented } = aiSetup([], {
    resolveProject,
    openProject,
    guessName: vi.fn(async () => 'blog'),
    match: vi.fn(() => ({ kind: 'openProject' as const, project: 'blgo' }))
  })
  await orch.handleTranscript('blgo 열어줘')
  expect(resolveProject.mock.calls.map((c) => c[0])).toEqual(['blgo', 'blog'])
  expect(presented).toEqual([bubble("blog 열었어요 · 'blog'(으)로 알아들었어요")])
})

test('no guess without wake word', async () => {
  const guessName = vi.fn(async () => '크롬')
  const { orch } = setup({
    launchApp: launcher(),
    guessName,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '그럼' }))
  })
  await orch.handleTranscript('그럼 켜줘', { ai: false })
  expect(guessName).not.toHaveBeenCalled()
})

test('guess that also misses falls through to ai', async () => {
  const launchApp = launcher()
  const { orch, interpret } = aiSetup([aiLaunch('Discord', '디코')], {
    launchApp,
    guessName: vi.fn(async () => '디스코'),
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디코' }))
  })
  await orch.handleTranscript('디코 켜줘')
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['디코', '디스코', 'Discord'])
  expect(interpret).toHaveBeenCalledTimes(1)
})

test('a wrong guess can be corrected with "아니, ○○" and the misheard name is learned', async () => {
  const launchApp = vi.fn(async (app: string): Promise<ToolOutcome> =>
    ['크롬', '그림판'].includes(app)
      ? { present: bubble(`${app} 켰어요`), ok: true }
      : { present: bubble(`'${app}' 바로가기를 못 찾았어요`), miss: true }
  )
  const match = vi.fn((): Intent | null => null)
  match.mockReturnValueOnce({ kind: 'launchApp', app: '그림' })
  const { orch, presented, deps } = aiSetup([], {
    launchApp,
    guessName: vi.fn(async () => '크롬'),
    match
  })
  await orch.handleTranscript('그림 켜줘')
  expect(presented[0]).toEqual(bubble("크롬 켰어요 · '크롬'으로 알아들었어요"))
  await orch.handleTranscript('아니, 그림판')
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['그림', '크롬', '그림판'])
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '그림', '그림판')
})

// --- "○○ 열어줘": 앱이 없으면 같은 이름의 프로젝트 ---

test('"○○ 열어줘" opens the project of that name when there is no such app', async () => {
  const launchApp = launcher()
  const resolveProject = vi.fn(async (spoken?: string) =>
    spoken === '패스믹스'
      ? { project: proj }
      : { error: `'${spoken}' 프로젝트를 못 찾았어요`, miss: true as const }
  )
  const openProject = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('blog 열었어요'), ok: true }))
  const { orch, presented, interpret } = aiSetup([], {
    launchApp,
    resolveProject,
    openProject,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '패스믹스' }))
  })
  await orch.handleTranscript('패스믹스 열어줘')
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['패스믹스'])
  expect(openProject).toHaveBeenCalledTimes(1)
  expect(interpret).not.toHaveBeenCalled()
  expect(presented).toEqual([bubble('blog 열었어요')])
})

test('"○○ 켜줘" never opens a project', async () => {
  const openProject = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('blog 열었어요'), ok: true }))
  const { orch } = aiSetup([], {
    launchApp: launcher(),
    openProject,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '패스믹스' }))
  })
  await orch.handleTranscript('패스믹스 켜줘')
  expect(openProject).not.toHaveBeenCalled()
})

// --- 후속 듣기: 답을 기다리는 카드 ---

test('waitingCard is the confirm card until answered or expired', async () => {
  const { orch, deps } = killSetup()
  expect(orch.waitingCard).toBeNull()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 죽여')
  const card = orch.waitingCard
  expect(card).not.toBeNull()
  expect(orch.waitingCard).toBe(card) // same object while the same card waits
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응', { source: 'followup', ai: false })
  expect(orch.waitingCard).toBeNull()
})

// --- 호출어가 받아쓰기에서만 빠진 말: 이름을 못 찾을 때만 AI (2026-12-05 사용자 결정) ---

test('aiOnNameMiss: a rule command whose name misses asks the AI and learns the alias', async () => {
  const launchApp = launcher()
  const { orch, presented, interpret, deps } = aiSetup([aiLaunch('Discord', '디스코')], {
    launchApp,
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디스코' }))
  })
  await orch.handleTranscript('디스코 켜줘', { ai: false, aiOnNameMiss: true, source: 'wake' })
  expect(interpret).toHaveBeenCalledTimes(1)
  expect(launchApp.mock.calls.map((c) => c[0])).toEqual(['디스코', 'Discord'])
  expect(presented.at(-1)?.kind).toBeDefined()
  expect(deps.learnAlias).toHaveBeenCalledWith('app', '디스코', 'Discord')
})

test('aiOnNameMiss: no AI when the rules did not read a command', async () => {
  const { orch, interpret } = aiSetup([aiLaunch('Discord')])
  await orch.handleTranscript('오늘 날씨 어때', { ai: false, aiOnNameMiss: true, source: 'wake' })
  expect(interpret).not.toHaveBeenCalled()
})

// final review (ruling 14): without the wake word the AI may only fix the name of the command the rules read
test('aiOnNameMiss: an AI intent of another kind does not run', async () => {
  const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad.exe' }))
  const { orch, presented, interpret, deps } = aiSetup(
    [{ kind: 'intent', intent: { kind: 'typeText', text: '좋아' } }],
    { launchApp: launcher(), typeText, match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디스코' })) }
  )
  await orch.handleTranscript('디스코 켜줘', { ai: false, aiOnNameMiss: true, source: 'wake' })
  expect(interpret).toHaveBeenCalledTimes(1)
  expect(typeText).not.toHaveBeenCalled()
  expect(vi.mocked(deps.launchApp).mock.calls.map((c) => c[0])).toEqual(['디스코'])
  expect(presented.at(-1)).toEqual(bubble("'디스코' 바로가기를 못 찾았어요"))
})

test('aiOnNameMiss: an AI screen question, answer or routine is not taken either', async () => {
  const askScreen = vi.fn()
  for (const r of [
    { kind: 'intent', intent: { kind: 'askScreen', question: '이거 뭐야', where: false } },
    { kind: 'answer', text: '답이에요' },
    { kind: 'routine', days: [1], time: '08:00', steps: ['크롬 켜줘'] }
  ] as AiResult[]) {
    const { orch, presented } = aiSetup([r], {
      launchApp: launcher(),
      askScreen: askScreen as unknown as Deps['askScreen'],
      match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디스코' }))
    })
    await orch.handleTranscript('디스코 켜줘', { ai: false, aiOnNameMiss: true, source: 'wake' })
    expect(presented).toEqual([bubble("'디스코' 바로가기를 못 찾았어요")])
  }
  expect(askScreen).not.toHaveBeenCalled()
})

test('aiOnNameMiss: runAi refuses the kinds no-wake speech never runs, even of the same kind', async () => {
  const pressControl = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble("'셔플' 버튼을 못 찾았어요"), miss: true }))
  const { orch, interpret } = aiSetup(
    [{ kind: 'intent', intent: { kind: 'pressControl', app: 'Spotify', control: 'Shuffle', action: 'on' } }],
    { pressControl, match: vi.fn(() => ({ kind: 'pressControl' as const, app: '스포티파이', control: '셔플', action: 'on' as const })) }
  )
  await orch.handleTranscript('스포티파이에서 셔플 켜', { ai: false, aiOnNameMiss: true, source: 'wake' })
  expect(interpret).toHaveBeenCalledTimes(1)
  // the rule's own press only: never the AI's
  expect(pressControl).toHaveBeenCalledTimes(1)
  expect(pressControl).toHaveBeenCalledWith({ kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
})

test('with the wake word the AI may still read a typing sentence', async () => {
  const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad.exe' }))
  const { orch } = aiSetup([{ kind: 'intent', intent: { kind: 'typeText', text: '좋아' } }], { typeText })
  await orch.handleTranscript('좋다고 넣어줘', { ai: true, source: 'wake' })
  expect(typeText).toHaveBeenCalledWith('좋아')
})

test('ai: false alone still never asks the AI on a name miss', async () => {
  const { orch, interpret } = aiSetup([aiLaunch('Discord')], {
    launchApp: launcher(),
    match: vi.fn(() => ({ kind: 'launchApp' as const, app: '디스코' }))
  })
  await orch.handleTranscript('디스코 켜줘', { ai: false, source: 'wake' })
  expect(interpret).not.toHaveBeenCalled()
})

const unsureCard: Presentation = {
  kind: 'card',
  title: "'blog' 말하는 거죠?",
  rows: [],
  actions: [
    { id: 'yes', label: '네' },
    { id: 'no', label: '아니요' }
  ]
}
const aiUnsure = (kind: 'openProject' | 'startServer', spokenName?: string): AiResult => ({
  kind: 'intent',
  intent: { kind, project: 'blog' },
  ...(spokenName ? { spokenName } : {}),
  unsure: true
})

test('a project picked by its description asks first; yes runs it and learns the alias', async () => {
  const { orch, presented, deps } = aiSetup([aiUnsure('openProject', '글 쓰는 거')])
  await orch.handleTranscript('글 쓰는 거 열어줘')
  expect(deps.openProject).not.toHaveBeenCalled()
  expect(presented).toEqual([unsureCard])
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(deps.openProject).toHaveBeenCalledWith(proj)
  expect(deps.learnAlias).toHaveBeenCalledWith('project', '글 쓰는 거', 'blog')
  expect(presented[1]).toEqual(bubble("opened · '글 쓰는 거'를 기억했어요"))
})

test('no to an unsure project runs nothing and learns nothing', async () => {
  const { orch, deps } = aiSetup([aiUnsure('openProject', '글 쓰는 거')])
  await orch.handleTranscript('글 쓰는 거 열어줘')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(deps.openProject).not.toHaveBeenCalled()
  expect(deps.learnAlias).not.toHaveBeenCalled()
})

test('an unsure server start asks too, and yes starts it and learns', async () => {
  const { orch, presented, deps } = aiSetup([aiUnsure('startServer', '글 쓰는 거')])
  await orch.handleTranscript('글 쓰는 거 서버 켜줘')
  expect(deps.servers.start).not.toHaveBeenCalled()
  expect(presented).toEqual([unsureCard])
  await orch.handleAction('yes')
  expect(deps.servers.start).toHaveBeenCalledWith(proj)
  expect(deps.learnAlias).toHaveBeenCalledWith('project', '글 쓰는 거', 'blog')
})

test('unsure without a project (current project) runs at once', async () => {
  const { orch, presented, deps } = aiSetup([
    { kind: 'intent', intent: { kind: 'openProject' }, unsure: true }
  ])
  await orch.handleTranscript('그거 열어줘')
  expect(deps.openProject).toHaveBeenCalled()
  expect(presented.some((p) => p.kind === 'card')).toBe(false)
})

test('unsure with no spoken name, or the name itself, asks but learns no alias', async () => {
  for (const r of [aiUnsure('openProject'), aiUnsure('openProject', 'Blog')]) {
    const { orch, presented, deps } = aiSetup([r])
    await orch.handleTranscript('열어줘 그거')
    expect(presented).toEqual([unsureCard])
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
    await orch.handleTranscript('응')
    expect(deps.openProject).toHaveBeenCalledWith(proj)
    expect(deps.learnAlias).not.toHaveBeenCalled()
  }
})

test('yes to an unsure project that then misses learns no alias', async () => {
  const openProject = vi.fn(async (): Promise<ToolOutcome> => ({
    present: bubble('못 열었어요'),
    miss: true
  }))
  const { orch, deps } = aiSetup([aiUnsure('openProject', '글 쓰는 거')], { openProject })
  await orch.handleTranscript('글 쓰는 거 열어줘')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: true })
  await orch.handleTranscript('응')
  expect(openProject).toHaveBeenCalled()
  expect(deps.learnAlias).not.toHaveBeenCalled()
})

// ── Google (2026-12-05) ──

function googleTools() {
  const prompt: Presentation = {
    kind: 'card',
    title: '일정을 저장할까요?',
    rows: [],
    actions: [
      { id: 'yes', label: '저장' },
      { id: 'no', label: '취소' }
    ]
  }
  const run = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('저장했어요') }))
  return {
    prompt,
    run,
    google: {
      addEvent: vi.fn(async (): Promise<ToolOutcome> => ({ confirm: { prompt, run } })),
      showSchedule: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('오늘 일정') })),
      showMail: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('메일') })),
      action: vi.fn(async (): Promise<ToolOutcome | null> => ({ present: bubble('복사했어요') }))
    }
  }
}
const event = { title: '치과', date: '2026-12-06', time: '15:00' }

test('Google: an event asks first, "응" saves it', async () => {
  const g = googleTools()
  const { orch, presented } = setup({ google: g.google }, { kind: 'addEvent', event })
  await orch.handleTranscript('내일 3시 치과 일정 잡아줘')
  expect(g.google.addEvent).toHaveBeenCalledWith(event)
  expect(presented).toEqual([g.prompt])
  await orch.handleAction('yes')
  expect(g.run).toHaveBeenCalledTimes(1)
  expect(presented[1]).toEqual(bubble('저장했어요'))
})

test('Google: schedule and mail questions', async () => {
  const g = googleTools()
  const s = setup({ google: g.google }, { kind: 'showSchedule', day: 'tomorrow' })
  await s.orch.handleTranscript('내일 일정 알려줘')
  expect(g.google.showSchedule).toHaveBeenCalledWith('tomorrow')
  vi.mocked(s.deps.match).mockReturnValueOnce({ kind: 'showMail' })
  await s.orch.handleTranscript('메일 온 거 있어')
  expect(s.presented).toEqual([bubble('오늘 일정'), bubble('메일')])
})

test('Google: without the Google tools it says how to connect', async () => {
  const { orch, presented } = setup({}, { kind: 'showMail' })
  await orch.handleTranscript('메일 온 거 있어')
  expect(presented).toEqual([
    bubble("Google에 연결되지 않았어요. 트레이에서 'Google 연결'을 눌러 주세요")
  ])
})

test('Google: a google:<n> click goes to the tools; null shows nothing', async () => {
  const g = googleTools()
  const { orch, presented } = setup({ google: g.google })
  await orch.handleAction('google:7')
  expect(g.google.action).toHaveBeenCalledWith(7)
  expect(presented).toEqual([bubble('복사했어요')])
  g.google.action.mockResolvedValueOnce(null)
  await orch.handleAction('google:8')
  expect(presented).toHaveLength(1)
})

test('Google: an AI-read event is not learned as a phrase, and the history has no title', async () => {
  const g = googleTools()
  const { orch, learning, interpret } = learnSetup(
    [{ kind: 'intent', intent: { kind: 'addEvent', event } }],
    { google: g.google }
  )
  await orch.handleTranscript('다음 주 셋째 금요일 치과 잡아줘')
  expect(interpret).toHaveBeenCalledTimes(1)
  await orch.handleAction('yes')
  expect(g.run).toHaveBeenCalledTimes(1)
  expect(learning.learn).not.toHaveBeenCalled()
  const rec = learning.record.mock.calls.map((c) => c[0] as Record<string, unknown>)
  expect(rec[0]).toMatchObject({ by: 'ai', kind: 'addEvent', result: 'asked' })
  expect(rec[0]).not.toHaveProperty('value')
  // no calendar or mail content: not the sentence (it holds the title), not the event fields
  expect(rec[0].text).toBe(null)
  expect(JSON.stringify(rec)).not.toContain('치과')
  expect(JSON.stringify(rec)).not.toContain('2026-12-06')
})

test('Google: a rule-read event keeps no sentence in the history either', async () => {
  const g = googleTools()
  const { orch, learning } = learnSetup([], { google: g.google })
  vi.mocked(orch['deps'].match).mockReturnValueOnce({ kind: 'addEvent', event })
  await orch.handleTranscript('내일 3시 치과 일정 잡아줘')
  const rec = learning.record.mock.calls.map((c) => c[0] as Record<string, unknown>)
  expect(rec[0]).toMatchObject({ by: 'rule', kind: 'addEvent', text: null })
})

test('notifyWhenFree: a waiting priority notice is not pushed out by a plain one', async () => {
  const { orch, presented, deps, runTimers } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  const code: Presentation = { kind: 'bubble', text: '인증번호 482913' }
  orch.notifyWhenFree(code, { priority: true })
  orch.notifyWhenFree(notice)
  await orch.handleAction('no')
  runTimers()
  expect(presented.slice(1)).toEqual([bubble('취소했어요'), code])
})

test('notifyWhenFree: a priority notice replaces a plain waiting one', async () => {
  const { orch, presented, deps, runTimers } = deferSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  const code: Presentation = { kind: 'bubble', text: '인증번호 482913' }
  orch.notifyWhenFree(notice)
  orch.notifyWhenFree(code, { priority: true })
  await orch.handleAction('no')
  runTimers()
  expect(presented.slice(1)).toEqual([bubble('취소했어요'), code])
})

test('markGame remembers the program in front', async () => {
  const mark = vi.fn((game: boolean) => (game ? 'hades' : 'tool'))
  const { presented, orch } = setup({ games: { mark, mode: vi.fn() } }, { kind: 'markGame', game: true })
  await orch.handleTranscript('이것도 게임이야')
  expect(mark).toHaveBeenCalledWith(true)
  expect(presented[0]).toEqual(bubble('게임으로 기억할게요: hades'))
})

test('markGame false, and an unknown window', async () => {
  const mark = vi.fn((): string | null => 'tool')
  const { presented, orch, deps } = setup({ games: { mark, mode: vi.fn() } }, { kind: 'markGame', game: false })
  await orch.handleTranscript('이건 게임 아니야')
  expect(presented[0]).toEqual(bubble('게임이 아닌 걸로 기억할게요: tool'))
  mark.mockReturnValueOnce(null)
  await orch.handleTranscript('이건 게임 아니야')
  expect(presented[1]).toEqual(bubble('어떤 프로그램인지 모르겠어요'))
  expect(deps.match).toHaveBeenCalledTimes(2)
})

test('gameMode by voice goes to the same switch as the menu', async () => {
  const mode = vi.fn()
  const { orch } = setup({ games: { mark: vi.fn(() => null), mode } }, { kind: 'gameMode', on: true })
  await orch.handleTranscript('게임 모드 켜줘')
  expect(mode).toHaveBeenCalledWith(true)
})

test('game phrases without games deps say so', async () => {
  const { presented, orch } = setup({}, { kind: 'markGame', game: true })
  await orch.handleTranscript('이것도 게임이야')
  expect(presented[0]).toEqual(bubble('게임 모드를 쓸 수 없어요'))
})

describe('AI budget (Task B)', () => {
  const budget = (b: Partial<import('../src/main/learn/history').AiBudget>) => ({
    calls: 50,
    medianUsd: 0.00020333,
    medianMs: 1900,
    todayUsd: 0.05,
    monthUsd: 0.41,
    ...b
  })

  test('"AI 얼마나 썼어?" bubble: medians and this month', async () => {
    const { orch, presented, learning } = learnSetup([], {
      match: vi.fn(() => ({ kind: 'aiBudget' as const }))
    })
    Object.assign(learning, { budget: vi.fn(() => budget({})) })
    await orch.handleTranscript('AI 얼마나 썼어?')
    expect(presented[0]).toEqual(bubble('최근 50번 중앙값 $0.0002 · 1.9초, 이번 달 $0.41'))
  })

  test('over the Atticus target ($0.002 · 6s) says so', async () => {
    const { orch, presented, learning } = learnSetup([], {
      match: vi.fn(() => ({ kind: 'aiBudget' as const }))
    })
    const b = vi.fn(() => budget({ medianMs: 7000 }))
    Object.assign(learning, { budget: b })
    await orch.handleTranscript('AI 얼마나 썼어?')
    expect(presented[0]).toEqual(bubble('최근 50번 중앙값 $0.0002 · 7.0초, 이번 달 $0.41 (목표보다 느려요)'))
    b.mockReturnValueOnce(budget({ medianUsd: 0.003, medianMs: 7000 }))
    await orch.handleTranscript('AI 얼마나 썼어?')
    expect(presented[1]).toEqual(bubble('최근 50번 중앙값 $0.003 · 7.0초, 이번 달 $0.41 (목표보다 느리고 비싸요)'))
    b.mockReturnValueOnce(budget({ calls: 0, medianUsd: null, medianMs: null, monthUsd: 0 }))
    await orch.handleTranscript('AI 얼마나 썼어?')
    expect(presented[2]).toEqual(bubble('아직 AI를 쓴 기록이 없어요'))
  })

  test('the AI call is recorded with the sentence', async () => {
    const usage = {
      model: 'claude-haiku-5-5',
      ms: 1234,
      usd: 0.0002,
      inputTokens: 1,
      outputTokens: 1,
      cacheWrite: 0,
      cacheRead: 0,
      searches: 0
    }
    const { orch, learning } = learnSetup([{ ...aiLaunch('Discord', '디코'), usage }], {
      launchApp: launcher()
    })
    await orch.handleTranscript('디코 켜줘')
    expect(learning.record).toHaveBeenCalledWith(
      expect.objectContaining({ by: 'ai', ai: [{ model: 'claude-haiku-5-5', ms: 1234, usd: 0.0002 }] })
    )
  })
})

describe('model escalation (Task C)', () => {
  const SONNET = { model: 'claude-sonnet-5-5' }

  test('① Haiku does not know → the same sentence once more with Sonnet, before the card', async () => {
    const { orch, interpret, presented } = learnSetup(
      [{ kind: 'unknown' }, aiLaunch('Discord', '디코')],
      { launchApp: launcher() },
      { candidates: [{ intent: { kind: 'showClaude' }, label: 'Claude 창 보여 주기' }] }
    )
    await orch.handleTranscript('디코 띄워봐')
    expect(interpret).toHaveBeenCalledTimes(2)
    expect(interpret.mock.calls[0]).toHaveLength(2) // Haiku: no options
    expect(interpret.mock.calls[1][2]).toEqual(SONNET)
    expect((presented[0] as { text: string }).text).toMatch(/^Discord 켰어요/)
  })

  test('① Sonnet does not know either → the candidate card as before', async () => {
    const { orch, interpret, presented } = learnSetup([], {}, {
      candidates: [{ intent: { kind: 'showClaude' }, label: 'Claude 창 보여 주기' }]
    })
    await orch.handleTranscript('이상한 거 켜줘')
    expect(interpret).toHaveBeenCalledTimes(2)
    expect(presented[0]).toMatchObject({ kind: 'card', title: "'이상한 거 켜줘'를 못 알아들었어요" })
  })

  test('① small talk Haiku left alone is not asked again', async () => {
    const { orch, interpret } = learnSetup([])
    await orch.handleTranscript('점심 뭐 먹지')
    expect(interpret).toHaveBeenCalledTimes(1)
  })

  test('② the same sentence again within 90s after "don\'t know" → Sonnet from the start', async () => {
    const now = { t: 1000 }
    const { orch, interpret } = learnSetup([], { launchApp: launcher() }, { now })
    await orch.handleTranscript('하루 열어줘')
    expect(interpret).toHaveBeenCalledTimes(2) // Haiku, then Sonnet (①)
    now.t += 30_000
    interpret.mockResolvedValueOnce(aiLaunch('Discord'))
    await orch.handleTranscript('하루 좀 열어줘')
    expect(interpret).toHaveBeenCalledTimes(3)
    expect(interpret.mock.calls[2][2]).toEqual(SONNET)
  })

  test('② after "아니" to what the AI did, the repeat goes to Sonnet', async () => {
    const now = { t: 1000 }
    const { killPort } = confirmKill()
    const { orch, interpret, deps } = learnSetup(
      [{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }],
      { killPort },
      { now }
    )
    await orch.handleTranscript('그거 날려줘')
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
    await orch.handleTranscript('아니')
    now.t += 10_000
    await orch.handleTranscript('그거 날려줘')
    expect(interpret.mock.calls[1][2]).toEqual(SONNET)
  })

  test('② not after 90 seconds, and not after a success', async () => {
    const now = { t: 1000 }
    const { orch, interpret } = learnSetup([], { launchApp: launcher() }, { now })
    await orch.handleTranscript('하루 열어줘')
    now.t += 91_000
    await orch.handleTranscript('하루 열어줘')
    expect(interpret.mock.calls[2]).toHaveLength(2) // Haiku first again
    interpret.mockReset()
    interpret.mockResolvedValueOnce(aiLaunch('Discord'))
    await orch.handleTranscript('디코 해줘')
    now.t += 5_000
    interpret.mockResolvedValueOnce(aiLaunch('Discord'))
    await orch.handleTranscript('디코 해줘')
    expect(interpret.mock.calls[1]).toHaveLength(2)
  })

  test('③ "아니, ○○" that rules and aliases cannot find → Sonnet reads it; alias learned', async () => {
    const haru: Project = { name: 'Haru', path: 'C:\p\Haru' }
    const resolveProject = vi.fn(async (spoken?: string) =>
      spoken === 'blog' ? { project: proj } : spoken === 'Haru' ? { project: haru } : { error: 'x', miss: true as const }
    )
    const openProject = vi.fn(async (p: Project): Promise<ToolOutcome> => ({
      present: bubble(`${p.name} 열었어요`),
      ok: true
    }))
    const { orch, interpret, deps, presented } = learnSetup(
      [
        { kind: 'intent', intent: { kind: 'openProject', project: 'blog' }, spokenName: '블로그' },
        { kind: 'intent', intent: { kind: 'openProject', project: 'Haru' }, spokenName: '하루' }
      ],
      { resolveProject, openProject }
    )
    await orch.handleTranscript('블로그 좀')
    await orch.handleTranscript('아니, 하루')
    expect(interpret).toHaveBeenCalledTimes(2)
    expect(interpret.mock.calls[1][0]).toBe('하루 열어줘')
    expect(interpret.mock.calls[1][2]).toEqual(SONNET)
    expect(openProject).toHaveBeenLastCalledWith(haru)
    expect(deps.learnAlias).toHaveBeenLastCalledWith('project', '하루', 'Haru')
    expect((presented[1] as { text: string }).text).toMatch(/^Haru 열었어요/)
  })

  test('both calls are kept in the history line', async () => {
    const use = (model: string, usd: number) => ({
      model,
      ms: 10,
      usd,
      inputTokens: 1,
      outputTokens: 1,
      cacheWrite: 0,
      cacheRead: 0,
      searches: 0
    })
    const { orch, learning } = learnSetup(
      [
        { kind: 'unknown', usage: use('claude-haiku-5-5', 0.0002) },
        { ...aiLaunch('Discord'), usage: use('claude-sonnet-5-5', 0.004) }
      ],
      { launchApp: launcher() }
    )
    await orch.handleTranscript('디코 해봐')
    expect(learning.record).toHaveBeenCalledWith(
      expect.objectContaining({
        ai: [
          { model: 'claude-haiku-5-5', ms: 10, usd: 0.0002 },
          { model: 'claude-sonnet-5-5', ms: 10, usd: 0.004 }
        ]
      })
    )
  })
})

describe('"기억해" rules (Task E)', () => {
  function rulesSetup(intent: Intent) {
    const list: string[] = []
    const rules = {
      add: vi.fn((t: string) => (t.length < 5 ? null : (list.unshift(t), t))),
      list: vi.fn(() => [...list]),
      removeAt: vi.fn((i: number) => (i < list.length ? list.splice(i, 1)[0] : null)),
      removeText: vi.fn((p: string) => {
        const i = list.findIndex((r) => r.includes(p))
        return i < 0 ? null : list.splice(i, 1)[0]
      })
    }
    const s = learnSetup([], { rules, match: vi.fn(() => intent) })
    return { ...s, rules, list }
  }

  test('saves without a card and says so', async () => {
    const { orch, presented, rules } = rulesSetup({ kind: 'remember', text: '블로그는 bookdam이야' })
    await orch.handleTranscript('기억해: 블로그는 bookdam이야')
    expect(rules.add).toHaveBeenCalledWith('블로그는 bookdam이야')
    expect(presented[0]).toEqual(bubble('기억할게요: 블로그는 bookdam이야'))
  })

  test('refused rules are said to be refused', async () => {
    const { orch, presented } = rulesSetup({ kind: 'remember', text: '짧아' })
    await orch.handleTranscript('기억해 짧아')
    expect(presented[0]).toEqual(bubble('이건 기억하지 않았어요'))
  })

  test('"잘못 알아들었어" right after forgets the rule just saved', async () => {
    const { orch, presented, deps, rules, list } = rulesSetup({ kind: 'remember', text: '블로그는 bookdam이야' })
    await orch.handleTranscript('기억해: 블로그는 bookdam이야')
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'misheard' })
    await orch.handleTranscript('잘못 알아들었어')
    expect(rules.removeText).toHaveBeenCalledWith('블로그는 bookdam이야')
    expect(list).toEqual([])
    expect(presented[1]).toEqual(bubble('그 말은 잊을게요'))
  })

  test('shows the rules newest first, and forgets by number or words', async () => {
    const { orch, presented, deps, list } = rulesSetup({ kind: 'showRules' })
    await orch.handleTranscript('기억한 거 보여줘')
    expect(presented[0]).toEqual(bubble('기억한 게 없어요'))
    list.push('노트 앱은 옵시디언이야', '블로그는 bookdam이야')
    await orch.handleTranscript('기억한 거 보여줘')
    expect(presented[1]).toMatchObject({
      kind: 'card',
      title: '기억한 것 2개',
      rows: [
        { label: '1번', value: '노트 앱은 옵시디언이야' },
        { label: '2번', value: '블로그는 bookdam이야' }
      ]
    })
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'forgetRule', index: 1 })
    await orch.handleTranscript('2번 잊어줘')
    expect(presented[2]).toEqual(bubble("'블로그는 bookdam이야' 잊었어요"))
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'forgetRule', index: 4 })
    await orch.handleTranscript('5번 잊어줘')
    expect(presented[3]).toEqual(bubble('5번 기억은 없어요'))
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'forgetRule', text: '노트' })
    await orch.handleTranscript('노트 잊어줘')
    expect(presented[4]).toEqual(bubble("'노트 앱은 옵시디언이야' 잊었어요"))
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'forgetRule', text: '없는' })
    await orch.handleTranscript('없는 거 잊어줘')
    expect(presented[5]).toEqual(bubble("'없는'에 대한 기억은 없어요"))
  })
})

describe('macros (Task F)', () => {
  type MacroT = import('../src/main/learn/macros').Macro
  function macroSetup(results: AiResult[] = [], over: Partial<Deps> = {}) {
    const saved: Record<string, MacroT> = {}
    const macros = {
      find: vi.fn((t: string): MacroT | null => saved[t.replace(/ 켜줘$/, '')] ?? null),
      list: vi.fn(() => Object.values(saved)),
      save: vi.fn((name: string, steps: import('../src/main/ai/types').ExecIntent[]) => {
        saved[name] = { name, steps, at: 0 }
      }),
      remove: vi.fn((name: string) => {
        const m = saved[name]
        delete saved[name]
        return m ? m.name : null
      })
    }
    const s = learnSetup(results, { macros, launchApp: launcher(), ...over })
    // the real rules read each step
    vi.mocked(s.deps.match).mockImplementation((t: string) => realMatch(t))
    return { ...s, macros, saved }
  }
  const realMatch = (t: string) => matchIntentReal(t)

  test('define: steps read by the rules, a card to confirm, saved on yes', async () => {
    const { orch, presented, macros } = macroSetup()
    await orch.handleTranscript("'집중 모드'라고 하면 크롬 켜고 blog 서버 켜줘")
    expect(presented[0]).toMatchObject({
      kind: 'card',
      title: "'집중 모드'로 이렇게 할까요?",
      rows: [
        { label: '1', value: '크롬 켜기' },
        { label: '2', value: 'blog 서버 켜기' }
      ]
    })
    expect(macros.save).not.toHaveBeenCalled()
    await orch.handleAction('yes')
    expect(macros.save).toHaveBeenCalledWith('집중 모드', [
      { kind: 'launchApp', app: '크롬' },
      { kind: 'startServer', project: 'blog' }
    ])
    expect(presented[1]).toEqual(bubble("'집중 모드' 묶음을 만들었어요. '집중 모드'라고 하면 돼요"))
  })

  test('a macro named like a command word does not take over that command', async () => {
    const { orch, presented, saved } = macroSetup()
    saved['서버'] = { name: '서버', steps: [{ kind: 'showMail' }, { kind: 'showClaude' }], at: 0 }
    await orch.handleTranscript('서버 켜줘')
    expect(presented.some((p) => p.kind === 'card' && p.title === "'서버' 실행했어요")).toBe(false)
    // said alone, the name still runs it
    await orch.handleTranscript('서버')
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: "'서버' 실행했어요" })
  })

  test('AI calls while defining are kept in the history', async () => {
    const usage = { model: 'claude-haiku-5-5', ms: 900, usd: 0.0002, inputTokens: 1, outputTokens: 1, cacheWrite: 0, cacheRead: 0, searches: 0 }
    const { orch, learning } = macroSetup([{ ...aiLaunch('Discord', '디코'), usage }])
    await orch.handleTranscript("'출근'이라고 하면 디코 좀 띄우고 메일 보여줘")
    expect(learning.record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'defineMacro', ai: [{ model: 'claude-haiku-5-5', ms: 900, usd: 0.0002 }] })
    )
  })

  test('a step the rules cannot read goes to the AI alone', async () => {
    const { orch, presented, interpret } = macroSetup([aiLaunch('Discord', '디코')])
    await orch.handleTranscript("'출근'이라고 하면 디코 좀 띄우고 메일 보여줘")
    expect(interpret).toHaveBeenCalledTimes(1)
    expect(interpret.mock.calls[0][0]).toBe('디코 좀 띄워')
    expect(presented[0]).toMatchObject({
      rows: [
        { label: '1', value: 'Discord 켜기' },
        { label: '2', value: '메일 보기' }
      ]
    })
  })

  test('a step nobody understands: nothing is made', async () => {
    const { orch, presented, macros } = macroSetup([{ kind: 'unknown' }, { kind: 'unknown' }])
    await orch.handleTranscript("'출근'이라고 하면 이상한 거 하고 메일 보여줘")
    expect(presented[0]).toEqual(bubble("'이상한 거 해'를 알아듣지 못해서 묶음을 만들지 않았어요"))
    expect(macros.save).not.toHaveBeenCalled()
  })

  test('commands that ask first cannot be in a macro; a name that is a command is refused', async () => {
    const { orch, presented } = macroSetup()
    await orch.handleTranscript("'정리'라고 하면 3000번 포트 꺼주고 크롬 켜줘")
    expect(presented[0]).toEqual(bubble('확인이 필요한 명령(포트 끄기)은 묶을 수 없어요'))
    await orch.handleTranscript("'크롬 켜'라고 하면 메일 보여주고 크롬 켜줘")
    expect(presented[1]).toEqual(bubble("'크롬 켜'는 다른 명령과 겹쳐서 이름으로 쓸 수 없어요"))
  })

  test('run: every step in order, one card with each result; a miss does not stop the rest', async () => {
    const { orch, presented, saved, deps } = macroSetup()
    saved['집중 모드'] = {
      name: '집중 모드',
      steps: [
        { kind: 'launchApp', app: '없는앱' },
        { kind: 'launchApp', app: '크롬' },
        { kind: 'startServer', project: 'blog' }
      ],
      at: 0
    }
    await orch.handleTranscript('집중 모드 켜줘')
    expect(deps.launchApp).toHaveBeenCalledTimes(2)
    expect(deps.servers.start).toHaveBeenCalled()
    expect(presented[0]).toEqual({
      kind: 'card',
      title: "'집중 모드' 실행했어요",
      rows: [
        { label: '1', value: "없는앱 켜기 — '없는앱' 바로가기를 못 찾았어요" },
        { label: '2', value: '크롬 켜기 — 크롬 켰어요' },
        { label: '3', value: 'blog 서버 켜기 — started' }
      ]
    })
  })

  test('show and forget', async () => {
    const { orch, presented, saved } = macroSetup()
    await orch.handleTranscript('묶음 보여줘')
    expect(presented[0]).toEqual(bubble('만든 묶음이 없어요'))
    saved['집중 모드'] = { name: '집중 모드', steps: [{ kind: 'showMail' }, { kind: 'showClaude' }], at: 0 }
    await orch.handleTranscript('묶음 보여줘')
    expect(presented[1]).toMatchObject({
      kind: 'card',
      title: '묶음 1개',
      rows: [{ label: '집중 모드', value: '메일 보기, Claude 창 보기' }]
    })
    await orch.handleTranscript('집중 모드 묶음 지워줘')
    expect(presented[2]).toEqual(bubble("'집중 모드' 묶음을 지웠어요"))
    await orch.handleTranscript('집중 모드 묶음 지워줘')
    expect(presented[3]).toEqual(bubble("'집중 모드' 묶음은 없어요"))
  })
})

describe('windows (stage 3.5-2)', () => {
  const desktop = () => ({
    arrange: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('arranged'), ok: true })),
    closeApp: vi.fn(async (app: string): Promise<ToolOutcome> =>
      app === '슬랙' ? { present: bubble('closed'), ok: true } : { present: bubble('no window'), miss: true }
    ),
    volume: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('vol') })),
    media: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('media') }))
  })

  test('arrangeWindows and closeApp go to the desktop tools, recorded by rule', async () => {
    const d = desktop()
    const record = vi.fn()
    const placements = [{ app: '크롬', place: 'left', screen: 'current' }] as const
    const { presented, orch } = setup(
      {
        desktop: d,
        match: matchIntentReal,
        learning: {
          match: () => [],
          learn: () => null,
          used: vi.fn(),
          forget: vi.fn(),
          candidates: async () => [],
          record,
          stats: () => ({ phrases: 0, noAiRate: null })
        }
      }
    )
    await orch.handleTranscript('크롬 왼쪽으로')
    expect(d.arrange).toHaveBeenCalledWith([...placements])
    await orch.handleTranscript('슬랙 꺼줘')
    expect(d.closeApp).toHaveBeenCalledWith('슬랙')
    expect(presented).toEqual([bubble('arranged'), bubble('closed')])
    expect(record.mock.calls.map((c) => [c[0].by, c[0].kind, c[0].result, c[0].value])).toEqual([
      ['rule', 'arrangeWindows', 'ok', undefined],
      ['rule', 'closeApp', 'ok', '슬랙']
    ])
  })

  test('closeApp with a misheard name tries the one close name', async () => {
    const d = desktop()
    const { presented, orch } = setup({ desktop: d, match: matchIntentReal, guessName: async () => '슬랙' })
    await orch.handleTranscript('슬렉 꺼줘')
    expect(d.closeApp.mock.calls).toEqual([['슬렉'], ['슬랙']])
    expect(presented).toEqual([bubble("closed · '슬랙'으로 알아들었어요")])
  })

  // Review: the no-wake-word gate let a learned "{} 나가줘" = closeApp through ("회의 나가줘" on a video)
  test('a learned closeApp phrase does not run from speech without the wake word', async () => {
    const d = desktop()
    const learning = {
      match: () => [{ key: 'app|{} 나가줘', intent: { kind: 'closeApp' as const, app: '슬랙' }, spoken: '슬랙' }],
      learn: () => null,
      used: vi.fn(),
      forget: vi.fn(),
      candidates: async () => [],
      record: vi.fn(),
      stats: () => ({ phrases: 0, noAiRate: null })
    }
    const { orch } = setup({ desktop: d, match: () => null, learning })
    await orch.handleTranscript('슬랙 나가줘', { ai: false })
    expect(d.closeApp).not.toHaveBeenCalled()
    await orch.handleTranscript('슬랙 나가줘') // hotkey, or the wake word heard
    expect(d.closeApp).toHaveBeenCalledWith('슬랙')
  })

  test('without the desktop tools: says so', async () => {
    const { presented, orch } = setup({}, { kind: 'closeApp', app: '슬랙' })
    await orch.handleTranscript('슬랙 꺼줘')
    expect(presented).toEqual([bubble('창을 다룰 수 없어요')])
  })
})

describe('sites (stage 3.5-2)', () => {
  const miss = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('no shortcut'), miss: true }))

  test('no app called 유튜브: the site opens, by rule, without the sentence in the history', async () => {
    const record = vi.fn()
    const openUrl = vi.fn()
    const { presented, orch } = setup({
      match: matchIntentReal,
      launchApp: miss,
      openUrl,
      learning: {
        match: () => [],
        learn: () => null,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    })
    await orch.handleTranscript('유튜브 열어줘')
    expect(openUrl).toHaveBeenCalledWith('https://www.youtube.com')
    expect(presented).toEqual([bubble('유튜브 열었어요')])
    expect(record.mock.calls[0][0]).toMatchObject({ text: null, by: 'rule', kind: 'openSite', result: 'ok' })
  })

  test('the app wins when it is installed', async () => {
    const openUrl = vi.fn()
    const { presented, orch } = setup({ match: matchIntentReal, openUrl })
    await orch.handleTranscript('유튜브 열어줘')
    expect(openUrl).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('launched')])
  })

  test('a search page from the rules', async () => {
    const openUrl = vi.fn()
    const { presented, orch } = setup({ match: matchIntentReal, openUrl })
    await orch.handleTranscript('유튜브에서 로파이 음악 검색해줘')
    expect(openUrl).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/www\.youtube\.com\/results\?search_query=/))
    expect(presented).toEqual([bubble('유튜브 검색: 로파이 음악 열었어요')])
  })

  test('not in the table and no project: on to the AI as before', async () => {
    const interpret = vi.fn(async () => ({ kind: 'unknown' as const }))
    const { orch } = setup({
      match: matchIntentReal,
      launchApp: miss,
      resolveProject: vi.fn(async () => ({ error: 'no project', miss: true as const })),
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) }
    })
    await orch.handleTranscript('애플 열어줘')
    expect(interpret).toHaveBeenCalled()
  })
})

describe('calc (stage 3.5-2)', () => {
  test('a card with the result and a copy button; no AI; recorded without the sum', async () => {
    const interpret = vi.fn()
    const record = vi.fn()
    const copy = vi.fn()
    const { presented, orch } = setup({
      match: matchIntentReal,
      copy,
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      learning: {
        match: () => [],
        learn: () => null,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    })
    await orch.handleTranscript('16 곱하기 5는?')
    expect(presented[0]).toMatchObject({
      kind: 'card',
      title: '16 × 5 = 80',
      actions: [{ id: 'copy', label: '복사' }]
    })
    await orch.handleAction('copy')
    expect(copy).toHaveBeenCalledWith('80')
    expect(interpret).not.toHaveBeenCalled()
    expect(record).toHaveBeenCalledWith({ text: null, source: 'hotkey', by: 'rule', kind: 'calc', result: 'ok' })
  })

  test('division by zero', async () => {
    const { presented, orch } = setup({ match: matchIntentReal })
    await orch.handleTranscript('7 나누기 0')
    expect(presented).toEqual([bubble('0으로 나눌 수 없어요')])
  })
})

describe('clipboard (stage 3.5-2)', () => {
  const learning = (record = vi.fn()) => ({
    match: () => [],
    learn: () => null,
    used: vi.fn(),
    forget: vi.fn(),
    candidates: async () => [],
    record,
    stats: () => ({ phrases: 0, noAiRate: null })
  })

  test('transform: one call with the instruction and the text, a card to copy from, no text in the history', async () => {
    const askText = vi.fn(async () => 'Hello')
    const copy = vi.fn()
    const record = vi.fn()
    const { presented, orch } = setup({
      match: matchIntentReal,
      clipboard: { read: () => '안녕하세요' },
      askText,
      copy,
      learning: learning(record)
    })
    await orch.handleTranscript('복사한 거 영어로')
    expect(askText).toHaveBeenCalledTimes(1)
    const [system, user] = askText.mock.calls[0] as unknown as [string, string]
    expect(system).toContain('복사한 글')
    expect(user).toBe('지시: 복사한 거 영어로\n\n글:\n안녕하세요')
    expect(presented).toEqual([
      {
        kind: 'card',
        title: '복사한 글',
        rows: [{ label: '', value: 'Hello' }],
        actions: [{ id: 'copy', label: '복사' }],
        holdMs: 30_000,
        dismiss: true
      }
    ])
    await orch.handleAction('copy')
    expect(copy).toHaveBeenCalledWith('Hello')
    expect(record).toHaveBeenCalledWith({ text: null, source: 'hotkey', by: 'ai', kind: 'clipboard', result: 'ok' })
  })

  test('empty clipboard: no AI call', async () => {
    const askText = vi.fn(async () => 'x')
    const { presented, orch } = setup({ match: matchIntentReal, clipboard: { read: () => '  ' }, askText })
    await orch.handleTranscript('복사한 거 요약해줘')
    expect(askText).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('복사한 글이 없어요')])
  })

  test('only the first 4,000 characters are sent, and the card says so', async () => {
    const askText = vi.fn(async () => '요약')
    const { presented, orch } = setup({ match: matchIntentReal, clipboard: { read: () => 'a'.repeat(5000) }, askText })
    await orch.handleTranscript('복사한 거 요약해줘')
    const user = (askText.mock.calls[0] as unknown as [string, string])[1]
    expect(user.endsWith('a'.repeat(4000))).toBe(true)
    expect(user).not.toContain('a'.repeat(4001))
    expect(presented[0]).toMatchObject({ rows: [{ value: '요약' }, { value: '앞부분만 봤어요' }] })
  })

  test('the AI gives nothing back; or there is no key', async () => {
    const a = setup({ match: matchIntentReal, clipboard: { read: () => 'x' }, askText: async () => null })
    await a.orch.handleTranscript('복사한 거 영어로')
    expect(a.presented).toEqual([bubble('AI가 답하지 못했어요')])
    const b = setup({ match: matchIntentReal, clipboard: { read: () => 'x' }, askText: async () => null, noAiKey: () => true })
    await b.orch.handleTranscript('복사한 거 영어로')
    expect(b.presented).toEqual([bubble('AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)')])
  })

  test('show: the first 500 characters, no AI', async () => {
    const askText = vi.fn()
    const { presented, orch } = setup({ match: matchIntentReal, clipboard: { read: () => 'b'.repeat(600) }, askText })
    await orch.handleTranscript('복사한 거 보여줘')
    expect(askText).not.toHaveBeenCalled()
    expect(presented[0]).toMatchObject({ kind: 'card', title: '복사한 글', rows: [{ label: '', value: 'b'.repeat(500) + '…' }] })
  })

  test('speech without the wake word never sends the clipboard', async () => {
    const askText = vi.fn(async () => 'x')
    const { orch } = setup({ match: matchIntentReal, clipboard: { read: () => '비밀' }, askText })
    await orch.handleTranscript('복사한 거 영어로', { ai: false, source: 'wake' })
    expect(askText).not.toHaveBeenCalled()
  })
})

describe('files (stage 3.5-3)', () => {
  const learningWith = (record = vi.fn()) => ({
    match: () => [],
    learn: vi.fn(() => null),
    used: vi.fn(),
    forget: vi.fn(),
    candidates: async () => [],
    record,
    stats: () => ({ phrases: 0, noAiRate: null })
  })
  const fileTools = () => {
    const reveal = vi.fn()
    const open = vi.fn(async () => bubble('opened'))
    const card: Presentation = { kind: 'card', title: "'도쿄' 파일 2개", rows: [] }
    return {
      reveal,
      open,
      tools: {
        find: vi.fn(async (): Promise<ToolOutcome> => ({
          confirm: { prompt: card, run: open, choices: [open, open], reveal: [vi.fn(), reveal] }
        })),
        openFolder: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('folder'), ok: true })),
        recent: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('recent') }))
      }
    }
  }

  test('find, open-folder and recent go to the file tools by rule; the search words stay out of the history', async () => {
    const f = fileTools()
    const record = vi.fn()
    const interpret = vi.fn()
    const { presented, orch } = setup({
      files: f.tools,
      match: matchIntentReal,
      learning: learningWith(record),
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) }
    })
    await orch.handleTranscript('도쿄 여행 메모 찾아줘')
    expect(f.tools.find).toHaveBeenCalledWith({ words: ['도쿄', '여행', '메모'], kind: 'any' })
    await orch.handleAction('reveal:1')
    expect(f.reveal).toHaveBeenCalled()
    await orch.handleTranscript('다운로드 폴더 열어줘')
    expect(f.tools.openFolder).toHaveBeenCalledWith('downloads', '다운로드')
    await orch.handleTranscript('최근 파일 보여줘')
    expect(f.tools.recent).toHaveBeenCalled()
    expect(interpret).not.toHaveBeenCalled()
    expect(presented.at(-1)).toEqual(bubble('recent'))
    expect(record.mock.calls.map((c) => [c[0].text, c[0].by, c[0].kind])).toEqual([
      [null, 'rule', 'findFiles'],
      ['다운로드 폴더 열어줘', 'rule', 'openFolder'],
      [null, 'rule', 'recentFiles']
    ])
  })

  test('a card choice opens; reveal after another card is gone does nothing', async () => {
    const f = fileTools()
    const { orch } = setup({ files: f.tools, match: matchIntentReal })
    await orch.handleTranscript('도쿄 찾아줘')
    await orch.handleAction('pick:0')
    expect(f.open).toHaveBeenCalledTimes(1)
    await orch.handleAction('reveal:1')
    expect(f.reveal).not.toHaveBeenCalled()
  })

  test('without the file tools: says so', async () => {
    const { presented, orch } = setup({}, { kind: 'recentFiles' })
    await orch.handleTranscript('최근 파일 보여줘')
    expect(presented).toEqual([bubble('파일을 다룰 수 없어요')])
  })
})

// PC check 2026-12-07: a file search that found nothing showed "서버 켜기 / 테스트 돌리기" candidates
test('a file search that finds nothing says so, with no candidate card (AI or not)', async () => {
  const miss = { present: bubble("'도쿄' 파일을 못 찾았어요"), miss: true as const }
  const files = {
    find: vi.fn(async (): Promise<ToolOutcome> => miss),
    openFolder: vi.fn(async (): Promise<ToolOutcome> => miss),
    recent: vi.fn(async (): Promise<ToolOutcome> => miss)
  }
  const cands = [{ label: '서버 켜기', intent: { kind: 'startServer' as const } }]
  const a = learnSetup([{ kind: 'unknown' }, { kind: 'unknown' }], { files, match: matchIntentReal }, { candidates: cands })
  await a.orch.handleTranscript('도쿄 찾아줘')
  expect(a.presented.at(-1)).toEqual(miss.present)
  const b = learnSetup([], { files, match: matchIntentReal, ai: undefined }, { candidates: cands })
  await b.orch.handleTranscript('도쿄 찾아줘')
  expect(b.presented.at(-1)).toEqual(miss.present)
})

// Review: a file search that missed kept its sentence in history.jsonl
test('a missed file search keeps no sentence in the history', async () => {
  const miss = { present: bubble("'세금' 파일을 못 찾았어요"), miss: true as const }
  const files = {
    find: vi.fn(async (): Promise<ToolOutcome> => miss),
    openFolder: vi.fn(async (): Promise<ToolOutcome> => miss),
    recent: vi.fn(async (): Promise<ToolOutcome> => miss)
  }
  const a = learnSetup([{ kind: 'unknown' }, { kind: 'unknown' }], { files, match: matchIntentReal })
  await a.orch.handleTranscript('세금 신고서 찾아줘')
  const b = learnSetup([], { files, match: matchIntentReal, ai: undefined })
  await b.orch.handleTranscript('세금 신고서 찾아줘')
  for (const l of [a.learning, b.learning]) {
    expect(l.record).toHaveBeenCalled()
    for (const c of l.record.mock.calls) expect((c[0] as { text: unknown }).text).toBeNull()
  }
})

describe('timers (stage 3.5-4)', () => {
  function timerSetup(start = new Date(2026, 11, 7, 10, 0).getTime()) {
    const clock = { t: start }
    let saved: TimerEntry[] = []
    const timers = new TimerBook({ get: () => saved, set: (t) => (saved = t) }, () => clock.t)
    const interpret = vi.fn()
    const record = vi.fn()
    const s = setup({
      match: (t) => matchIntentReal(t, new Date(clock.t)),
      now: () => clock.t,
      timers,
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      learning: {
        match: () => [],
        learn: () => null,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    })
    return { ...s, clock, timers, interpret, record }
  }

  test('setting one: a bubble, no AI, the history keeps only the kind', async () => {
    const { orch, presented, interpret, record } = timerSetup()
    await orch.handleTranscript('10분 뒤에 라면 알려줘')
    expect(presented).toEqual([bubble('10:10에 알려 드릴게요: 라면')])
    expect(interpret).not.toHaveBeenCalled()
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'setReminder', by: 'rule' }))
  })

  test('when the time comes: a held priority notice; a label-less timer says how long', async () => {
    const { orch, presented, clock } = timerSetup()
    await orch.handleTranscript('10분 뒤에 라면 알려줘')
    await orch.handleTranscript('30초 타이머')
    const spy = vi.spyOn(orch, 'notifyWhenFree')
    clock.t += 30_000
    orch.checkTimers()
    expect(spy).toHaveBeenLastCalledWith({ kind: 'bubble', text: '30초 됐어요', holdMs: HOLD_MS }, { priority: true })
    clock.t += 10 * 60_000
    orch.checkTimers()
    expect(presented.at(-1)).toEqual({ kind: 'bubble', text: '알림: 라면 (10:00에 맞춤)', holdMs: HOLD_MS })
    orch.checkTimers()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  test('missed while Haru was off: one bubble for all of them, a day-old one dropped', async () => {
    const { orch, presented, clock, timers } = timerSetup()
    timers.add(new Date(2026, 11, 7, 10, 10).getTime(), '라면')
    timers.add(new Date(2026, 11, 7, 15, 0).getTime(), '회의')
    timers.add(new Date(2026, 11, 6, 9, 0).getTime(), '어제 것')
    clock.t = new Date(2026, 11, 7, 16, 0).getTime()
    orch.checkTimers()
    expect(presented).toEqual([{ kind: 'bubble', text: '놓친 알림: 라면(10:10), 회의(15:00)', holdMs: HOLD_MS }])
    expect(timers.list()).toEqual([])
  })

  test('show, cancel, too far, and a command for later', async () => {
    const { orch, presented, deps } = timerSetup()
    await orch.handleTranscript('타이머 보여줘')
    expect(presented.at(-1)).toEqual(bubble('맞춰 둔 알림이 없어요'))
    await orch.handleTranscript('10분 뒤에 라면 알려줘')
    await orch.handleTranscript('3시에 회의 알려줘')
    await orch.handleTranscript('타이머 보여줘')
    expect(presented.at(-1)).toMatchObject({
      kind: 'card',
      title: '알림 2개',
      rows: [
        { label: '1번', value: '10:10 라면 · 10분 남음' },
        { label: '2번', value: '15:00 회의 · 5시간 남음' }
      ]
    })
    await orch.handleTranscript('타이머 취소해줘')
    expect(presented.at(-1)).toEqual(bubble('15:00 회의 알림을 취소했어요'))
    await orch.handleTranscript('1번 타이머 취소해줘')
    expect(presented.at(-1)).toEqual(bubble('10:10 라면 알림을 취소했어요'))
    await orch.handleTranscript('타이머 취소해줘')
    expect(presented.at(-1)).toEqual(bubble('취소할 알림이 없어요'))
    await orch.handleTranscript('다음 달 1일 9시에 알려줘')
    expect(presented.at(-1)).toEqual(bubble('일주일 안의 알림만 맞출 수 있어요. 더 먼 것은 일정으로 넣어 주세요'))
    await orch.handleTranscript('10분 뒤에 서버 켜줘')
    expect(presented.at(-1)).toEqual(bubble("나중에 하는 명령은 아직 못 해요. '10분 뒤에 알려줘'는 돼요"))
    expect(deps.servers.start).not.toHaveBeenCalled()
  })

  test('a reminder for tomorrow says the date', async () => {
    const { orch, presented } = timerSetup()
    await orch.handleTranscript('오전 9시에 깨워줘')
    expect(presented).toEqual([bubble('12/8 09:00에 알려 드릴게요')])
  })
})

describe('routines (stage 3.5-4)', () => {
  function routineSetup(start = new Date(2026, 11, 6, 12, 0).getTime()) {
    const clock = { t: start }
    let saved: import('../src/main/routine/routines').Routine[] = []
    const routines = new RoutineBook({ get: () => saved, set: (r) => (saved = r) }, () => clock.t)
    let savedTimers: TimerEntry[] = []
    const timers = new TimerBook({ get: () => savedTimers, set: (t) => (savedTimers = t) }, () => clock.t)
    const interpret = vi.fn()
    const record = vi.fn()
    const showSchedule = vi.fn(async (): Promise<ToolOutcome> => ({ present: { kind: 'card', title: '오늘 일정 2개', rows: [] } }))
    const s = setup({
      match: (t) => matchIntentReal(t, new Date(clock.t)),
      now: () => clock.t,
      routines,
      timers,
      google: { showSchedule } as unknown as Deps['google'],
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      learning: {
        match: () => [],
        learn: () => null,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    })
    return { ...s, clock, routines, timers, interpret, showSchedule, record }
  }

  // final review: a step's reminder kept the time it was said, not the time the routine runs
  test('a reminder step counts from when the routine runs', async () => {
    const { orch, routines, timers, clock } = routineSetup()
    await orch.handleTranscript('평일 8시마다 10분 뒤에 알려줘')
    await orch.handleAction('yes')
    expect(routines.list().length).toBe(1)
    clock.t = new Date(2026, 11, 7, 8, 0).getTime()
    await orch.checkRoutines()
    expect(timers.list().map((t) => t.at)).toEqual([new Date(2026, 11, 7, 8, 10).getTime()])
  })

  test('"○○라고 알려줘" in a routine reminds when it runs', async () => {
    const { orch, presented, routines, timers, clock, interpret } = routineSetup()
    await orch.handleTranscript('매일 9시마다 물 마시라고 알려줘')
    expect(presented.at(-1)).toMatchObject({ kind: 'card', rows: [{ label: '1', value: "'물 마시기' 알림 맞추기" }] })
    await orch.handleAction('yes')
    clock.t = new Date(2026, 11, 7, 9, 0).getTime()
    await orch.checkRoutines()
    expect(timers.list()).toMatchObject([{ at: clock.t, label: '물 마시기' }])
    expect(interpret).not.toHaveBeenCalled()
    expect(routines.list().length).toBe(1)
  })

  test('a reminder at a clock time is not a routine step', async () => {
    const { orch, presented, routines } = routineSetup()
    await orch.handleTranscript('매일 9시마다 3시에 회의 알려줘')
    expect(presented).toEqual([bubble('시각을 정한 알림은 루틴에 넣을 수 없어요')])
    expect(routines.list()).toEqual([])
  })

  test('make one: a card of its steps, saved on yes', async () => {
    const { orch, presented, routines } = routineSetup()
    await orch.handleTranscript('평일 8시마다 일정 요약해줘')
    expect(presented[0]).toMatchObject({
      kind: 'card',
      title: '평일 08:00마다 이렇게 할까요?',
      rows: [{ label: '1', value: '오늘 일정 보기' }]
    })
    expect(routines.list()).toEqual([])
    await orch.handleAction('yes')
    expect(presented.at(-1)).toEqual(bubble('평일 08:00 루틴을 만들었어요'))
    expect(routines.list()).toMatchObject([{ days: [1, 2, 3, 4, 5], time: '08:00', steps: [{ kind: 'showSchedule', day: 'today' }] }])
  })

  test('a step that asks first is refused', async () => {
    const { orch, presented, routines } = routineSetup()
    await orch.handleTranscript('매일 9시마다 3000번 포트 꺼줘')
    expect(presented).toEqual([bubble('확인이 필요한 명령(포트 끄기)은 루틴에 넣을 수 없어요')])
    expect(routines.list()).toEqual([])
  })

  test('at its time it runs, shows one card when free, calls no AI', async () => {
    const { orch, routines, showSchedule, interpret, clock } = routineSetup()
    routines.add({ days: [1, 2, 3, 4, 5], time: '08:00', steps: [{ kind: 'showSchedule', day: 'today' }], label: '평일 08:00' })
    const spy = vi.spyOn(orch, 'notifyWhenFree')
    clock.t = new Date(2026, 11, 7, 8, 0).getTime()
    await orch.checkRoutines()
    expect(showSchedule).toHaveBeenCalledWith('today')
    expect(spy).toHaveBeenCalledWith({
      kind: 'card',
      title: "'평일 08:00' 루틴 실행했어요",
      rows: [{ label: '1', value: '오늘 일정 보기 — 오늘 일정 2개' }],
      holdMs: HOLD_MS
    })
    await orch.checkRoutines()
    expect(showSchedule).toHaveBeenCalledTimes(1)
    expect(interpret).not.toHaveBeenCalled()
  })

  test('show and forget', async () => {
    const { orch, presented, routines } = routineSetup()
    await orch.handleTranscript('루틴 보여줘')
    expect(presented.at(-1)).toEqual(bubble('만든 루틴이 없어요'))
    routines.add({ days: [1, 2, 3, 4, 5], time: '08:00', steps: [{ kind: 'showSchedule', day: 'today' }], label: '평일 08:00' })
    await orch.handleTranscript('루틴 보여줘')
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '루틴 1개', rows: [{ label: '1번', value: '평일 08:00 · 오늘 일정 보기' }] })
    await orch.handleTranscript('1번 루틴 지워줘')
    expect(presented.at(-1)).toEqual(bubble('평일 08:00 루틴을 지웠어요'))
    await orch.handleTranscript('3번 루틴 지워줘')
    expect(presented.at(-1)).toEqual(bubble('3번 루틴은 없어요'))
  })
})

describe('watching (stage 3.5-4)', () => {
  function watchSetup(over: Partial<Deps> = {}) {
    const add = vi.fn(async () => '다운로드가 끝나면 알려 드릴게요')
    const watchers = { add, list: vi.fn(() => [] as { label: string; since: number }[]), stop: vi.fn(() => 0), act: vi.fn() }
    const interpret = vi.fn()
    const s = setup({
      match: (t) => matchIntentReal(t),
      watchers,
      watchTarget: () => ({ hwnd: 5, title: '쿠팡 - Chrome', pid: 9 }),
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      ...over
    })
    return { ...s, watchers, add, interpret }
  }

  test('a download: the watcher says what it will do; no AI', async () => {
    const { orch, presented, add, interpret } = watchSetup()
    await orch.handleTranscript('다운로드 끝나면 알려줘')
    expect(add).toHaveBeenCalledWith({ kind: 'download' }, null)
    expect(presented).toEqual([bubble('다운로드가 끝나면 알려 드릴게요')])
    expect(interpret).not.toHaveBeenCalled()
  })

  test('a window watch gets the window in front; none known says so', async () => {
    const { orch, add } = watchSetup()
    await orch.handleTranscript('이 창 닫히면 알려줘')
    expect(add).toHaveBeenCalledWith({ kind: 'windowClosed', reason: 'window' }, { hwnd: 5, title: '쿠팡 - Chrome', pid: 9 })
    const none = watchSetup({ watchTarget: () => null })
    await none.orch.handleTranscript('이 창 닫히면 알려줘')
    expect(none.add).not.toHaveBeenCalled()
    expect(none.presented).toEqual([bubble('어느 창인지 모르겠어요. 그 창을 앞에 두고 다시 말해 주세요')])
  })

  test('build, Claude Code and Codex', async () => {
    const running = watchSetup({ tasksRunning: () => true })
    await running.orch.handleTranscript('빌드 끝나면 알려줘')
    expect(running.presented).toEqual([bubble('끝나면 알려 드릴게요')])
    const idle = watchSetup({ tasksRunning: () => false })
    await idle.orch.handleTranscript('빌드 끝나면 알려줘')
    expect(idle.presented).toEqual([
      bubble("하루가 돌린 빌드·테스트만 알 수 있어요. 터미널에 뜨는 글로 볼까요? 예: '완료 뜨면 알려줘'")
    ])
    const on = watchSetup({ claudeNotifyOn: () => true })
    await on.orch.handleTranscript('클로드 끝나면 알려줘')
    expect(on.presented).toEqual([bubble('끝나면 알려 드릴게요')])
    const off = watchSetup({ claudeNotifyOn: () => false })
    await off.orch.handleTranscript('클로드 끝나면 알려줘')
    expect(off.presented).toEqual([bubble("Claude Code 알림이 꺼져 있어요. 트레이에서 'Claude Code 알림'을 켜 주세요")])
    const codex = watchSetup()
    await codex.orch.handleTranscript('코덱스 끝나면 알려줘')
    expect(codex.presented).toEqual([bubble('Codex는 아직 못 봐요')])
  })

  test('list and stop; a watch notice click reveals', async () => {
    const { orch, presented, watchers } = watchSetup({ now: () => 600_000 })
    await orch.handleTranscript('지켜보는 거 보여줘')
    expect(presented.at(-1)).toEqual(bubble('지켜보는 게 없어요'))
    watchers.list.mockReturnValue([{ label: '다운로드', since: 0 }])
    await orch.handleTranscript('지켜보는 거 보여줘')
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '지켜보는 것 1개', rows: [{ label: '1번', value: '다운로드 · 10분째' }] })
    watchers.stop.mockReturnValue(1)
    await orch.handleTranscript('그만 지켜봐')
    expect(watchers.stop).toHaveBeenCalledWith(null)
    expect(presented.at(-1)).toEqual(bubble('1개 그만 볼게요'))
    await orch.handleAction('watch:3')
    expect(watchers.act).toHaveBeenCalledWith(3)
  })
})

test('an AI routine shows the routine card (stage 3.5-4)', async () => {
  const add = vi.fn(() => ({}) as never)
  const { orch, presented } = aiSetup([{ kind: 'routine', days: [1], time: '08:30', steps: ['메일 온 거 있어?'] }], {
    match: (t) => matchIntentReal(t),
    routines: { add, list: vi.fn(() => []), remove: vi.fn(), due: vi.fn(() => []) }
  })
  await orch.handleTranscript('매주 월요일 아침마다 메일 확인해줘')
  expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '월요일 08:30마다 이렇게 할까요?' })
  await orch.handleAction('yes')
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ days: [1], time: '08:30' }))
})

describe('delegating (stage 3.5-5)', () => {
  function agentSetup(over: Partial<Deps> = {}) {
    const agent = {
      delegate: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('맡았어요: 사진 묶기. 끝나면 알려 드릴게요') })),
      status: vi.fn((): ToolOutcome => ({ present: bubble('맡긴 일이 없어요') })),
      cancel: vi.fn((): ToolOutcome => ({ present: bubble('그만뒀어요') })),
      act: vi.fn(async (): Promise<ToolOutcome | null> => null)
    }
    const interpret = vi.fn(async () => ({
      kind: 'intent' as const,
      intent: { kind: 'delegate' as const, task: '이 사진들 PDF 하나로 묶어줘', folders: ['하루시험'] }
    }))
    const record = vi.fn()
    const learn = vi.fn(() => 'k')
    const s = setup({
      match: (t) => matchIntentReal(t),
      agent,
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      learning: {
        match: () => [],
        learn,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      },
      ...over
    })
    return { ...s, agent, interpret, record, learn }
  }

  test('the AI picks delegate: the agent starts it; the history keeps no sentence; nothing learned', async () => {
    const { orch, presented, agent, record, learn } = agentSetup()
    await orch.handleTranscript('하루시험 폴더 사진들 PDF 하나로 묶어줘')
    expect(agent.delegate).toHaveBeenCalledWith('이 사진들 PDF 하나로 묶어줘', ['하루시험'])
    expect(presented.at(-1)).toEqual(bubble('맡았어요: 사진 묶기. 끝나면 알려 드릴게요'))
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'delegate', by: 'ai' }))
    expect(learn).not.toHaveBeenCalled()
  })

  test('a long "맡아줘" sentence goes straight to a forced delegate (live check E)', async () => {
    const { orch, agent, interpret } = agentSetup()
    const said = '이거 맡아줘. 하루시험 폴더 안에서 PASSWORD가 들어간 줄도 검색해서 보고서로 만들어줘'
    await orch.handleTranscript(said)
    expect(interpret).toHaveBeenCalledTimes(1)
    expect(interpret).toHaveBeenCalledWith(said, expect.anything(), { force: 'delegate' })
    expect(agent.delegate).toHaveBeenCalled()
  })

  test('status and cancel by rule, no AI', async () => {
    const { orch, presented, agent, interpret } = agentSetup()
    await orch.handleTranscript('맡긴 일 어떻게 됐어')
    expect(agent.status).toHaveBeenCalled()
    await orch.handleTranscript('맡긴 일 그만해줘')
    expect(agent.cancel).toHaveBeenCalled()
    expect(presented.at(-1)).toEqual(bubble('그만뒀어요'))
    expect(interpret).not.toHaveBeenCalled()
  })

  test('without the agent those say so', async () => {
    const { orch, presented } = agentSetup({ agent: undefined })
    await orch.handleTranscript('맡긴 일 어떻게 됐어')
    expect(presented.at(-1)).toEqual(bubble('맡기는 일을 쓸 수 없어요'))
  })

  test('agent:<n> buttons: a confirm card waits for yes; no and timeout do nothing; safe mode does not matter', async () => {
    const resume = vi.fn(async () => bubble('허락한 일을 마저 하라고 했어요. 끝나면 알려 드릴게요'))
    const prompt: Presentation = { kind: 'card', title: '이 일을 하게 할까요?', rows: [], actions: [{ id: 'yes', label: '해줘' }, { id: 'no', label: '아니요' }] }
    let now = 0
    const { orch, presented, agent } = agentSetup({ now: () => now })
    agent.act.mockResolvedValue({ confirm: { prompt, run: resume } })
    await orch.handleAction('agent:3')
    expect(agent.act).toHaveBeenCalledWith(3)
    expect(presented.at(-1)).toEqual(prompt)
    await orch.handleTranscript('아니')
    expect(resume).not.toHaveBeenCalled()
    await orch.handleAction('agent:3')
    now = 31_000
    await orch.handleTranscript('응')
    expect(resume).not.toHaveBeenCalled()
    await orch.handleAction('agent:3')
    await orch.handleTranscript('응')
    expect(resume).toHaveBeenCalledTimes(1)
    expect(presented.at(-1)).toEqual(bubble('허락한 일을 마저 하라고 했어요. 끝나면 알려 드릴게요'))
    // a button that shows nothing (an opened file) leaves the screen alone
    agent.act.mockResolvedValue(null)
    const n = presented.length
    await orch.handleAction('agent:4')
    expect(presented.length).toBe(n)
  })
})

describe('screen questions (stage 3.5-6)', () => {
  const shot = {
    image: 'IMG',
    mediaType: 'image/jpeg' as const,
    width: 200,
    height: 100,
    mouse: { x: 10, y: 20 },
    display: { x: 0, y: 0, width: 1920, height: 1080 }
  }
  const usage = (model = 'claude-haiku-5-5', usd = 0.002) => ({
    model,
    ms: 900,
    usd,
    inputTokens: 1500,
    outputTokens: 40,
    cacheWrite: 0,
    cacheRead: 0,
    searches: 0
  })
  type Reply = Awaited<ReturnType<NonNullable<Deps['askScreen']>>>
  function screenSetup(replies: Reply[] = [], over: Partial<Deps> = {}, now = { t: 0 }) {
    const tools = {
      capture: vi.fn(async () => shot as typeof shot | null),
      point: vi.fn(),
      clearPoint: vi.fn()
    }
    const askScreen = vi.fn(
      async (): Promise<Reply> => replies.shift() ?? { kind: 'answer', text: '설정 앱이에요', usage: usage() }
    )
    const record = vi.fn()
    const learning = {
      match: () => [],
      learn: () => null,
      used: vi.fn(),
      forget: vi.fn(),
      candidates: async () => [],
      record,
      stats: () => ({ phrases: 0, noAiRate: null })
    }
    const s = setup({ match: matchIntentReal, screen: tools, askScreen, learning, now: () => now.t, ...over })
    return { ...s, tools, askScreen, record, now }
  }

  test('"이거 뭐야": one photo, one question, a card without markdown, nothing but the kind in the history', async () => {
    const { presented, orch, tools, askScreen, record } = screenSetup([
      { kind: 'answer', text: '**설정** 앱', usage: usage() }
    ])
    await orch.handleTranscript('이거 뭐야')
    expect(tools.capture).toHaveBeenCalledTimes(1)
    expect(askScreen).toHaveBeenCalledTimes(1)
    expect(askScreen.mock.calls[0][0]).toMatchObject({
      question: '이거 뭐야',
      where: false,
      mouse: shot.mouse,
      image: 'IMG',
      mediaType: 'image/jpeg',
      width: 200,
      height: 100
    })
    expect(presented).toEqual([
      {
        kind: 'card',
        title: '화면',
        rows: [{ label: '', value: '설정 앱' }],
        actions: [{ id: 'copy', label: '복사' }],
        holdMs: 30_000,
        dismiss: true
      }
    ])
    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith({
      text: null,
      source: 'hotkey',
      by: 'rule',
      kind: 'askScreen',
      result: 'ok',
      ai: [{ model: 'claude-haiku-5-5', ms: 900, usd: 0.002 }]
    })
  })

  test('a where question points after the card; the next thing shown clears the ring', async () => {
    const point = { x: 50, y: 40, label: '나이트 라이트' }
    const { orch, tools, askScreen } = screenSetup([
      { kind: 'answer', text: '여기예요', point, usage: usage('claude-sonnet-5-5', 0.008) }
    ])
    await orch.handleTranscript('나이트 라이트 어디서 켜')
    expect(askScreen.mock.calls[0][0]).toMatchObject({ where: true })
    expect(tools.point).toHaveBeenCalledTimes(1)
    expect(tools.point).toHaveBeenCalledWith(shot, point)
    expect(tools.clearPoint.mock.invocationCallOrder.every((n) => n < tools.point.mock.invocationCallOrder[0])).toBe(true)
    orch.notify(bubble('다른 것'))
    expect(tools.clearPoint.mock.invocationCallOrder.some((n) => n > tools.point.mock.invocationCallOrder[0])).toBe(true)
  })

  test('speech without the wake word: no photo', async () => {
    const { presented, orch, tools } = screenSetup()
    await orch.handleTranscript('이거 뭐야', { ai: false, source: 'wake' })
    expect(tools.capture).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('이 말은 "하루야"라고 부르고 말해 주세요')])
  })

  test('no photo → "화면을 못 찍었어요" and no AI call', async () => {
    const { presented, orch, tools, askScreen } = screenSetup()
    tools.capture.mockResolvedValueOnce(null)
    await orch.handleTranscript('이거 뭐야')
    expect(askScreen).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('화면을 못 찍었어요')])
  })

  test('a capture that throws → "화면을 못 찍었어요"', async () => {
    const { presented, orch, tools } = screenSetup()
    tools.capture.mockRejectedValueOnce(new Error('boom'))
    await orch.handleTranscript('이거 뭐야')
    expect(presented).toEqual([bubble('화면을 못 찍었어요')])
  })

  test('no screen tools → "화면을 못 찍었어요"', async () => {
    const { presented, orch, askScreen } = screenSetup([], { screen: undefined })
    await orch.handleTranscript('이거 뭐야')
    expect(askScreen).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('화면을 못 찍었어요')])
  })

  test.each([
    ['noKey', '화면을 보려면 AI 키가 있어야 해요'],
    ['failed', '화면을 못 읽었어요']
  ] as const)('AI error %s → %s', async (reason, said) => {
    const { presented, orch } = screenSetup([{ kind: 'error', reason }])
    await orch.handleTranscript('이거 뭐야')
    expect(presented).toEqual([bubble(said)])
  })

  test('a follow-up within 2 minutes carries the question and answer before, with a new photo', async () => {
    const { orch, tools, askScreen, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 60_000
    await orch.handleTranscript('그럼 이건?')
    expect(tools.capture).toHaveBeenCalledTimes(2)
    expect(askScreen.mock.calls[1][0]).toMatchObject({
      question: '그럼 이건?',
      where: false,
      previous: { question: '이거 뭐야', answer: '설정 앱이에요' }
    })
  })

  test('the follow-up asks for a place when it says 어디', async () => {
    const { orch, askScreen, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript('그건 어디서 꺼')
    expect(askScreen.mock.calls[1][0]).toMatchObject({ where: true })
  })

  test('after 2 minutes a short sentence is no screen question', async () => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 121_000
    await orch.handleTranscript('그럼 이건?')
    expect(tools.capture).toHaveBeenCalledTimes(1)
  })

  test('another command in between ends the follow-up', async () => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript('크롬 켜줘')
    now.t = 20_000
    await orch.handleTranscript('그럼 이건?')
    expect(tools.capture).toHaveBeenCalledTimes(1)
  })

  // final review: a short unrelated question within 2 minutes must not answer from a screenshot
  test.each(['오늘 날씨 어때', '지금 몇 시야', '유튜브 틀어줘'])('%s within 2 minutes is no follow-up', async (said) => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript(said)
    expect(tools.capture).toHaveBeenCalledTimes(1)
  })

  test.each(['그럼 이건?', '저건?', '더 자세히', '왜 그래?', '그거 끄려면?'])('%s within 2 minutes is a follow-up', async (said) => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript(said)
    expect(tools.capture).toHaveBeenCalledTimes(2)
  })

  test('a sentence over 20 characters is no follow-up', async () => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript('오늘 저녁 메뉴로 뭐가 좋을지 생각해 봐')
    expect(tools.capture).toHaveBeenCalledTimes(1)
  })

  test('without the wake word a short sentence is no follow-up', async () => {
    const { orch, tools, now } = screenSetup()
    await orch.handleTranscript('이거 뭐야')
    now.t = 10_000
    await orch.handleTranscript('그럼 이건?', { ai: false, source: 'wake' })
    expect(tools.capture).toHaveBeenCalledTimes(1)
  })

  test('the AI picks askScreen: one photo, the history has both AI calls by ai', async () => {
    const interpret = vi.fn(async (): Promise<AiResult> => ({
      kind: 'intent',
      intent: { kind: 'askScreen', question: '저 빨간 아이콘은 뭘 하는 거야', where: false },
      usage: usage('claude-haiku-5-5', 0.001)
    }))
    const { orch, tools, record } = screenSetup([], {
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) }
    })
    await orch.handleTranscript('저 빨간 아이콘은 뭘 하는 거야')
    expect(tools.capture).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).toMatchObject({ text: null, by: 'ai', kind: 'askScreen', result: 'ok' })
    expect(record.mock.calls[0][0].ai).toHaveLength(2)
  })

  test('a macro step that asks about the screen is turned down', async () => {
    const { presented, orch, tools } = screenSetup([], {
      macros: {
        find: () => null,
        save: vi.fn(),
        list: () => [],
        forget: vi.fn()
      } as unknown as Deps['macros']
    })
    await orch.handleTranscript("'집중 모드'라고 하면 크롬 켜고 이거 뭐야")
    expect(tools.capture).not.toHaveBeenCalled()
    expect(JSON.stringify(presented)).toContain('화면 보기')
  })
})

// stage 3.5-7: "답장 …" types into the window listening started in
describe('typeText', () => {
  const learning = () => {
    const record = vi.fn()
    return {
      record,
      learning: {
        match: () => [],
        learn: () => null,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    }
  }

  test('types the text and says it was not sent; the history keeps no text', async () => {
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad' }))
    const l = learning()
    const { presented, orch } = setup({ match: matchIntentReal, typeText, learning: l.learning })
    await orch.handleTranscript('답장 좋아 7시에 봐')
    expect(typeText).toHaveBeenCalledWith('좋아 7시에 봐')
    expect(presented).toEqual([bubble('입력했어요. 보내기는 직접 해 주세요')])
    expect(JSON.stringify(l.record.mock.calls)).not.toContain('좋아')
    expect(l.record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'typeText' }))
  })

  test('a moved window shows the text on a card whose copy button copies it', async () => {
    const typeText = vi.fn(async () => ({
      ok: false as const,
      reason: 'moved' as const,
      text: '창이 바뀌어서 넣지 않았어요',
      typed: '좋아 7시에 봐'
    }))
    const { presented, deps, orch } = setup({ match: matchIntentReal, typeText })
    await orch.handleTranscript('답장 좋아 7시에 봐')
    expect(presented[0]).toMatchObject({ kind: 'card', rows: [{ label: '글', value: '좋아 7시에 봐' }] })
    await orch.handleAction('copy')
    expect(deps.copy).toHaveBeenCalledWith('좋아 7시에 봐')
  })

  test('without the tool it says it cannot', async () => {
    const { presented, orch } = setup({ match: matchIntentReal })
    await orch.handleTranscript('답장 좋아')
    expect(presented).toEqual([bubble('글을 넣을 수 없어요')])
  })
})

// stage 3.5-7: "받아써줘" starts one long listen; its words are polished and typed
describe('dictation', () => {
  test('"받아써줘" shows the hint and starts one dictation listen', async () => {
    const dictate = vi.fn(() => true)
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad' }))
    const { presented, orch } = setup({ match: matchIntentReal, dictate, typeText })
    await orch.handleTranscript('받아써줘')
    expect(dictate).toHaveBeenCalledTimes(1)
    expect(presented).toEqual([bubble('받아쓰는 중이에요. 말을 멈추면 넣어요')])
    expect(typeText).not.toHaveBeenCalled()
  })

  test('busy voice says so; without the tools it says it cannot', async () => {
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad' }))
    const a = setup({ match: matchIntentReal, dictate: () => false, typeText })
    await a.orch.handleTranscript('받아써줘')
    expect(a.presented).toEqual([bubble('듣고 있어요')])
    const b = setup({ match: matchIntentReal })
    await b.orch.handleTranscript('받아써줘')
    expect(b.presented).toEqual([bubble('받아쓰기를 할 수 없어요')])
  })

  test('dictated() types the polished words; the history keeps only the kind', async () => {
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad' }))
    const askText = vi.fn(async () => '내일 봐요.')
    const record = vi.fn()
    const learning = {
      match: () => [],
      learn: () => null,
      used: vi.fn(),
      forget: vi.fn(),
      candidates: async () => [],
      record,
      stats: () => ({ phrases: 0, noAiRate: null })
    }
    const { presented, orch } = setup({ match: matchIntentReal, typeText, askText, learning, dictate: () => true })
    await orch.handleTranscript('받아써줘')
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'dictate' }))
    presented.length = 0
    await orch.dictated('음 그러니까 내일 봐요')
    expect(JSON.stringify(record.mock.calls)).not.toContain('내일')
    expect(askText).toHaveBeenCalledTimes(1)
    expect(typeText).toHaveBeenCalledWith('내일 봐요.')
    expect(presented).toEqual([bubble('입력했어요. 보내기는 직접 해 주세요')])
  })

  test('dictated() without an AI types the words as heard', async () => {
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad' }))
    const { orch } = setup({ match: matchIntentReal, typeText })
    await orch.dictated('내일 봐요')
    expect(typeText).toHaveBeenCalledWith('내일 봐요')
  })

  test('empty words say nothing was heard; a failed typing shows the refusal', async () => {
    const typeText = vi.fn(async () => ({ ok: false as const, reason: 'noWindow' as const, text: '입력할 창이 없어요' }))
    const { presented, orch } = setup({ match: matchIntentReal, typeText })
    await orch.dictated('  ')
    expect(presented).toEqual([bubble('받아쓴 말이 없어요')])
    await orch.dictated('안녕')
    expect(presented.at(-1)).toEqual(bubble('입력할 창이 없어요'))
  })
})

describe('pressControl', () => {
  test('calls the press tool; the history keeps the kind only', async () => {
    const record = vi.fn()
    const pressControl = vi.fn(async () => ({ present: bubble("'Enable shuffle' 켰어요"), ok: true as const }))
    const learning = {
      match: () => [],
      learn: () => null,
      used: vi.fn(),
      forget: vi.fn(),
      candidates: async () => [],
      record,
      stats: () => ({ phrases: 0, noAiRate: null })
    }
    const { presented, orch } = setup({ match: matchIntentReal, pressControl, learning })
    await orch.handleTranscript('스포티파이에서 셔플 켜')
    expect(pressControl).toHaveBeenCalledWith({ kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
    expect(presented).toEqual([bubble("'Enable shuffle' 켰어요")])
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'pressControl' }))
  })

  test('without the tool it says it cannot', async () => {
    const { presented, orch } = setup({ match: matchIntentReal })
    await orch.handleTranscript('저장 버튼 눌러줘')
    expect(presented).toEqual([bubble('버튼을 누를 수 없어요')])
  })
})

describe('chatMessage', () => {
  test('calls the chat tool and keeps only the kind in the history', async () => {
    const record = vi.fn()
    const chatMessage = vi.fn(async () => bubble('민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요'))
    const learning = {
      match: () => [],
      learn: () => null,
      used: vi.fn(),
      forget: vi.fn(),
      candidates: async () => [],
      record,
      stats: () => ({ phrases: 0, noAiRate: null })
    }
    const { presented, orch } = setup({ match: matchIntentReal, chatMessage, learning })
    await orch.handleTranscript('디스코드로 민수한테 10분 늦는다고 보내줘')
    expect(chatMessage).toHaveBeenCalledWith({ kind: 'chatMessage', app: 'discord', to: '민수', message: '10분 늦는다', indirect: true })
    expect(presented).toEqual([bubble('민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요')])
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'chatMessage' }))
  })

  test('a not-sure-room card copies the message', async () => {
    const card = {
      kind: 'card' as const,
      title: "'민수' 방이 맞는지 몰라서 넣지 않았어요",
      rows: [{ label: '글', value: '10분 늦는다' }],
      actions: [{ id: 'copy' as const, label: '복사' }]
    }
    const { presented, orch } = setup({ match: matchIntentReal, chatMessage: async () => card })
    await orch.handleTranscript('디스코드로 민수한테 10분 늦는다고 보내줘')
    expect(presented).toEqual([card])
  })

  test('without the tool it says it cannot', async () => {
    const { presented, orch } = setup({ match: matchIntentReal })
    await orch.handleTranscript('디스코드로 민수한테 10분 늦는다고 보내줘')
    expect(presented).toEqual([bubble('대화방에 글을 넣을 수 없어요')])
  })
})

// final review (ruling 13): one app-control flow at a time; a second is answered, not queued
describe('one app-control flow at a time', () => {
  function held<T>(value: T) {
    let open = (): void => {}
    const wait = new Promise<void>((r) => (open = r))
    const fn = vi.fn(async () => {
      await wait
      return value
    })
    return { fn, open }
  }
  const BUSY = '하던 일을 끝내는 중이에요'

  test('typing while a chat flow runs is answered busy and types nothing; after it, typing runs', async () => {
    const chat = held(bubble('민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요'))
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad.exe' }))
    const pressControl = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('눌렀어요') }))
    const { presented, orch } = setup({ match: matchIntentReal, chatMessage: chat.fn, typeText, pressControl })
    const first = orch.handleTranscript('디스코드로 민수한테 10분 늦는다고 보내줘')
    await vi.waitFor(() => expect(chat.fn).toHaveBeenCalled())
    await orch.handleTranscript('답장 좋아')
    await orch.handleTranscript('저장 버튼 눌러줘')
    await orch.handleTranscript('디스코드로 영희한테 간다고 보내줘')
    expect(typeText).not.toHaveBeenCalled()
    expect(pressControl).not.toHaveBeenCalled()
    expect(chat.fn).toHaveBeenCalledTimes(1)
    expect(presented).toEqual([bubble(BUSY), bubble(BUSY), bubble(BUSY)])
    chat.open()
    await first
    await orch.handleTranscript('답장 좋아')
    expect(typeText).toHaveBeenCalledWith('좋아')
  })

  test('dictated words while another flow runs are not typed: a busy card keeps them to copy', async () => {
    const press = held<ToolOutcome>({ present: bubble('눌렀어요') })
    const typeText = vi.fn(async () => ({ ok: true as const, exe: 'notepad.exe' }))
    const copy = vi.fn()
    const { presented, orch } = setup({ match: matchIntentReal, pressControl: press.fn, typeText, copy })
    const first = orch.handleTranscript('저장 버튼 눌러줘')
    await vi.waitFor(() => expect(press.fn).toHaveBeenCalled())
    await orch.dictated('내일 봐요')
    expect(typeText).not.toHaveBeenCalled()
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: BUSY, rows: [{ label: '글', value: '내일 봐요' }] })
    await orch.handleAction('copy')
    expect(copy).toHaveBeenCalledWith('내일 봐요')
    press.open()
    await first
  })

  test("a press card's yes while another flow runs is answered busy", async () => {
    const run = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble("'삭제' 눌렀어요"), ok: true }))
    const prompt: Presentation = { kind: 'card', title: "'삭제' 버튼을 누를까요?", rows: [], actions: [{ id: 'yes', label: '누르기' }, { id: 'no', label: '취소' }] }
    const pressControl = vi.fn(async (): Promise<ToolOutcome> => ({ confirm: { prompt, run } }))
    // a dictation's words being typed (a new command would have dropped the card)
    const typing = held({ ok: true as const, exe: 'notepad.exe' })
    const { presented, orch } = setup({ match: matchIntentReal, pressControl, typeText: typing.fn })
    await orch.handleTranscript('삭제 버튼 눌러줘')
    expect(presented).toEqual([prompt])
    const other = orch.dictated('내일 봐요')
    await vi.waitFor(() => expect(typing.fn).toHaveBeenCalled())
    await orch.handleAction('yes')
    expect(run).not.toHaveBeenCalled()
    expect(presented.at(-1)).toEqual(bubble(BUSY))
    typing.open()
    await other
  })
})

describe('integrations (stage 3.5-8)', () => {
  type Spec = import('../src/main/integrations/config').IntegrationSpec
  type Tool = import('../src/main/integrations/config').CachedTools['tools'][number]
  const mk = (name: string, label: string, words: string[]): Spec => ({
    name,
    label,
    words,
    readOnlyTools: [],
    enabled: true,
    kind: 'stdio',
    command: 'node',
    args: [],
    env: {}
  })
  const obj = { type: 'object', properties: { title: { type: 'string' } } }
  const notes = mk('notes', '노트', ['노트'])
  const weather = mk('weather', '날씨', ['날씨'])
  const notesTools: Tool[] = [
    { name: 'create_note', description: '메모 만들기', inputSchema: obj },
    { name: 'send_message', description: '보내기', inputSchema: obj, readOnlyHint: true }
  ]
  const weatherTools: Tool[] = [{ name: 'get_weather', description: '날씨', inputSchema: obj, readOnlyHint: true }]
  const call = (integration: string, tool: string, args: Record<string, unknown>) => ({
    kind: 'intent' as const,
    intent: { kind: 'integrationCall' as const, integration, tool, args }
  })

  function intSetup(over: Partial<Deps> = {}) {
    const integrations = {
      available: vi.fn(() => [
        { spec: notes, tools: notesTools },
        { spec: weather, tools: weatherTools }
      ]),
      call: vi.fn(
        async (
          _n: string,
          _t: string,
          _a: Record<string, unknown>,
          _w: () => void
        ): Promise<import('../src/main/integrations/manager').CallResult> => ({ ok: true, text: '서울 맑음 3도' })
      ),
      markSchemaRejected: vi.fn()
    }
    const interpret = vi.fn(async (): Promise<import('../src/main/ai/types').AiResult> => call('weather', 'get_weather', { city: '서울' }))
    const askText = vi.fn(async () => '서울은 맑고 3도예요')
    const logAction = vi.fn()
    const record = vi.fn()
    const learn = vi.fn(() => 'k')
    const s = setup({
      match: (t) => matchIntentReal(t),
      integrations,
      askText,
      logAction,
      ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
      learning: {
        match: () => [],
        learn,
        used: vi.fn(),
        forget: vi.fn(),
        candidates: async () => [],
        record,
        stats: () => ({ phrases: 0, noAiRate: null })
      },
      ...over
    })
    return { ...s, integrations, interpret, askText, logAction, record, learn }
  }

  test('the sentence names an integration: its tools ride along in the AI context', async () => {
    const { orch, interpret } = intSetup()
    await orch.handleTranscript('내일 날씨 어때')
    const ctx = interpret.mock.calls[0][1] as import('../src/main/ai/types').AiContext
    expect(ctx.integrations?.map((i) => i.name)).toEqual(['weather'])
    expect(ctx.integrations?.[0].tools.map((t) => t.name)).toEqual(['x_weather_get_weather'])
  })

  test('a sentence naming none carries no integration tools', async () => {
    const { orch, interpret } = intSetup()
    interpret.mockResolvedValueOnce({ kind: 'unknown' })
    await orch.handleTranscript('오늘 기분 어때')
    const ctx = interpret.mock.calls[0][1] as import('../src/main/ai/types').AiContext
    expect(ctx.integrations ?? []).toEqual([])
  })

  test('a read tool runs at once: a card titled with the label, summarized, copyable', async () => {
    const { orch, presented, integrations, askText, logAction, record, learn, deps } = intSetup()
    await orch.handleTranscript('내일 날씨 어때')
    expect(integrations.call).toHaveBeenCalledWith('weather', 'get_weather', { city: '서울' }, expect.any(Function))
    expect(askText).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('서울 맑음 3도'), 400)
    expect(presented.at(-1)).toMatchObject({
      kind: 'card',
      title: '날씨',
      rows: [{ label: '', value: '서울은 맑고 3도예요' }],
      actions: [{ id: 'copy', label: '복사' }]
    })
    expect(logAction).not.toHaveBeenCalled()
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ text: null, kind: 'integrationCall', integration: 'weather', by: 'ai' })
    )
    expect(JSON.stringify(record.mock.calls)).not.toContain('서울')
    expect(learn).not.toHaveBeenCalled()
    await orch.handleAction('copy')
    expect(deps.copy).toHaveBeenCalledWith('서울은 맑고 3도예요')
  })

  test('starting the server shows the waiting bubble first', async () => {
    const { orch, presented, integrations } = intSetup()
    integrations.call.mockImplementationOnce(async (_n, _t, _a, onWaiting) => {
      onWaiting()
      return { ok: true, text: '맑음' }
    })
    await orch.handleTranscript('내일 날씨 어때')
    expect(presented).toContainEqual(bubble('날씨 연동을 켜는 중이에요'))
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '날씨' })
  })

  test('a changing tool asks first; "응" runs it; actions.jsonl gets the keys, never the values', async () => {
    const { orch, presented, integrations, interpret, logAction, record } = intSetup()
    interpret.mockResolvedValue(call('notes', 'create_note', { title: '장보기 목록' }))
    await orch.handleTranscript('노트에 장보기 목록 메모 만들어줘')
    expect(integrations.call).not.toHaveBeenCalled()
    expect(presented.at(-1)).toMatchObject({
      kind: 'card',
      title: '노트: create_note을(를) 실행할까요?',
      rows: [{ value: '{"title":"장보기 목록"}' }],
      actions: [{ id: 'yes' }, { id: 'no' }]
    })
    await orch.handleTranscript('응')
    expect(integrations.call).toHaveBeenCalledWith('notes', 'create_note', { title: '장보기 목록' }, expect.any(Function))
    expect(logAction).toHaveBeenCalledWith({ op: 'mcp', integration: 'notes', tool: 'create_note', keys: ['title'], result: 'ok' })
    expect(JSON.stringify(logAction.mock.calls)).not.toContain('장보기')
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ text: null, kind: 'integrationCall', integration: 'notes' }))
    expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '노트' })
  })

  test('the values on the confirm card are cut to 300 characters', async () => {
    const { orch, presented, interpret } = intSetup()
    interpret.mockResolvedValue(call('notes', 'create_note', { title: '가'.repeat(400) }))
    await orch.handleTranscript('노트에 메모 만들어줘')
    const card = presented.at(-1) as Extract<Presentation, { kind: 'card' }>
    expect([...card.rows[0].value].length).toBe(300)
  })

  test('safe mode off: a changing tool runs at once', async () => {
    const { orch, integrations, interpret, logAction } = intSetup({ safeMode: () => false })
    interpret.mockResolvedValue(call('notes', 'create_note', { title: 'x' }))
    integrations.call.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '노트 서버 오류' })
    await orch.handleTranscript('노트에 메모 만들어줘')
    expect(integrations.call).toHaveBeenCalledTimes(1)
    expect(logAction).toHaveBeenCalledWith({ op: 'mcp', integration: 'notes', tool: 'create_note', keys: ['title'], result: 'fail' })
  })

  test('a blocked tool never runs, safe mode or not', async () => {
    const { orch, presented, integrations, interpret, logAction } = intSetup({ safeMode: () => false })
    interpret.mockResolvedValue(call('notes', 'send_message', { title: 'x' }))
    await orch.handleTranscript('노트로 메시지 보내줘')
    expect(presented.at(-1)).toEqual(bubble('보내기·결제는 하루가 하지 않아요. 노트에서 직접 해 주세요'))
    expect(integrations.call).not.toHaveBeenCalled()
    expect(logAction).not.toHaveBeenCalled()
  })

  test('a call that times out says so', async () => {
    const { orch, presented, integrations, askText } = intSetup()
    integrations.call.mockResolvedValueOnce({ ok: false, reason: 'timeout', message: '날씨이(가) 답하지 않아요' })
    await orch.handleTranscript('내일 날씨 어때')
    expect(presented.at(-1)).toEqual(bubble('날씨이(가) 답하지 않아요'))
    expect(askText).not.toHaveBeenCalled()
  })

  test('a tool of an integration not available is like an unknown sentence', async () => {
    const { orch, presented, integrations, interpret } = intSetup()
    integrations.available.mockReturnValue([{ spec: notes, tools: notesTools }])
    interpret.mockResolvedValue(call('weather', 'get_weather', {}))
    await orch.handleTranscript('내일 날씨 어때')
    expect(integrations.call).not.toHaveBeenCalled()
    expect(presented.at(-1)).toEqual(bubble('아직 모르는 명령이에요: 내일 날씨 어때'))
  })

  test('without the manager an integration call is like an unknown sentence', async () => {
    const { orch, presented, interpret } = intSetup({ integrations: undefined })
    interpret.mockResolvedValue(call('weather', 'get_weather', {}))
    await orch.handleTranscript('내일 날씨 어때')
    expect(presented.at(-1)).toEqual(bubble('아직 모르는 명령이에요: 내일 날씨 어때'))
  })

  test('integrations the API refused rest', async () => {
    const { orch, integrations, interpret } = intSetup()
    interpret.mockResolvedValueOnce({ kind: 'unknown', rejectedIntegrations: ['weather'] })
    await orch.handleTranscript('내일 날씨 어때')
    expect(integrations.markSchemaRejected).toHaveBeenCalledWith('weather', false)
  })

  test('two integrations refused together both rest, marked as one of the two', async () => {
    const { orch, integrations, interpret } = intSetup()
    interpret.mockResolvedValueOnce({ kind: 'unknown', rejectedIntegrations: ['weather', 'notes'] })
    await orch.handleTranscript('내일 날씨 어때')
    expect(integrations.markSchemaRejected).toHaveBeenCalledWith('weather', true)
    expect(integrations.markSchemaRejected).toHaveBeenCalledWith('notes', true)
  })

  test('without the wake word nothing calls an integration', async () => {
    const { orch, integrations, interpret, presented } = intSetup()
    interpret.mockResolvedValue(call('notes', 'create_note', { title: 'x' }))
    await orch.handleTranscript('노트에 메모 만들어줘', { ai: false, source: 'wake' })
    expect(interpret).not.toHaveBeenCalled()
    expect(integrations.call).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('아직 모르는 명령이에요: 노트에 메모 만들어줘')])
  })

  describe('routines', () => {
    function routineInt() {
      const clock = { t: new Date(2026, 11, 6, 12, 0).getTime() }
      let saved: import('../src/main/routine/routines').Routine[] = []
      const routines = new RoutineBook({ get: () => saved, set: (r) => (saved = r) }, () => clock.t)
      const s = intSetup({ match: (t) => matchIntentReal(t, new Date(clock.t)), now: () => clock.t, routines })
      return { ...s, routines, clock }
    }

    test('a read tool is a routine step, and runs at its time', async () => {
      const { orch, presented, routines, interpret, integrations, clock } = routineInt()
      await orch.handleTranscript('매일 9시마다 날씨 보여줘')
      expect(interpret).toHaveBeenCalledWith('날씨 보여줘', expect.objectContaining({ integrations: [expect.objectContaining({ name: 'weather' })] }))
      expect(presented.at(-1)).toMatchObject({ kind: 'card', title: '매일 09:00마다 이렇게 할까요?' })
      await orch.handleAction('yes')
      expect(routines.list()).toMatchObject([{ steps: [{ kind: 'integrationCall', tool: 'get_weather' }] }])
      clock.t = new Date(2026, 11, 7, 9, 0).getTime()
      const spy = vi.spyOn(orch, 'notifyWhenFree')
      await orch.checkRoutines()
      expect(integrations.call).toHaveBeenCalledWith('weather', 'get_weather', { city: '서울' }, expect.any(Function))
      // the answer, not only the card's title, reaches the routine's row
      expect(spy).toHaveBeenLastCalledWith(
        expect.objectContaining({ rows: [{ label: '1', value: 'weather get_weather — 서울은 맑고 3도예요' }] })
      )
    })

    // fix round 1: a step saved as a read whose tool no longer is one is never run unattended
    test('a saved step that is no longer a read is skipped, even with safe mode off', async () => {
      const clock = { t: new Date(2026, 11, 6, 12, 0).getTime() }
      let saved: import('../src/main/routine/routines').Routine[] = []
      const routines = new RoutineBook({ get: () => saved, set: (r) => (saved = r) }, () => clock.t)
      const { orch, integrations, logAction } = intSetup({ now: () => clock.t, routines, safeMode: () => false })
      routines.add({
        days: [0, 1, 2, 3, 4, 5, 6],
        time: '09:00',
        steps: [{ kind: 'integrationCall', integration: 'notes', tool: 'create_note', args: { title: 'x' } }],
        label: '매일 09:00'
      })
      const spy = vi.spyOn(orch, 'notifyWhenFree')
      clock.t = new Date(2026, 11, 7, 9, 0).getTime()
      await orch.checkRoutines()
      expect(integrations.call).not.toHaveBeenCalled()
      expect(logAction).not.toHaveBeenCalled()
      expect(spy).toHaveBeenLastCalledWith(
        expect.objectContaining({ rows: [{ label: '1', value: 'notes create_note — 확인이 필요해서 건너뛰었어요 — 따로 말해 주세요' }] })
      )
    })

    test('a changing tool is refused as a step', async () => {
      const { orch, presented, routines, interpret } = routineInt()
      interpret.mockResolvedValue(call('notes', 'create_note', { title: 'x' }))
      await orch.handleTranscript('매일 9시마다 노트에 메모 만들어줘')
      expect(presented.at(-1)).toEqual(bubble('확인이 필요한 명령(notes create_note)은 루틴에 넣을 수 없어요'))
      expect(routines.list()).toEqual([])
    })
  })

  // fix round 1: a macro heard without the wake word makes no AI call, not even the summary
  test('a macro without the wake word shows a read step raw, without the AI summary', async () => {
    const macro = {
      name: '아침 준비',
      steps: [{ kind: 'integrationCall' as const, integration: 'weather', tool: 'get_weather', args: {} }],
      at: 0
    }
    const macros = { find: (t: string) => (t.includes('아침 준비') ? macro : null), list: () => [macro], save: vi.fn(), remove: vi.fn() }
    const { orch, presented, integrations, askText, interpret } = intSetup({ macros })
    await orch.handleTranscript('아침 준비', { ai: false, source: 'wake' })
    expect(integrations.call).toHaveBeenCalledTimes(1)
    expect(askText).not.toHaveBeenCalled()
    expect(interpret).not.toHaveBeenCalled()
    expect(presented.at(-1)).toMatchObject({
      kind: 'card',
      title: "'아침 준비' 실행했어요",
      rows: [{ label: '1', value: 'weather get_weather — 서울 맑음 3도' }]
    })
  })

  // fix round 1: a slow result must not cancel a confirm card raised while it was waited for
  test('a late result waits for a confirm card that came up meanwhile', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((r) => (release = r))
    const run = vi.fn(async () => bubble('종료했어요'))
    const prompt: Presentation = { kind: 'card', title: '종료할까요?', rows: [], actions: [{ id: 'yes', label: '네' }, { id: 'no', label: '아니요' }] }
    const { orch, presented, integrations } = intSetup({ killPort: vi.fn(async () => ({ confirm: { prompt, run } })) })
    integrations.call.mockImplementationOnce(async () => {
      await gate
      return { ok: true, text: '맑음' }
    })
    const slow = orch.handleTranscript('내일 날씨 어때')
    await vi.waitFor(() => expect(integrations.call).toHaveBeenCalled())
    await orch.handleTranscript('3000번 포트 꺼줘')
    expect(presented.at(-1)).toBe(prompt)
    release()
    await slow
    expect(presented.at(-1)).toBe(prompt)
    await orch.handleTranscript('응')
    expect(run).toHaveBeenCalledTimes(1)
    expect(presented).toContainEqual(bubble('종료했어요'))
  })
})

describe('Spotify (stage 3.5-8)', () => {
  const playIntent: Intent = { kind: 'spotifyPlay', query: '아이유 좋은 날', want: 'any' }
  const fakeSpotify = (connected = true) => ({
    connected: vi.fn(() => connected),
    configured: vi.fn(() => true),
    play: vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('▶ IU - 좋은 날'), ok: true })),
    nowPlaying: vi.fn(async (): Promise<ToolOutcome | null> => null),
    set: vi.fn(async (op: 'shuffle' | 'repeat', on: boolean): Promise<ToolOutcome> => ({
      present: bubble(`${op} ${on}`),
      ok: true
    }))
  })
  const shuffleOn: Intent = { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' }
  const pressed = () => vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('셔플을 켰어요(버튼)') }))

  test('"아이유 좋은 날 틀어줘" plays through the service: ▶ bubble', async () => {
    const spotify = fakeSpotify()
    const { orch, presented } = setup({ spotify }, playIntent)
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(spotify.play).toHaveBeenCalledWith('아이유 좋은 날', 'any')
    expect(presented).toEqual([bubble('▶ IU - 좋은 날')])
  })

  test('never connected: the not-connected line', async () => {
    const { orch, presented } = setup({}, playIntent)
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(presented).toEqual([bubble("Spotify를 연결하면 곡을 골라 틀 수 있어요. 트레이 'Spotify 연결'")])
  })

  test('a query that is an installed app\'s name starts the app ("넷플릭스 틀어줘")', async () => {
    const spotify = fakeSpotify()
    const appNamed = vi.fn(async (n: string) => n === '넷플릭스')
    const launchApp = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('넷플릭스 켰어요'), ok: true }))
    const { orch, presented } = setup({ spotify, appNamed, launchApp }, { kind: 'spotifyPlay', query: '넷플릭스', want: 'any' })
    await orch.handleTranscript('넷플릭스 틀어줘')
    expect(launchApp).toHaveBeenCalledWith('넷플릭스')
    expect(spotify.play).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('넷플릭스 켰어요')])
  })

  // final review M1: no client id walks no Start menu
  test('never set up: no shortcut scan, no search', async () => {
    const spotify = fakeSpotify()
    spotify.configured.mockReturnValue(false)
    const appNamed = vi.fn(async () => false)
    const { orch } = setup({ spotify, appNamed }, playIntent)
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(appNamed).not.toHaveBeenCalled()
    expect(spotify.play).not.toHaveBeenCalled()
  })

  test('the candidate card: "2번" plays the second', async () => {
    const spotify = fakeSpotify()
    const second = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('▶ IU - Good Day'), ok: true }))
    const prompt: Presentation = { kind: 'card', title: "'아이유' 무엇을 틀까요?", rows: [] }
    spotify.play.mockResolvedValueOnce({
      confirm: { prompt, run: async () => bubble('몇 번인지 골라 주세요'), choices: [vi.fn(), second] }
    })
    const { orch, presented, deps } = setup({ spotify }, { kind: 'spotifyPlay', query: '아이유', want: 'any' })
    await orch.handleTranscript('아이유 틀어줘')
    expect(presented).toEqual([prompt])
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'choose', index: 1 })
    await orch.handleTranscript('2번')
    expect(second).toHaveBeenCalled()
    expect(presented[1]).toEqual(bubble('▶ IU - Good Day'))
  })

  test('connected: "스포티파이에서 셔플 켜" uses the API, no button pressed', async () => {
    const spotify = fakeSpotify()
    const pressControl = pressed()
    const { orch, presented } = setup({ spotify, pressControl }, shuffleOn)
    await orch.handleTranscript('스포티파이에서 셔플 켜')
    expect(spotify.set).toHaveBeenCalledWith('shuffle', true)
    expect(pressControl).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('shuffle true')])
  })

  test('not connected: the button is pressed as before, the API never asked', async () => {
    const spotify = fakeSpotify(false)
    const pressControl = pressed()
    const { orch } = setup({ spotify, pressControl }, shuffleOn)
    await orch.handleTranscript('스포티파이에서 셔플 켜')
    expect(spotify.set).not.toHaveBeenCalled()
    expect(pressControl).toHaveBeenCalledWith(shuffleOn)
  })

  test('connected without Premium (set misses): the button is pressed', async () => {
    const spotify = fakeSpotify()
    spotify.set.mockResolvedValueOnce({ present: bubble('곡을 골라 틀려면 Spotify Premium이 필요해요'), miss: true })
    const pressControl = pressed()
    const { orch, presented } = setup({ spotify, pressControl }, shuffleOn)
    await orch.handleTranscript('스포티파이에서 셔플 켜')
    expect(spotify.set).toHaveBeenCalledWith('shuffle', true)
    expect(pressControl).toHaveBeenCalledWith(shuffleOn)
    expect(presented).toEqual([bubble('셔플을 켰어요(버튼)')])
  })

  test('another app\'s 셔플, or a plain press, is never the API', async () => {
    const spotify = fakeSpotify()
    const pressControl = pressed()
    const { orch, deps } = setup({ spotify, pressControl })
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'pressControl', app: '멜론', control: '셔플', action: 'on' })
    await orch.handleTranscript('멜론에서 셔플 켜')
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'pressControl', app: 'Spotify', control: 'Shuffle', action: 'press' })
    await orch.handleTranscript('스포티파이에서 셔플 눌러')
    expect(spotify.set).not.toHaveBeenCalled()
    expect(pressControl).toHaveBeenCalledTimes(2)
  })

  test("the AI's spotifySet falls back to the button the same way", async () => {
    const spotify = fakeSpotify()
    spotify.set.mockResolvedValueOnce({ present: bubble('Spotify 앱을 켜 주세요'), miss: true })
    const pressControl = pressed()
    const { orch } = aiSetup([{ kind: 'intent', intent: { kind: 'spotifySet', op: 'repeat', on: false } }], { spotify, pressControl })
    await orch.handleTranscript('반복 재생 꺼 줄래 스포티파이')
    expect(spotify.set).toHaveBeenCalledWith('repeat', false)
    expect(pressControl).toHaveBeenCalledWith({ kind: 'pressControl', app: 'Spotify', control: '반복', action: 'off' })
  })

  test('"이 노래 뭐야": the song card, its copy button copies "가수 - 곡"', async () => {
    const spotify = fakeSpotify()
    const card: Presentation = {
      kind: 'card',
      title: '지금 나오는 곡',
      rows: [
        { label: '곡', value: '좋은 날' },
        { label: '가수', value: 'IU' }
      ],
      actions: [{ id: 'copy', label: '복사' }]
    }
    spotify.nowPlaying.mockResolvedValueOnce({ present: card })
    const { orch, presented, deps } = setup({ spotify }, { kind: 'spotifyNow' })
    await orch.handleTranscript('이 노래 뭐야')
    expect(presented).toEqual([card])
    await orch.handleAction('copy')
    expect(deps.copy).toHaveBeenCalledWith('IU - 좋은 날')
  })

  test.each([
    ['not connected', undefined],
    ['nothing playing', 'none']
  ])('"이 노래 뭐야", %s: a miss, no card, the AI is asked next', async (_, which) => {
    const askScreen: AiResult = { kind: 'intent', intent: { kind: 'askScreen', question: '이 노래 뭐야', where: false } }
    const { orch, interpret, presented } = aiSetup([askScreen], {
      ...(which ? { spotify: fakeSpotify() } : {}),
      match: vi.fn((): Intent => ({ kind: 'spotifyNow' }))
    })
    await orch.handleTranscript('이 노래 뭐야')
    expect(interpret).toHaveBeenCalledTimes(1)
    expect(presented.some((p) => p.kind === 'card' && p.title === '지금 나오는 곡')).toBe(false)
  })

  test('a learned spotifyPlay phrase never runs from speech without the wake word', async () => {
    const spotify = fakeSpotify()
    const { orch } = learnSetup([], { spotify }, {
      matches: { '아이유 좀 플레이해': [{ key: 'query|{} 플레이해', intent: { kind: 'spotifyPlay', query: '아이유', want: 'any' } }] }
    })
    await orch.handleTranscript('아이유 좀 플레이해', { ai: false, source: 'wake' })
    expect(spotify.play).not.toHaveBeenCalled()
    await orch.handleTranscript('아이유 좀 플레이해', { ai: true, source: 'wake' })
    expect(spotify.play).toHaveBeenCalledWith('아이유', 'any')
  })
})

describe('Spotify through the real service (fix round 1)', () => {
  /** A SpotifyService with no token saved and nothing on the network. */
  const service = (clientId: string) => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }))
    const s = new SpotifyService({
      dir: 'U',
      fetch,
      listen: vi.fn(),
      openExternal: vi.fn(),
      io: { read: () => null, write: vi.fn(), remove: vi.fn() },
      crypt: { available: () => true, encrypt: (t: string) => Buffer.from(t), decrypt: (b: Buffer) => b.toString() },
      now: () => 0,
      sleep: async () => {},
      hostname: () => 'PC',
      launchSpotify: async () => {},
      clientId: () => clientId,
      notify: vi.fn(),
      onChange: vi.fn()
    })
    return { s, fetch }
  }
  const play: Intent = { kind: 'spotifyPlay', query: '아이유 좋은 날', want: 'any' }

  // final review I1: never set up, the sentence goes exactly as if the Spotify rule did not exist
  test('no spotifyClientId: the AI reads the sentence as before; its unknown is the ordinary one', async () => {
    const { s, fetch } = service('')
    const { orch, interpret, presented } = aiSetup([], { spotify: s, match: vi.fn(() => play) })
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(interpret).toHaveBeenCalled()
    expect(interpret).toHaveBeenCalledWith('아이유 좋은 날 틀어줘', expect.anything())
    expect(fetch).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('아직 모르는 명령이에요: 아이유 좋은 날 틀어줘')])
  })

  test('no spotifyClientId and no AI key: never the Spotify line; history says unknown, not miss', async () => {
    const { s } = service('')
    const { orch, presented, learning } = learnSetup([{ kind: 'error', reason: 'noKey' }, { kind: 'error', reason: 'noKey' }], { spotify: s, match: vi.fn(() => play) })
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(presented.some((p) => p.kind === 'bubble' && p.text.includes('Spotify'))).toBe(false)
    expect(presented.at(-1)).toEqual(bubble('아직 모르는 명령이에요: 아이유 좋은 날 틀어줘'))
    const results = learning.record.mock.calls.map((c) => (c[0] as { result: string }).result)
    expect(results).not.toContain('miss')
  })

  test('a client id but not connected: the not-connected line, no AI', async () => {
    const { s } = service('cid')
    const { orch, interpret, presented } = aiSetup([], { spotify: s, match: vi.fn(() => play) })
    await orch.handleTranscript('아이유 좋은 날 틀어줘')
    expect(interpret).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble("Spotify를 연결하면 곡을 골라 틀 수 있어요. 트레이 'Spotify 연결'")])
  })
})

test('lastLogged: who handled the last history line and when', async () => {
  let now = 5000
  const { orch } = setup({ now: () => now }, { kind: 'launchApp', app: '크롬' })
  expect(orch.lastLogged).toBeNull()
  await orch.handleTranscript('크롬 켜줘')
  expect(orch.lastLogged).toEqual({ by: 'rule', at: 5000 })
  now = 6000
  await orch.handleTranscript('   ')
  expect(orch.lastLogged).toEqual({ by: 'rule', at: 5000 })
})

describe('early run on the live text (stage 3.6 ①)', () => {
  const chrome: Intent = { kind: 'launchApp', app: '크롬' }
  const edge: Intent = { kind: 'launchApp', app: '엣지' }

  function earlySetup(now: { t: number }) {
    const records: unknown[] = []
    const s = setup({
      match: vi.fn((t: string) => (t.includes('크롬') ? chrome : t.includes('엣지') ? edge : null)),
      launchApp: vi.fn(async (app: string): Promise<ToolOutcome> => ({ present: bubble(`${app} 켰어요`) })),
      now: () => now.t,
      learning: {
        match: () => [],
        learn: () => null,
        used: () => {},
        forget: () => {},
        candidates: async () => [],
        record: (e) => records.push(e),
        stats: () => ({ phrases: 0, noAiRate: null })
      }
    })
    return { ...s, records }
  }

  test('the same command from Whisper is not run or logged again', async () => {
    const now = { t: 1000 }
    const { orch, deps, presented, records } = earlySetup(now)
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    expect(presented).toEqual([bubble('크롬 켰어요')])
    now.t = 1500
    await orch.handleTranscript('크롬 켜줘')
    expect(deps.launchApp).toHaveBeenCalledTimes(1)
    expect(records).toHaveLength(1)
    expect(presented).toEqual([bubble('크롬 켰어요')])
    expect(orch.lastEarly).toBe('same')
    expect(orch.lastEarly).toBeNull()
  })

  test('다르게 들으면 Whisper를 따름', async () => {
    const now = { t: 1000 }
    const { orch, deps, presented } = earlySetup(now)
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    await orch.handleTranscript('엣지 켜줘')
    expect(deps.launchApp).toHaveBeenCalledTimes(2)
    expect(presented).toEqual([
      bubble('크롬 켰어요'),
      bubble('엣지 켰어요'),
      { kind: 'bubble', text: "'크롬 켜줘'로 먼저 알아들었어요" }
    ])
    expect(orch.lastEarly).toBe('diff')
  })

  test('미리 실행 뒤 Whisper가 버려지면 다시 하지 않음', async () => {
    const now = { t: 1000 }
    const { orch, deps, presented } = earlySetup(now)
    await orch.runEarly(chrome, 'wake', '하루야 크롬 켜줘')
    expect(orch.dropEarly()).toBe(true)
    expect(orch.dropEarly()).toBe(false)
    expect(deps.launchApp).toHaveBeenCalledTimes(1)
    expect(presented).toHaveLength(1)
    expect(orch.lastEarly).toBe('ignored')
  })

  test('an empty Whisper transcript after an early run shows nothing more', async () => {
    const now = { t: 1000 }
    const { orch, presented } = earlySetup(now)
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    await orch.handleTranscript('')
    expect(presented).toEqual([bubble('크롬 켰어요')])
    expect(orch.lastEarly).toBe('ignored')
  })

  test('a waiting card: nothing runs early', async () => {
    const now = { t: 1000 }
    const prompt: Presentation = { kind: 'card', title: '종료할까요?', rows: [] }
    const { orch, deps } = earlySetup(now)
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    deps.killPort = vi.fn(async () => ({ confirm: { prompt, run: async () => bubble('종료했어요') } }))
    await orch.handleTranscript('3000 죽여')
    expect(orch.waitingCard).not.toBeNull()
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    expect(deps.launchApp).not.toHaveBeenCalled()
    expect(orch.dropEarly()).toBe(false)
  })

  test('after 10 seconds Whisper does not look at the early run', async () => {
    const now = { t: 1000 }
    const { orch, deps } = earlySetup(now)
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    now.t = 12_000
    await orch.handleTranscript('크롬 켜줘')
    expect(deps.launchApp).toHaveBeenCalledTimes(2)
    expect(orch.lastEarly).toBeNull()
  })

  test('a miss early is not shown and Whisper handles the sentence as usual', async () => {
    const now = { t: 1000 }
    const { orch, deps, presented } = earlySetup(now)
    vi.mocked(deps.launchApp).mockResolvedValueOnce({ present: bubble('못 찾았어요'), miss: true })
    await orch.runEarly(chrome, 'hotkey', '크롬 켜줘')
    expect(presented).toEqual([])
    await orch.handleTranscript('크롬 켜줘')
    expect(deps.launchApp).toHaveBeenCalledTimes(2)
    expect(orch.lastEarly).toBeNull()
  })

  test('it tells whether it ran or found nothing', async () => {
    const { orch, deps } = earlySetup({ t: 0 })
    expect(await orch.runEarly(chrome, 'wake', '크롬 켜줘')).toBe('done')
    vi.mocked(deps.launchApp).mockResolvedValueOnce({ present: bubble('못 찾았어요'), miss: true })
    expect(await orch.runEarly(chrome, 'wake', '크롬 켜줘')).toBe('miss')
    expect(await orch.runEarly({ kind: 'killPort', port: 3000 }, 'wake', '3000 죽여')).toBe('miss')
  })

  test('a miss while Whisper was still reading: its sentence is handled as usual too', async () => {
    for (const said of ['크롬 켜줘', '엣지 켜줘']) {
      const now = { t: 1000 }
      const { orch, deps, presented } = earlySetup(now)
      let miss = (): void => {}
      vi.mocked(deps.launchApp).mockReturnValueOnce(
        new Promise((resolve) => (miss = () => resolve({ present: bubble('못 찾았어요'), miss: true })))
      )
      const early = orch.runEarly(chrome, 'wake', '크롬 켜줘')
      const done = orch.handleTranscript(said, { ai: true, source: 'wake' })
      miss()
      await Promise.all([early, done])
      expect(deps.launchApp).toHaveBeenCalledTimes(2)
      // only its own result: nothing ran early, so there is nothing to explain
      expect(presented).toEqual([bubble(said.startsWith('크롬') ? '크롬 켰어요' : '엣지 켰어요')])
      expect(orch.lastEarly).toBeNull()
    }
  })

  test('an unsafe kind is never run early, whoever asks', async () => {
    const { orch, deps } = earlySetup({ t: 0 })
    await orch.runEarly({ kind: 'killPort', port: 3000 }, 'hotkey', '3000 죽여')
    expect(deps.killPort).not.toHaveBeenCalled()
  })
})

describe('"얼마나 빨라?" and time saved (stage 3.6 ①)', () => {
  const summary = {
    recordings: 20,
    fast: { firstMs: 420, doneMs: 1500 },
    ai: { firstMs: 1200, doneMs: 4800 },
    emptyRate: 0.05,
    hallucinations: 2,
    early: 8,
    earlySame: 6
  }

  test('the voice stats card', async () => {
    const { orch, presented } = setup({ voiceStats: { summary: () => summary } }, { kind: 'voiceStats' })
    await orch.handleTranscript('얼마나 빨라?')
    expect(presented[0]).toMatchObject({
      kind: 'card',
      title: '음성 상태 (최근 7일)',
      rows: [
        { label: '빠른 길', value: '첫 반응 0.4초 · 끝 1.5초' },
        { label: 'AI', value: '첫 반응 1.2초 · 끝 4.8초' },
        { label: '미리 실행', value: '8번 (같게 들음 75%)' },
        { label: '빈 받아쓰기', value: '5% (목표 3%)' },
        { label: '걸러 낸 환각', value: '2번' }
      ]
    })
  })

  test('the voice stats card adds a passed-over line only when there are some', async () => {
    const { orch, presented } = setup({ voiceStats: { summary: () => ({ ...summary, ignored: 4 }) } }, { kind: 'voiceStats' })
    await orch.handleTranscript('얼마나 빨라?')
    const rows = (presented[0] as { rows: { label: string; value: string }[] }).rows
    expect(rows).toHaveLength(6)
    expect(rows[5]).toEqual({ label: '넘긴 말', value: '4개' })
    const zero = setup({ voiceStats: { summary: () => ({ ...summary, ignored: 0 }) } }, { kind: 'voiceStats' })
    await zero.orch.handleTranscript('얼마나 빨라?')
    expect((zero.presented[0] as { rows: unknown[] }).rows).toHaveLength(5)
  })

  test('no records: a bubble', async () => {
    const empty = { ...summary, recordings: 0, fast: { firstMs: null, doneMs: null }, ai: { firstMs: null, doneMs: null }, emptyRate: null, hallucinations: 0, early: 0, earlySame: 0 }
    const { orch, presented } = setup({ voiceStats: { summary: () => empty } }, { kind: 'voiceStats' })
    await orch.handleTranscript('얼마나 빨라?')
    expect(presented).toEqual([bubble('아직 잰 기록이 없어요')])
    const none = setup({}, { kind: 'voiceStats' })
    await none.orch.handleTranscript('얼마나 빨라?')
    expect(none.presented).toEqual([bubble('아직 잰 기록이 없어요')])
  })

  test('showVoiceStats (the tray item) shows the same card', () => {
    const { orch, presented } = setup({ voiceStats: { summary: () => summary } })
    orch.showVoiceStats()
    expect(presented[0]).toMatchObject({ kind: 'card', title: '음성 상태 (최근 7일)' })
  })

  test('"얼마나 배웠어?" ends with the time and money saved', async () => {
    const { orch, presented, learning } = learnSetup([], {
      match: vi.fn(() => ({ kind: 'learningStats' as const }))
    })
    const budget = { calls: 10, medianUsd: 0.002, medianMs: 4000, todayUsd: 0, monthUsd: 0 }
    learning.stats.mockReturnValue({ phrases: 23, noAiRate: 0.81, local7d: 3 } as never)
    ;(learning as { budget?: () => typeof budget }).budget = () => budget
    await orch.handleTranscript('얼마나 배웠어')
    expect(presented[0]).toEqual(bubble('배운 표현 23개, 최근 7일 AI 없이 처리한 비율 81%, 아낀 시간 약 12초 · 약 $0.006'))
    learning.stats.mockReturnValue({ phrases: 23, noAiRate: 0.81, local7d: 30 } as never)
    await orch.handleTranscript('얼마나 배웠어')
    expect(presented[1]).toEqual(bubble('배운 표현 23개, 최근 7일 AI 없이 처리한 비율 81%, 아낀 시간 약 2분 · 약 $0.06'))
  })

  test('no AI record: no time saved part', async () => {
    const { orch, presented, learning } = learnSetup([], {
      match: vi.fn(() => ({ kind: 'learningStats' as const }))
    })
    learning.stats.mockReturnValue({ phrases: 23, noAiRate: 0.81, local7d: 3 } as never)
    ;(learning as { budget?: () => unknown }).budget = () => ({ calls: 0, medianUsd: null, medianMs: null, todayUsd: 0, monthUsd: 0 })
    await orch.handleTranscript('얼마나 배웠어')
    expect(presented[0]).toEqual(bubble('배운 표현 23개, 최근 7일 AI 없이 처리한 비율 81%'))
  })
})

// Quiet runs for speech without the wake word (stage 3.6 ①-2)
describe('runQuiet, cancelCard, closePanel', () => {
  const launch: Intent = { kind: 'launchApp', app: 'Discord' }
  const learnedLaunch = (app = 'Discord'): LearnedMatch => ({
    key: 'app|{} 띄워',
    intent: { kind: 'launchApp', app },
    spoken: '디코'
  })
  /** A kill card that waits, with a clock the test moves. */
  const cardSetup = (over: Partial<Deps> = {}) => {
    const now = { t: 0 }
    const k = killSetup()
    const orch = new Orchestrator({ ...k.deps, now: () => now.t, ...over })
    return { ...k, orch, now }
  }

  test('quiet run shows and logs like a rule command', async () => {
    const { orch, presented, deps, learning } = learnSetup([], { launchApp: launcher() })
    expect(await orch.runQuiet(launch, '디스코드 켜줘')).toBe('done')
    expect(deps.launchApp).toHaveBeenCalledWith('Discord')
    expect(presented).toEqual([bubble('Discord 켰어요')])
    expect(learning.record).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'session', by: 'rule', kind: 'launchApp', result: 'ok', text: '디스코드 켜줘' })
    )
    expect(orch.lastLogged?.by).toBe('rule')
  })

  test('onShow comes right before its own result, and never for a miss', async () => {
    const { orch, presented } = learnSetup([], { launchApp: launcher() })
    const at: number[] = []
    const onShow = (): void => void at.push(presented.length)
    await orch.runQuiet({ kind: 'launchApp', app: '문' }, '문 열어 줘', undefined, onShow)
    expect(at).toEqual([])
    await orch.runQuiet(launch, '디스코드 켜줘', undefined, onShow)
    await orch.runQuiet({ kind: 'showRoutines' }, '루틴 보여줘', undefined, onShow)
    expect(at).toEqual([0, 1])
    expect(presented).toHaveLength(2)
  })

  test('quiet miss shows nothing and keeps the card', async () => {
    const k = confirmKill()
    const { orch, presented, deps, learning, interpret } = learnSetup([], { launchApp: launcher(), killPort: k.killPort })
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 8081 })
    await orch.handleTranscript('8081 날려')
    const card = orch.waitingCard
    const before = orch.lastLogged
    expect(card).not.toBeNull()
    // a card waits: refused before any tool
    expect(await orch.runQuiet({ kind: 'launchApp', app: '문' }, '문 열어 줘')).toBe('miss')
    expect(deps.launchApp).not.toHaveBeenCalled()
    expect(orch.waitingCard).toBe(card)
    // no card: the tool misses, nothing shows
    await orch.handleAction('no')
    presented.length = 0
    learning.record.mockClear()
    expect(await orch.runQuiet({ kind: 'launchApp', app: '문' }, '문 열어 줘')).toBe('miss')
    expect(deps.launchApp).toHaveBeenCalledWith('문')
    expect(presented).toEqual([])
    expect(learning.record).not.toHaveBeenCalled()
    expect(learning.candidates).not.toHaveBeenCalled()
    expect(interpret).not.toHaveBeenCalled()
    expect(orch.lastLogged).toEqual(before) // the kill card's line, not a new one
  })

  test('quiet run whose result comes after a card came up waits for the card', async () => {
    let orchRef: Orchestrator | null = null
    const k = confirmKill()
    const launchApp = vi.fn(async (): Promise<ToolOutcome> => {
      // a card comes up while the tool runs
      orchRef!['pending'] = { action: { prompt: k.prompt, run: k.run }, at: 0 }
      return { present: bubble('Discord 켰어요'), ok: true }
    })
    const s = learnSetup([], { launchApp })
    orchRef = s.orch
    const onShow = vi.fn()
    expect(await s.orch.runQuiet(launch, '디스코드 켜줘', undefined, onShow)).toBe('done')
    expect(s.presented).toEqual([]) // the result waits, the card stays
    expect(onShow).not.toHaveBeenCalled()
    expect(s.orch.waitingCard).not.toBeNull()
  })

  test('quiet launch falls back to the site of the same name', async () => {
    const { orch, presented, deps, learning } = learnSetup([], { launchApp: launcher() })
    expect(await orch.runQuiet({ kind: 'launchApp', app: '유튜브' }, '유튜브 켜줘')).toBe('done')
    expect(deps.openUrl).toHaveBeenCalledWith('https://www.youtube.com')
    expect(presented).toEqual([bubble('유튜브 열었어요')])
    expect(learning.record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'openSite', source: 'session', by: 'rule' }))
  })

  test('quiet run refuses a kind that is not immediate', async () => {
    const { orch, presented, deps } = learnSetup()
    expect(await orch.runQuiet({ kind: 'killPort', port: 3000 }, '3000 날려')).toBe('miss')
    expect(await orch.runQuiet({ kind: 'startServer' }, '서버 켜줘')).toBe('miss')
    expect(deps.killPort).not.toHaveBeenCalled()
    expect(deps.servers.start).not.toHaveBeenCalled()
    expect(deps.resolveProject).not.toHaveBeenCalled()
    expect(presented).toEqual([])
  })

  test('quiet run does nothing while a card waits', async () => {
    const { orch, presented, deps } = killSetup()
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    await orch.handleTranscript('3000 죽여')
    presented.length = 0
    expect(await orch.runQuiet({ kind: 'checkPort', port: 5173 }, '5173 확인')).toBe('miss')
    expect(deps.checkPort).not.toHaveBeenCalled()
    expect(presented).toEqual([])
    expect(orch.waitingCard).not.toBeNull()
  })

  test('a quiet run leaves an early run of another sentence alone', async () => {
    const { orch, deps } = setup()
    await orch.runEarly({ kind: 'launchApp', app: 'Discord' }, 'wake', '디스코드 켜줘')
    expect(await orch.runQuiet({ kind: 'checkPort', port: 3000 }, '3000 확인')).toBe('done')
    expect(await orch.runQuiet({ kind: 'launchApp', app: '문' }, '문 열어 줘')).toBe('done') // the stub finds it
    expect(orch.dropEarly()).toBe(true) // the early run is still there
    expect(deps.launchApp).toHaveBeenCalledTimes(2)
  })

  test('a learned phrase counts as used and can be corrected', async () => {
    const { orch, presented, deps, learning } = learnSetup([], { launchApp: launcher() })
    const m = learnedLaunch()
    expect(await orch.runQuiet(m.intent, '디코 띄워', m)).toBe('done')
    expect(learning.used).toHaveBeenCalledWith('app|{} 띄워')
    expect(learning.record).toHaveBeenCalledWith(expect.objectContaining({ by: 'learned', source: 'session', result: 'ok' }))
    expect(presented).toEqual([bubble('Discord 켰어요')])
    await orch.handleTranscript('아니, 크롬')
    expect(deps.launchApp).toHaveBeenLastCalledWith('크롬')
    expect(deps.learnAlias).toHaveBeenCalledWith('app', '디코', '크롬')
  })

  test('a learned phrase that misses quietly is not forgotten', async () => {
    const { orch, presented, learning } = learnSetup([], { launchApp: launcher() })
    const m: LearnedMatch = { key: 'none|디코 띄워', intent: { kind: 'launchApp', app: 'Dicsord' } }
    expect(await orch.runQuiet(m.intent, '디코 띄워', m)).toBe('miss')
    expect(learning.forget).not.toHaveBeenCalled()
    expect(learning.used).not.toHaveBeenCalled()
    expect(learning.record).not.toHaveBeenCalled()
    expect(presented).toEqual([])
  })

  test('a tool that throws is a quiet miss', async () => {
    const launchApp = vi.fn(async (): Promise<ToolOutcome> => {
      throw new Error('boom')
    })
    const { orch, presented, states } = learnSetup([], { launchApp })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await orch.runQuiet(launch, '디스코드 켜줘')).toBe('miss')
    expect(JSON.stringify(err.mock.calls)).not.toContain('boom')
    err.mockRestore()
    expect(presented).toEqual([])
    expect(states.at(-1)).toBe('idle')
  })

  test('a confirm outcome is a silent miss', async () => {
    const k = confirmKill()
    const { orch, presented } = learnSetup([], { launchApp: vi.fn(async () => ({ confirm: { prompt: k.prompt, run: k.run } })) })
    expect(await orch.runQuiet(launch, '디스코드 켜줘')).toBe('miss')
    expect(presented).toEqual([])
    expect(orch.waitingCard).toBeNull()
  })

  test('quiet showRoutines shows the list, but not while a card waits', async () => {
    const routines = { list: () => [], add: vi.fn(), remove: vi.fn(), due: vi.fn() } as never
    const { orch, presented } = learnSetup([], { routines })
    expect(await orch.runQuiet({ kind: 'showRoutines' }, '루틴 보여줘')).toBe('done')
    expect(presented).toEqual([bubble('만든 루틴이 없어요')])
    const e = cardSetup({ routines })
    vi.mocked(e.deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    await e.orch.handleTranscript('3000 죽여')
    const n = e.presented.length
    expect(await e.orch.runQuiet({ kind: 'showRoutines' }, '루틴 보여줘')).toBe('miss')
    expect(e.presented.length).toBe(n)
  })

  test('cancelCard answers no', async () => {
    const record = vi.fn()
    const learning = { ...learnSetup().learning, record }
    const { orch, presented, run, deps } = cardSetup({ learning })
    expect(await orch.cancelCard()).toBe(false) // nothing waits
    expect(presented).toEqual([])
    vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    await orch.handleTranscript('3000 죽여')
    expect(await orch.cancelCard()).toBe(true)
    expect(run).not.toHaveBeenCalled()
    expect(presented.at(-1)).toEqual(bubble('취소했어요'))
    expect(orch.waitingCard).toBeNull()
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ result: 'cancel', source: 'session' }))
    expect(await orch.cancelCard()).toBe(false)
  })

  test('cancelCard does nothing to an expired card, and cancels a choice card', async () => {
    const e = cardSetup()
    vi.mocked(e.deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    await e.orch.handleTranscript('3000 죽여')
    const shown = e.presented.length
    e.now.t = 31_000
    expect(await e.orch.cancelCard()).toBe(false)
    expect(e.presented.length).toBe(shown)
    const c = choiceSetup()
    vi.mocked(c.deps.match).mockReturnValueOnce({ kind: 'startServer' })
    await c.orch.handleTranscript('서버 켜줘')
    expect(await c.orch.cancelCard()).toBe(true)
    expect(c.picks[0]).not.toHaveBeenCalled()
  })

  test('closePanel drops the copy button target and closes the overlay', async () => {
    const close = vi.fn()
    const { orch, presented, deps } = learnSetup([], { close })
    deps.copy = vi.fn()
    ;(orch as unknown as { lastAnswer: unknown }).lastAnswer = { copyText: 'x', urls: [], shown: bubble('x') }
    orch.closePanel()
    expect(close).toHaveBeenCalledTimes(1)
    expect(presented).toEqual([])
    await orch.handleAction('copy')
    expect(deps.copy).not.toHaveBeenCalled()
    expect(presented).toEqual([bubble('복사할 게 없어요')])
  })

  test('closePanel leaves a waiting card, and closes once only an expired one is left', async () => {
    const close = vi.fn()
    const e = cardSetup({ close })
    vi.mocked(e.deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
    await e.orch.handleTranscript('3000 죽여')
    e.orch.closePanel()
    expect(close).not.toHaveBeenCalled()
    expect(e.orch.waitingCard).not.toBeNull()
    e.now.t = 31_000
    e.orch.closePanel()
    expect(close).toHaveBeenCalledTimes(1)
    await e.orch.handleAction('yes')
    expect(e.presented.at(-1)).toEqual(bubble('확인할 게 없어요'))
    expect(e.run).not.toHaveBeenCalled()
  })

  test('closePanel lets a deferred notice show later', () => {
    const scheduled: (() => void)[] = []
    const close = vi.fn()
    const { orch, presented } = learnSetup([], { close, schedule: (fn) => scheduled.push(fn) })
    ;(orch as unknown as { deferred: Presentation }).deferred = bubble('나중에')
    orch.closePanel()
    expect(presented).toEqual([])
    scheduled.forEach((f) => f())
    expect(presented).toEqual([bubble('나중에')])
  })
})

// ── Where a presentation comes from (stage 3.6 ③) ──

function metaSetup() {
  const s = deferSetup()
  const metas: { p: Presentation; meta: PresentMeta }[] = []
  let t = 0
  const timers: (() => void)[] = []
  const orch = new Orchestrator({
    ...s.deps,
    now: () => t,
    schedule: (fn) => void timers.push(fn),
    present: (p, meta) => metas.push({ p, meta })
  })
  return { ...s, orch, metas, flush: () => timers.splice(0).forEach((f) => f()), advance: (ms: number) => (t += ms) }
}

test('a reply and a notice are told apart', () => {
  const { orch, metas } = metaSetup()
  orch.notify(bubble('a'))
  orch.notifyWhenFree(bubble('b'), { priority: true })
  orch.notifyWhenFree(bubble('c'))
  expect(metas.map((x) => x.meta)).toEqual([{ from: 'reply' }, { from: 'notice', priority: true }, { from: 'notice' }])
})

test('a deferred notice keeps its meta', async () => {
  const { orch, metas, deps, flush, advance } = metaSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  orch.notifyWhenFree(bubble('타이머'), { priority: true })
  advance(30_000)
  flush()
  expect(metas.at(-1)).toEqual({ p: bubble('타이머'), meta: { from: 'notice', priority: true } })
})

test('progress is shown without dropping the waiting confirm', async () => {
  const { orch, metas, deps, run } = metaSetup()
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'killPort', port: 3000 })
  await orch.handleTranscript('3000 포트 꺼줘')
  orch.progress({ kind: 'progress', id: 'agent', title: 't' })
  expect(metas.at(-1)).toEqual({ p: { kind: 'progress', id: 'agent', title: 't' }, meta: { from: 'notice' } })
  await orch.handleAction('yes')
  expect(run).toHaveBeenCalledTimes(1)
})

test('the cancel button of a progress card stops the delegated work', async () => {
  const cancel = vi.fn((): ToolOutcome => ({ present: bubble('그만뒀어요') }))
  const { orch, presented } = setup({ agent: { cancel, delegate: vi.fn(), status: vi.fn(), act: vi.fn() } })
  await orch.handleAction('agentCancel')
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([bubble('그만뒀어요')])
})

// ── The sheet by voice (stage 3.6 ③) ──

function uiSetup(intent: Intent) {
  const ui = {
    closeSheet: vi.fn(() => true),
    newChat: vi.fn(),
    copyText: vi.fn((which: string): string | null => `${which} 글`),
    font: vi.fn((step: number) => 14 + step)
  }
  const s = setup({ match: vi.fn(() => intent), ui })
  return { ...s, ui }
}

test('closes the sheet on 됐어 when nothing waits for an answer', async () => {
  const { orch, ui, presented } = uiSetup({ kind: 'confirm', yes: false })
  await orch.handleTranscript('됐어')
  expect(ui.closeSheet).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([])
  ui.closeSheet.mockReturnValueOnce(false)
  await orch.handleTranscript('됐어')
  expect(presented).toEqual([bubble('확인할 게 없어요')])
})

test('"아니" does not close the sheet', async () => {
  const { orch, ui } = uiSetup({ kind: 'confirm', yes: false })
  await orch.handleTranscript('아니')
  expect(ui.closeSheet).not.toHaveBeenCalled()
})

test('answers the confirm on 됐어 when one waits', async () => {
  const { orch, ui, presented, deps } = uiSetup({ kind: 'killPort', port: 3000 })
  const prompt: Presentation = { kind: 'card', title: '끌까요?', rows: [] }
  const run = vi.fn()
  deps.killPort = vi.fn(async (): Promise<ToolOutcome> => ({ confirm: { prompt, run } }))
  await orch.handleTranscript('3000 포트 꺼줘')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'confirm', yes: false })
  await orch.handleTranscript('됐어')
  expect(ui.closeSheet).not.toHaveBeenCalled()
  expect(presented.at(-1)).toEqual(bubble('취소했어요'))
})

test('copies the last answer or code to the clipboard', async () => {
  const { orch, ui, presented, deps } = uiSetup({ kind: 'ui', op: 'copyAnswer' })
  await orch.handleTranscript('복사해줘')
  expect(deps.copy).toHaveBeenLastCalledWith('answer 글')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'ui', op: 'copyCode' })
  await orch.handleTranscript('코드 복사해줘')
  expect(deps.copy).toHaveBeenLastCalledWith('code 글')
  expect(presented).toEqual([bubble('복사했어요'), bubble('복사했어요')])
  ui.copyText.mockReturnValueOnce(null)
  await orch.handleTranscript('복사해줘')
  expect(presented.at(-1)).toEqual(bubble('복사할 게 없어요'))
  expect(deps.copy).toHaveBeenCalledTimes(2)
})

test('"복사해줘" takes the answer on screen first (a sum, an AI answer)', async () => {
  const { orch, deps } = uiSetup({ kind: 'calc', expr: '16 × 5', value: 80 })
  await orch.handleTranscript('16 곱하기 5는?')
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'ui', op: 'copyAnswer' })
  await orch.handleTranscript('복사해줘')
  expect(deps.copy).toHaveBeenLastCalledWith('80')
})

test('changes the font size and says it', async () => {
  const { orch, ui, presented, deps } = uiSetup({ kind: 'ui', op: 'fontBigger' })
  await orch.handleTranscript('글자 크게 해줘')
  expect(ui.font).toHaveBeenLastCalledWith(2)
  expect(presented).toEqual([bubble('글자 크기 16')])
  vi.mocked(deps.match).mockReturnValueOnce({ kind: 'ui', op: 'fontSmaller' })
  await orch.handleTranscript('글자 작게 해줘')
  expect(ui.font).toHaveBeenLastCalledWith(-2)
})

test('a new chat empties the sheet', async () => {
  const { orch, ui, presented } = uiSetup({ kind: 'ui', op: 'newChat' })
  await orch.handleTranscript('새 대화')
  expect(ui.newChat).toHaveBeenCalledTimes(1)
  expect(presented).toEqual([bubble('새로 시작해요')])
})
