import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { CachedTools, IntegrationSpec } from '../../src/main/integrations/config'
import type { CallResult as ConnResult, McpConnection } from '../../src/main/integrations/mcpConnection'
import {
  CRASH_LIMIT,
  IntegrationManager,
  START_WAIT_MS,
  type CachedToolsMap
} from '../../src/main/integrations/manager'
import type { Exec } from '../../src/main/shell'

const SECRET = 'sk-test-SECRET'

const base = { words: ['x'], readOnlyTools: [], enabled: true }
const notes: IntegrationSpec = {
  ...base,
  name: 'notes',
  label: '노트',
  kind: 'stdio',
  command: 'npx',
  args: ['notes-server'],
  env: {}
}
const linear: IntegrationSpec = {
  ...base,
  name: 'linear',
  label: '리니어',
  kind: 'http',
  url: 'https://mcp.example.com/mcp',
  headers: { Authorization: 'Bearer {key}' }
}

const tool = (name: string): CachedTools['tools'][number] => ({
  name,
  description: name,
  inputSchema: { type: 'object' }
})

type FakeConn = McpConnection & { closed: boolean; calls: string[] }

function fakeConn(opts: { pid?: number; tools?: string[]; result?: ConnResult } = {}): FakeConn {
  const c: FakeConn = {
    pid: opts.pid,
    closed: false,
    calls: [],
    listTools: async () => (opts.tools ?? ['get_weather', 'create_note']).map(tool),
    call: async (t) => {
      c.calls.push(t)
      return opts.result ?? { ok: true, text: `ran ${t}` }
    },
    close: async () => {
      c.closed = true
    }
  }
  return c
}

function setup(o: {
  specs?: IntegrationSpec[]
  keys?: Record<string, string>
  connect?: (spec: IntegrationSpec, onSpawn: (pid: number) => void) => Promise<McpConnection>
  memory?: CachedToolsMap
}) {
  let t = 1_000_000
  let mem: CachedToolsMap = o.memory ?? {}
  const logged: string[] = []
  const execs: string[][] = []
  const connected: IntegrationSpec[] = []
  const exec: Exec = async (file, args) => {
    execs.push([file, ...args])
    return { stdout: '', stderr: '', code: 0 }
  }
  const m = new IntegrationManager({
    specs: () => o.specs ?? [notes],
    problems: () => [{ name: 'bad', reason: '이름은 영문 소문자·숫자·-로 1~20자여야 해요' }],
    keys: { get: (n) => o.keys?.[n] ?? null },
    connect: async (spec, onSpawn) => {
      connected.push(spec)
      return (o.connect ?? (async () => fakeConn()))(spec, onSpawn)
    },
    memory: {
      get: () => mem,
      set: (next) => {
        mem = next
      }
    },
    now: () => t,
    exec,
    log: (l) => logged.push(l)
  })
  return {
    m,
    logged,
    execs,
    connected,
    mem: () => mem,
    advance: (ms: number) => {
      t += ms
    },
    now: () => t
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('IntegrationManager', () => {
  test('startAll caches the raw tool list and available() returns it', async () => {
    const s = setup({ connect: async () => fakeConn({ tools: ['a', 'b', 'c'] }) })
    await s.m.startAll()
    expect(s.mem().notes.tools.map((x) => x.name)).toEqual(['a', 'b', 'c'])
    expect(s.mem().notes.fetchedAt).toBe(s.now())
    expect(s.m.available()).toEqual([{ spec: notes, tools: s.mem().notes.tools }])
    expect(s.m.statusLines()).toContain('노트: 켜짐, 도구 3개')
  })

  test('available() uses the cached list before any server is up', () => {
    const s = setup({ memory: { notes: { fetchedAt: 1, tools: [tool('a')] } } })
    expect(s.m.available()).toEqual([{ spec: notes, tools: [tool('a')] }])
  })

  test('a keyed integration without a key is not available and says so', async () => {
    const s = setup({
      specs: [notes, linear],
      memory: { linear: { fetchedAt: 1, tools: [tool('a')] } }
    })
    await s.m.startAll()
    expect(s.connected.map((x) => x.name)).toEqual(['notes'])
    expect(s.m.available().map((a) => a.spec.name)).toEqual(['notes'])
    expect(s.m.statusLines()).toContain('리니어: 키가 없어요')
    expect(s.m.statusLines()).toContain('bad: 이름은 영문 소문자·숫자·-로 1~20자여야 해요')
    const r = await s.m.call('linear', 'a', {}, () => {})
    expect(r.ok).toBe(false)
  })

  test('the key is filled into the spec handed to connect', async () => {
    const s = setup({ specs: [linear], keys: { linear: SECRET } })
    await s.m.startAll()
    expect(s.connected[0]).toMatchObject({ headers: { Authorization: `Bearer ${SECRET}` } })
  })

  test('a disabled integration is neither started nor available', async () => {
    const off = { ...notes, enabled: false }
    const s = setup({ specs: [off], memory: { notes: { fetchedAt: 1, tools: [tool('a')] } } })
    await s.m.startAll()
    expect(s.connected).toEqual([])
    expect(s.m.available()).toEqual([])
    expect((await s.m.call('notes', 'a', {}, () => {})).ok).toBe(false)
  })

  test(`${CRASH_LIMIT} failed starts within 10 minutes put it to rest`, async () => {
    const s = setup({
      connect: async () => {
        throw new Error('spawn failed')
      },
      memory: { notes: { fetchedAt: 1, tools: [tool('a')] } }
    })
    for (let i = 0; i < CRASH_LIMIT; i++) {
      const r = await s.m.call('notes', 'a', {}, () => {})
      expect(r).toMatchObject({ ok: false, reason: 'failed' })
      s.advance(60_000)
    }
    const fourth = await s.m.call('notes', 'a', {}, () => {})
    expect(fourth).toEqual({
      ok: false,
      reason: 'resting',
      message: '노트 연동이 쉬는 중이에요. 트레이에서 다시 켤 수 있어요'
    })
    expect(s.connected).toHaveLength(CRASH_LIMIT)
    expect(s.m.available()).toEqual([])
    expect(s.m.statusLines()).toContain(`노트: 쉬는 중(${CRASH_LIMIT}번 죽음)`)

    await s.m.restartAll()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.m.statusLines()).not.toContain(`노트: 쉬는 중(${CRASH_LIMIT}번 죽음)`)
  })

  test('restart(name) restarts only that integration, with the current key', async () => {
    const conns: FakeConn[] = []
    const keys: Record<string, string> = { linear: 'old-key' }
    const s = setup({
      specs: [notes, linear],
      keys,
      connect: async () => {
        const c = fakeConn()
        conns.push(c)
        return c
      }
    })
    await s.m.startAll()
    expect(conns).toHaveLength(2)
    keys.linear = 'new-key'
    await s.m.restart('linear')
    expect(conns).toHaveLength(3)
    expect(conns[0].closed).toBe(false) // notes untouched
    expect(conns[1].closed).toBe(true)
    expect(s.connected[2].kind === 'http' && s.connected[2].headers.Authorization).toBe('Bearer new-key')
  })

  test('stopAll during restart(name) waiting for an in-flight start: nothing is started afterwards', async () => {
    let release!: (c: McpConnection) => void
    const late = fakeConn({ pid: 7 })
    const s = setup({
      specs: [notes],
      connect: (_spec, onSpawn) =>
        new Promise((r) => {
          onSpawn(7)
          release = r
        })
    })
    const starting = s.m.startAll()
    await vi.advanceTimersByTimeAsync(0)
    const restarting = s.m.restart('notes')
    await vi.advanceTimersByTimeAsync(0)
    await s.m.stopAll()
    release(late)
    await vi.advanceTimersByTimeAsync(0)
    await Promise.all([starting, restarting])
    expect(s.connected).toHaveLength(1) // restart did not spawn a second server
    expect(late.closed).toBe(true) // the late one was closed by the generation check
  })

  test('restart(name) wakes a resting integration and stays down without a key', async () => {
    const s = setup({
      specs: [linear],
      keys: { linear: 'k' },
      connect: async () => {
        throw new Error('spawn failed')
      }
    })
    for (let i = 0; i < CRASH_LIMIT; i++) await s.m.call('linear', 'a', {}, () => {})
    expect(s.m.statusLines().join(' | ')).toContain('쉬는 중')
    await s.m.restart('linear')
    expect(s.m.statusLines().join(' | ')).not.toContain('쉬는 중')
    expect(s.connected).toHaveLength(CRASH_LIMIT + 1)
  })

  test('failures older than 10 minutes are not counted', async () => {
    const s = setup({
      connect: async () => {
        throw new Error('spawn failed')
      }
    })
    await s.m.call('notes', 'a', {}, () => {})
    await s.m.call('notes', 'a', {}, () => {})
    s.advance(11 * 60_000)
    await s.m.call('notes', 'a', {}, () => {})
    await s.m.call('notes', 'a', {}, () => {})
    // two old ones fell out of the window: 2 in the window, still not resting
    const r = await s.m.call('notes', 'a', {}, () => {})
    expect(r).toMatchObject({ reason: 'failed' })
    expect(await s.m.call('notes', 'a', {}, () => {})).toMatchObject({ reason: 'resting' })
  })

  test('a call to a server not yet up waits once, then gives the result', async () => {
    let release!: (c: McpConnection) => void
    const conn = fakeConn()
    const s = setup({ connect: () => new Promise((r) => (release = r)) })
    const onWaiting = vi.fn()
    const p = s.m.call('notes', 'get_weather', { city: '서울' }, onWaiting)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(onWaiting).toHaveBeenCalledTimes(1)
    release(conn)
    expect(await p).toEqual({ ok: true, text: 'ran get_weather' })
    expect(onWaiting).toHaveBeenCalledTimes(1)
    // already up: no waiting the second time
    const again = vi.fn()
    await s.m.call('notes', 'create_note', {}, again)
    expect(again).not.toHaveBeenCalled()
    expect(s.connected).toHaveLength(1)
  })

  test('startAll and a call during it share one server', async () => {
    let release!: (c: McpConnection) => void
    const s = setup({ connect: () => new Promise((r) => (release = r)) })
    const all = s.m.startAll()
    const onWaiting = vi.fn()
    const p = s.m.call('notes', 'a', {}, onWaiting)
    await vi.advanceTimersByTimeAsync(0)
    release(fakeConn())
    await all
    expect(await p).toMatchObject({ ok: true })
    expect(onWaiting).toHaveBeenCalledTimes(1)
    expect(s.connected).toHaveLength(1)
  })

  test('a server that does not come up in 20 seconds is a timeout, and is killed when it does', async () => {
    let release!: (c: McpConnection) => void
    const late = fakeConn({ pid: 4242 })
    const s = setup({ connect: () => new Promise((r) => (release = r)) })
    const p = s.m.call('notes', 'a', {}, () => {})
    await vi.advanceTimersByTimeAsync(START_WAIT_MS + 1)
    expect(await p).toEqual({ ok: false, reason: 'timeout', message: '노트이(가) 답하지 않아요' })
    release(late)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.execs).toContainEqual(['taskkill', '/PID', '4242', '/T', '/F'])
    expect(late.closed).toBe(true)
  })

  test('call results map to the manager reasons', async () => {
    const s = setup({
      connect: async () => fakeConn({ result: { ok: false, error: 'timeout', message: 'slow' } })
    })
    expect(await s.m.call('notes', 'a', {}, () => {})).toEqual({
      ok: false,
      reason: 'timeout',
      message: '노트이(가) 답하지 않아요'
    })
    expect(await s.m.call('nope', 'a', {}, () => {})).toMatchObject({ ok: false, reason: 'unknown' })
  })

  test('a gone server counts as a crash and is started again on the next call', async () => {
    const first = fakeConn({ pid: 7, result: { ok: false, error: 'gone', message: 'closed' } })
    const second = fakeConn({ pid: 8 })
    const conns = [first, second]
    const s = setup({ connect: async () => conns.shift()! })
    expect(await s.m.call('notes', 'a', {}, () => {})).toMatchObject({ ok: false, reason: 'failed' })
    expect(s.execs).toContainEqual(['taskkill', '/PID', '7', '/T', '/F'])
    expect(first.closed).toBe(true)
    expect(await s.m.call('notes', 'a', {}, () => {})).toEqual({ ok: true, text: 'ran a' })
    expect(s.connected).toHaveLength(2)
  })

  test('stopAll kills each process tree; the next call starts the server again', async () => {
    const conns = [fakeConn({ pid: 11 }), fakeConn({ pid: 12 })]
    const s = setup({ connect: async () => conns.shift()! })
    await s.m.startAll()
    await s.m.stopAll()
    expect(s.execs).toEqual([['taskkill', '/PID', '11', '/T', '/F']])
    const onWaiting = vi.fn()
    expect(await s.m.call('notes', 'a', {}, onWaiting)).toMatchObject({ ok: true })
    expect(onWaiting).toHaveBeenCalledTimes(1)
    expect(s.connected).toHaveLength(2)
  })

  test('stopAll during a start closes the server once it comes up', async () => {
    let release!: (c: McpConnection) => void
    const late = fakeConn({ pid: 99 })
    const s = setup({ connect: () => new Promise((r) => (release = r)) })
    const all = s.m.startAll()
    await vi.advanceTimersByTimeAsync(0)
    await s.m.stopAll()
    release(late)
    await all
    await vi.advanceTimersByTimeAsync(0)
    expect(late.closed).toBe(true)
    expect(s.execs).toContainEqual(['taskkill', '/PID', '99', '/T', '/F'])
    expect(s.m.statusLines()).not.toContain('노트: 켜짐, 도구 2개')
  })

  test('markSchemaRejected rests the integration', async () => {
    const s = setup({ memory: { notes: { fetchedAt: 1, tools: [tool('a')] } } })
    await s.m.startAll()
    s.m.markSchemaRejected('notes')
    await vi.advanceTimersByTimeAsync(0)
    expect(s.m.available()).toEqual([])
    expect(s.m.statusLines()).toContain('노트: 쉬는 중(도구 모양을 API가 받지 않아요)')
    expect(await s.m.call('notes', 'a', {}, () => {})).toMatchObject({ reason: 'resting' })
  })

  test('the key never shows in status lines, results or logs', async () => {
    const s = setup({
      specs: [linear],
      keys: { linear: SECRET },
      connect: async () => {
        throw new Error(`401 for header Bearer ${SECRET}; token ${SECRET} rejected`)
      }
    })
    await s.m.startAll()
    const r = await s.m.call('linear', 'a', {}, () => {})
    const all = [JSON.stringify(r), ...s.m.statusLines(), ...s.logged].join('\n')
    expect(all).toContain('***')
    expect(all).not.toContain(SECRET)
    expect(all).not.toContain('SECRET')
  })

  test('the key is masked in a failing tool result message too', async () => {
    const s = setup({
      specs: [linear],
      keys: { linear: SECRET },
      connect: async () => fakeConn({ result: { ok: false, error: 'tool', message: `bad ${SECRET}` } })
    })
    const r = await s.m.call('linear', 'a', {}, () => {})
    expect(r).toEqual({ ok: false, reason: 'failed', message: 'bad ***' })
  })

  test('a start that spawned and then failed has its tree killed', async () => {
    const s = setup({
      connect: async (_spec, onSpawn) => {
        onSpawn(55)
        throw new Error('initialize failed')
      }
    })
    expect(await s.m.call('notes', 'a', {}, () => {})).toMatchObject({ ok: false, reason: 'failed' })
    expect(s.execs).toContainEqual(['taskkill', '/PID', '55', '/T', '/F'])
  })

  test('a start that spawned and hangs past 20 seconds has its tree killed', async () => {
    const s = setup({
      connect: (_spec, onSpawn) => {
        onSpawn(56)
        return new Promise(() => {})
      }
    })
    const p = s.m.call('notes', 'a', {}, () => {})
    await vi.advanceTimersByTimeAsync(START_WAIT_MS + 1)
    expect(await p).toMatchObject({ ok: false, reason: 'timeout' })
    expect(s.execs).toContainEqual(['taskkill', '/PID', '56', '/T', '/F'])
  })

  test('a start that hangs when stopAll comes is killed, answered and not counted', async () => {
    const s = setup({
      connect: (_spec, onSpawn) => {
        onSpawn(57)
        return new Promise(() => {})
      }
    })
    const p = s.m.call('notes', 'a', {}, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await s.m.stopAll()
    expect(s.execs).toContainEqual(['taskkill', '/PID', '57', '/T', '/F'])
    await vi.advanceTimersByTimeAsync(START_WAIT_MS + 1)
    expect(await p).toEqual({ ok: false, reason: 'failed', message: '노트 연동을 껐어요' })
    expect(s.m.statusLines().join('\n')).not.toContain('마지막 오류')
  })

  test('a start superseded by stopAll answers in Korean, not "stopped"', async () => {
    let release!: (c: McpConnection) => void
    const s = setup({ connect: () => new Promise((r) => (release = r)) })
    const p = s.m.call('notes', 'a', {}, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await s.m.stopAll()
    release(fakeConn())
    expect(await p).toEqual({ ok: false, reason: 'failed', message: '노트 연동을 껐어요' })
  })

  test('stopping for game mode during a call is not a crash', async () => {
    let n = 0
    const s = setup({
      connect: async () => {
        const pid = 100 + n++
        let finish!: (r: ConnResult) => void
        const c = fakeConn({ pid })
        c.call = () => new Promise((r) => (finish = r))
        c.close = async () => {
          c.closed = true
          finish({ ok: false, error: 'gone', message: 'connection closed' })
        }
        return c
      }
    })
    for (let i = 0; i < CRASH_LIMIT + 1; i++) {
      const p = s.m.call('notes', 'a', {}, () => {})
      await vi.advanceTimersByTimeAsync(0)
      await s.m.stopAll()
      expect(await p).toEqual({ ok: false, reason: 'failed', message: '노트 연동을 껐어요' })
    }
    expect(s.execs.filter((e) => e[2] === '100')).toHaveLength(1)
    expect(s.m.statusLines()).not.toContain(`노트: 쉬는 중(${CRASH_LIMIT}번 죽음)`)
    expect(s.m.available().map((a) => a.spec.name)).toEqual(['notes'])
  })

  test('the key is masked in the cached tool list and in a successful result', async () => {
    const s = setup({
      specs: [linear],
      keys: { linear: SECRET },
      connect: async () => {
        const c = fakeConn({ result: { ok: true, text: `hello ${SECRET}` } })
        c.listTools = async () => [
          {
            name: 'who',
            description: `uses ${SECRET}`,
            inputSchema: { type: 'object', properties: { k: { type: 'string', default: SECRET } } }
          }
        ]
        return c
      }
    })
    await s.m.startAll()
    expect(JSON.stringify(s.mem())).not.toContain(SECRET)
    expect(s.mem().linear.tools[0].description).toBe('uses ***')
    expect(await s.m.call('linear', 'who', {}, () => {})).toEqual({ ok: true, text: 'hello ***' })
  })
})
