import { describe, expect, test } from 'vitest'
import {
  AGENT_TIMEOUT_MS,
  AgentRunner,
  buildArgs,
  buildEnv,
  systemPrompt,
  type AgentChild,
  type AgentResult
} from '../../src/main/agent/agentRunner'
import { callKey } from '../../src/main/agent/agentPolicy'
import type { ActionEntry } from '../../src/main/safety/actionLog'

const HOME = 'C:\\Users\\u'
const ROOT = 'C:\\Users\\u\\AppData\\Roaming\\Haru\\agent'
const WORK = `${ROOT}\\20261207-100000`

type FakeChild = AgentChild & {
  out(l: string): void
  err(l: string): void
  exit(code: number | null, error?: string): void
  written: string[]
  ended: boolean
}

function fakeChild(pid = 4321): FakeChild {
  const lines: ((l: string, s: 'out' | 'err') => void)[] = []
  const exits: ((c: number | null, e?: string) => void)[] = []
  const c: FakeChild = {
    pid,
    written: [],
    ended: false,
    write: (s) => void c.written.push(s),
    end: () => void (c.ended = true),
    onLine: (cb) => void lines.push(cb),
    onExit: (cb) => void exits.push(cb),
    out: (l) => lines.forEach((cb) => cb(l, 'out')),
    err: (l) => lines.forEach((cb) => cb(l, 'err')),
    exit: (code, e) => exits.forEach((cb) => cb(code, e))
  }
  return c
}

const init = (id = 'sess-1') => JSON.stringify({ type: 'system', subtype: 'init', session_id: id })
const tool = (name: string) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } })
const result = (text: string, ok = true, id = 'sess-1') =>
  JSON.stringify({ type: 'result', subtype: 'success', is_error: !ok, result: text, session_id: id, total_cost_usd: 0.12 })

function setup(opts: { claude?: string | null; files?: string[]; port?: () => number | null } = {}) {
  const spawned: { file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; child: FakeChild }[] = []
  const execs: string[][] = []
  const timers: { fn: () => void; ms: number; id: number; cleared: boolean }[] = []
  const done: { r: AgentResult; task: string }[] = []
  const logged: Omit<ActionEntry, 'at'>[] = []
  const made: string[] = []
  let clock = new Date(2026, 11, 7, 10, 0, 0)
  const runner = new AgentRunner({
    claudePath: () => (opts.claude === undefined ? 'C:\\claude.exe' : opts.claude),
    spawn: (file, args, o) => {
      const child = fakeChild()
      spawned.push({ file, args, cwd: o.cwd, env: o.env, child })
      return child
    },
    exec: async (file, args) => {
      execs.push([file, ...args])
      return { stdout: '', stderr: '', code: 0 }
    },
    now: () => clock,
    setTimer: (fn, ms) => {
      const t = { fn, ms, id: timers.length + 1, cleared: false }
      timers.push(t)
      return t.id
    },
    clearTimer: (id) => {
      const t = timers.find((x) => x.id === id)
      if (t) t.cleared = true
    },
    home: HOME,
    agentRoot: ROOT,
    hookPort: opts.port ?? (() => 47615),
    env: { PATH: 'C:\\bin', USERPROFILE: HOME, ANTHROPIC_API_KEY: 'sk-x' },
    mkdir: (d) => void made.push(d),
    listFiles: async () => opts.files ?? [`${WORK}\\표.md`],
    log: { record: (e) => void logged.push(e) },
    onDone: (r, task) => void done.push({ r, task })
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  const token = (i = spawned.length - 1) => {
    const settings = JSON.parse(spawned[i].args[spawned[i].args.indexOf('--settings') + 1])
    return settings.hooks.PreToolUse[0].hooks[0].headers['x-haru-agent-token'] as string
  }
  const hook = (toolName: string, input: Record<string, unknown>, tok = token(), session = 'sess-1') =>
    runner.handleHook({ session_id: session, tool_name: toolName, tool_input: input }, tok) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string }
    }
  return {
    runner, spawned, execs, timers, done, logged, made, flush, hook, token,
    tick: (ms: number) => (clock = new Date(clock.getTime() + ms))
  }
}

describe('buildArgs / buildEnv', () => {
  test('the flags from Task 1 and never a permission bypass', () => {
    const args = buildArgs({
      addDirs: ['D:\\photos'],
      settings: { a: 1 },
      systemPrompt: '하루의 비서',
      resumeId: 'sess-9'
    })
    const joined = args.join(' ')
    expect(args).toContain('-p')
    expect(joined).toContain('--model sonnet')
    expect(joined).toContain('--output-format stream-json')
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('')
    expect(args).toContain('--strict-mcp-config')
    expect(args).toContain('--no-chrome')
    expect(joined).toContain('--permission-mode dontAsk')
    expect(joined).toContain('--add-dir D:\\photos')
    expect(args[args.indexOf('--append-system-prompt') + 1]).toBe('하루의 비서')
    expect(args[args.indexOf('--settings') + 1]).toBe('{"a":1}')
    expect(joined).toContain('--resume sess-9')
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,Write,Edit,WebSearch,WebFetch,Bash,PowerShell')
    expect(args.some((a) => /dangerous|bypass/i.test(a))).toBe(false)
    expect(buildArgs({ addDirs: [], settings: {}, systemPrompt: 'x' })).not.toContain('--resume')
  })

  test('no API key or Claude Code session variables reach the agent', () => {
    const env = buildEnv({
      PATH: 'C:\\bin',
      USERPROFILE: HOME,
      ANTHROPIC_API_KEY: 'sk',
      anthropic_auth_token: 't',
      ANTHROPIC_BASE_URL: 'http://x',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_SSE_PORT: '1'
    })
    expect(env).toEqual({ PATH: 'C:\\bin', USERPROFILE: HOME })
  })
})

describe('AgentRunner', () => {
  test('a run: init → tool → result → one result card with the files', async () => {
    const t = setup()
    expect(t.runner.start('표 만들기', ['D:\\photos'])).toBe('started')
    expect(t.made).toEqual([WORK])
    const s = t.spawned[0]
    expect(s.file).toBe('C:\\claude.exe')
    expect(s.cwd).toBe(WORK)
    expect(s.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(s.args.join(' ')).toContain('--add-dir D:\\photos')
    const settings = JSON.parse(s.args[s.args.indexOf('--settings') + 1])
    expect(settings.hooks.PreToolUse[0].hooks[0].url).toBe('http://127.0.0.1:47615/agent/pretool')
    expect(settings.permissions.allow).toBeUndefined()
    expect(settings.permissions.deny).toContain('Read(~/.*/**)')
    // hidden and secret-named files anywhere: Grep results are filtered by these too (live check B)
    for (const rule of [
      'Read(**/.*)', 'Read(**/.*/**)', 'Read(**/*secret*)', 'Read(**/*token*)', 'Read(**/*passw*)',
      'Read(**/*credential*)', 'Read(**/*api_key*)', 'Read(**/*api-key*)', 'Read(**/*apikey*)',
      'Read(**/*.pem)', 'Read(**/*.key)', 'Read(**/*.pfx)', 'Read(**/id_rsa*)', 'Read(**/id_ed25519*)'
    ]) {
      expect(settings.permissions.deny).toContain(rule)
    }
    expect(s.child.written.join('')).toContain('표 만들기')
    expect(s.child.ended).toBe(true)

    expect(t.runner.status()).toMatchObject({ task: '표 만들기', doing: '시작하는 중' })
    s.child.out(init())
    s.child.out(tool('WebSearch'))
    expect(t.runner.status()?.doing).toBe('웹에서 찾는 중')
    s.child.out(tool('Read'))
    expect(t.runner.status()?.doing).toBe('파일 읽는 중')
    s.child.out(tool('Write'))
    expect(t.runner.status()?.doing).toBe('파일 만드는 중')
    s.child.out(tool('PowerShell'))
    expect(t.runner.status()?.doing).toBe('명령 실행 중')
    expect(t.runner.start('또', [])).toEqual({ busy: '표 만들기' })
    s.child.out('garbage line')
    s.child.out(result('표를 만들었어요'))
    s.child.exit(0)
    await t.flush()
    expect(t.done).toHaveLength(1)
    expect(t.done[0].task).toBe('표 만들기')
    expect(t.done[0].r).toMatchObject({
      status: 'done',
      summary: '표를 만들었어요',
      files: [`${WORK}\\표.md`],
      skipped: [],
      blocked: [],
      sessionId: 'sess-1',
      costUsd: 0.12,
      workDir: WORK
    })
    expect(t.runner.status()).toBeNull()
    // the 15-minute timer was cleared
    expect(t.timers.every((x) => x.cleared)).toBe(true)
  })

  test('no claude → noClaude, nothing spawned', () => {
    const t = setup({ claude: null })
    expect(t.runner.start('x', [])).toBe('noClaude')
    expect(t.spawned).toHaveLength(0)
  })

  test('spawn fails with ENOENT → noClaude error card', async () => {
    const t = setup()
    t.runner.start('x', [])
    t.spawned[0].child.exit(null, 'ENOENT')
    await t.flush()
    expect(t.done[0].r).toMatchObject({ status: 'failed', error: 'noClaude' })
  })

  test('15 minutes → kills the process tree, timeout', async () => {
    const t = setup()
    t.runner.start('긴 일', [])
    const timer = t.timers.find((x) => x.ms === AGENT_TIMEOUT_MS)!
    expect(timer).toBeDefined()
    timer.fn()
    await t.flush()
    expect(t.execs).toContainEqual(['taskkill', '/T', '/F', '/PID', '4321'])
    t.spawned[0].child.exit(1)
    await t.flush()
    expect(t.done).toHaveLength(1)
    expect(t.done[0].r.status).toBe('timeout')
  })

  test('a killed process that never reports its exit still ends with one card', async () => {
    const t = setup()
    t.runner.start('긴 일', [])
    t.timers.find((x) => x.ms === AGENT_TIMEOUT_MS)!.fn()
    await t.flush()
    t.timers.filter((x) => !x.cleared && x.ms !== AGENT_TIMEOUT_MS).forEach((x) => x.fn())
    await t.flush()
    t.spawned[0].child.exit(1) // late exit: ignored
    await t.flush()
    expect(t.done).toHaveLength(1)
    expect(t.done[0].r.status).toBe('timeout')
  })

  test('cancel → cancelled', async () => {
    const t = setup()
    expect(t.runner.cancel()).toBe(false)
    t.runner.start('x', [])
    expect(t.runner.cancel()).toBe(true)
    await t.flush()
    expect(t.execs).toContainEqual(['taskkill', '/T', '/F', '/PID', '4321'])
    t.spawned[0].child.exit(1)
    await t.flush()
    expect(t.done[0].r.status).toBe('cancelled')
  })

  test('ends without a result → failed/other with the first stderr line', async () => {
    const t = setup()
    t.runner.start('x', [])
    t.spawned[0].child.err('Error: something broke')
    t.spawned[0].child.err('  at line 2')
    t.spawned[0].child.exit(1)
    await t.flush()
    expect(t.done[0].r).toMatchObject({ status: 'failed', error: 'other', errorText: 'Error: something broke' })
  })

  test('error kinds: login, limit', async () => {
    const a = setup()
    a.runner.start('x', [])
    a.spawned[0].child.out(result('Not logged in · Please run /login', false))
    a.spawned[0].child.exit(1)
    await a.flush()
    expect(a.done[0].r).toMatchObject({ status: 'failed', error: 'login' })

    const b = setup()
    b.runner.start('x', [])
    b.spawned[0].child.out(result("Claude AI usage limit reached|1796636400", false))
    b.spawned[0].child.exit(1)
    await b.flush()
    expect(b.done[0].r).toMatchObject({ status: 'failed', error: 'limit' })

    const c = setup()
    c.runner.start('x', [])
    c.spawned[0].child.err('Invalid API key · Please run /login')
    c.spawned[0].child.exit(1)
    await c.flush()
    expect(c.done[0].r).toMatchObject({ status: 'failed', error: 'login' })
  })

  test('handleHook judges calls of this run only, collects what it refused, logs changes', async () => {
    const t = setup()
    t.runner.start('정리', [])
    t.spawned[0].child.out(init())
    expect(t.hook('Read', { file_path: `${HOME}\\Documents\\a.txt` }).hookSpecificOutput.permissionDecision).toBe('allow')
    expect(t.hook('Write', { file_path: `${WORK}\\a.md`, content: 'x' }).hookSpecificOutput.permissionDecision).toBe('allow')
    const move = t.hook('PowerShell', { command: 'Move-Item a.jpg b\\', description: 'move' })
    expect(move.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(move.hookSpecificOutput.permissionDecisionReason).toContain('확인')
    t.hook('PowerShell', { command: 'Move-Item a.jpg b\\' }) // the same call again: one entry
    t.hook('PowerShell', { command: 'Remove-Item a.txt' })
    // wrong token or another session: refused, nothing collected
    expect(t.hook('PowerShell', { command: 'Move-Item x y' }, 'bad').hookSpecificOutput.permissionDecision).toBe('deny')
    expect(t.hook('PowerShell', { command: 'Move-Item x y' }, t.token(), 'other').hookSpecificOutput.permissionDecision).toBe('deny')
    t.spawned[0].child.out(result('일부만 했어요'))
    t.spawned[0].child.exit(0)
    await t.flush()
    const r = t.done[0].r
    expect(r.skipped).toEqual([
      {
        key: callKey({ tool: 'PowerShell', input: { command: 'Move-Item a.jpg b\\' } }),
        label: '파일 바꾸기: Move-Item a.jpg b\\',
        detail: 'Move-Item a.jpg b\\'
      }
    ])
    expect(r.blocked).toEqual(['휴지통을 거치지 않는 지우기: Remove-Item a.txt'])
    // reads are not logged; writes, commands and refusals are
    expect(t.logged.map((e) => [e.by, e.command, e.class, e.result])).toEqual([
      ['agent', `Write: ${WORK}\\a.md`, 'ask', 'ok'],
      ['agent', 'PowerShell: Move-Item a.jpg b\\', 'ask', 'blocked'],
      ['agent', 'PowerShell: Move-Item a.jpg b\\', 'ask', 'blocked'],
      ['agent', 'PowerShell: Remove-Item a.txt', 'block', 'blocked']
    ])
    // no run: everything refused
    expect(t.hook('Read', { file_path: `${HOME}\\a.txt` }).hookSpecificOutput.permissionDecision).toBe('deny')
  })

  test('a failing log does not stop the judging', () => {
    const t = setup()
    t.runner.start('x', [])
    ;(t.runner as unknown as { opts: { log: { record: () => void } } }).opts.log.record = () => {
      throw new Error('disk full')
    }
    expect(t.hook('Write', { file_path: `${WORK}\\a.md`, content: 'x' }).hookSpecificOutput.permissionDecision).toBe('allow')
  })

  test('resume: same session, only the approved calls pass, at most 3 times', async () => {
    const t = setup()
    t.runner.start('정리', [])
    t.spawned[0].child.out(init())
    t.hook('PowerShell', { command: 'Move-Item a.jpg b\\' })
    t.spawned[0].child.out(result('옮기기는 확인이 필요해요'))
    t.spawned[0].child.exit(0)
    await t.flush()
    const keys = t.done[0].r.skipped.map((s) => s.key)

    expect(t.runner.resume(keys)).toBe('started')
    const s = t.spawned[1]
    expect(s.args.join(' ')).toContain('--resume sess-1')
    expect(s.cwd).toBe(WORK)
    expect(s.child.written.join('')).toContain('Move-Item a.jpg b\\')
    expect(t.runner.resume(keys)).toBe('busy')
    expect(t.runner.status()?.task).toBe('정리')
    s.child.out(init())
    expect(t.hook('PowerShell', { command: 'Move-Item a.jpg b\\' }).hookSpecificOutput.permissionDecision).toBe('allow')
    expect(t.hook('PowerShell', { command: 'Move-Item a.jpg c\\' }).hookSpecificOutput.permissionDecision).toBe('deny')
    s.child.out(result('옮겼어요'))
    s.child.exit(0)
    await t.flush()
    expect(t.done[1].r.skipped.map((x) => x.detail)).toEqual(['Move-Item a.jpg c\\'])
    expect(t.logged.at(-2)).toMatchObject({ command: 'PowerShell: Move-Item a.jpg b\\', class: 'ask', result: 'ok' })

    // a key the last run was not refused allows nothing: no run is spent on it (final review)
    const n = t.spawned.length
    expect(t.runner.resume(keys)).toBe('none')
    expect(t.spawned.length).toBe(n)

    for (let i = 0; i < 2; i++) {
      expect(t.runner.resume(t.done.at(-1)!.r.skipped.map((x) => x.key))).toBe('started')
      const c = t.spawned.at(-1)!.child
      c.out(init())
      t.hook('PowerShell', { command: `Move-Item a.jpg d${i}\\` })
      c.exit(0)
      await t.flush()
    }
    expect(t.runner.resume(t.done.at(-1)!.r.skipped.map((x) => x.key))).toBe('tooMany')
  })

  test('start refuses without a hook port (judge server not up)', () => {
    let port: number | null = null
    const t = setup({ port: () => port })
    expect(t.runner.start('x', [])).toBe('noHook')
    expect(t.spawned).toHaveLength(0)
    expect(t.made).toHaveLength(0)
    expect(t.runner.status()).toBeNull()
    port = 47616
    expect(t.runner.start('x', [])).toBe('started')
    const settings = JSON.parse(t.spawned[0].args[t.spawned[0].args.indexOf('--settings') + 1])
    expect(settings.hooks.PreToolUse[0].hooks[0].url).toBe('http://127.0.0.1:47616/agent/pretool')
  })

  test('resume refuses without a hook port', async () => {
    let port: number | null = 47615
    const t = setup({ port: () => port })
    t.runner.start('정리', [])
    t.spawned[0].child.out(init())
    t.hook('PowerShell', { command: 'Move-Item a.jpg b\\' })
    t.spawned[0].child.exit(0)
    await t.flush()
    port = null
    expect(t.runner.resume(t.done[0].r.skipped.map((s) => s.key))).toBe('noHook')
    expect(t.spawned).toHaveLength(1)
  })

  test('systemPrompt names the shell (live check D: New-Item -LiteralPath is not in 5.1)', () => {
    const p = systemPrompt(WORK)
    expect(p).toContain('Windows PowerShell 5.1')
    expect(p).toContain('파일을 바꾸는 명령은 한 번에 하나씩')
    // the Read deny rules also refuse writing such a name (live: 'PASSWORD_검색_보고서.md' was refused)
    expect(p).toContain('새 파일 이름에는 password·token·secret·key 같은 말을 넣지 않는다')
  })

  test('resume prompt lets the agent check and fix once', async () => {
    const t = setup()
    t.runner.start('정리', [])
    t.spawned[0].child.out(init())
    t.hook('PowerShell', { command: 'Move-Item a.jpg b\\' })
    t.spawned[0].child.exit(0)
    await t.flush()
    expect(t.runner.resume(t.done[0].r.skipped.map((s) => s.key))).toBe('started')
    const prompt = t.spawned[1].child.written.join('')
    expect(prompt).toContain('먼저 허락한 명령을 정확히 그대로 실행')
    expect(prompt).toContain('결과를 확인')
    expect(prompt).toContain('고치거나 마저 하는 명령은 한 번씩만 시도')
    expect(prompt).not.toContain('그 일만')
  })

  test('resume with nothing to resume', () => {
    const t = setup()
    expect(t.runner.resume(['k'])).toBe('none')
  })

  test('dispose kills a running agent without a card', async () => {
    const t = setup()
    t.runner.start('x', [])
    t.runner.dispose()
    await t.flush()
    expect(t.execs).toContainEqual(['taskkill', '/T', '/F', '/PID', '4321'])
    t.spawned[0].child.exit(1)
    await t.flush()
    expect(t.done).toHaveLength(0)
  })
})
