import { afterEach, describe, expect, test } from 'vitest'
import { fileURLToPath } from 'node:url'
import { connect, type McpConnection } from '../../src/main/integrations/mcpConnection'
import { realMcpSpawner, type McpSpawner } from '../../src/main/integrations/mcpSpawner'
import type { IntegrationSpec } from '../../src/main/integrations/config'
import { fakeMcp } from '../../eval/fixtures/fake-mcp.mjs'

const FIXTURE = fileURLToPath(new URL('../../eval/fixtures/fake-mcp.mjs', import.meta.url))

const stdioSpec = (args: string[] = [], env: Record<string, string> = {}): IntegrationSpec => ({
  name: 'fake',
  label: '시험',
  words: ['시험'],
  readOnlyTools: [],
  enabled: true,
  kind: 'stdio',
  command: 'node.exe',
  args: [FIXTURE, ...args],
  env
})

/** Runs fake-mcp.mjs in-process: lines cross asynchronously like a real pipe. */
function inProcess() {
  const spawned: Parameters<McpSpawner>[] = []
  const spawner: McpSpawner = (file, args, opts) => {
    spawned.push([file, args, opts])
    const lineCbs: ((l: string) => void)[] = []
    const errCbs: ((l: string) => void)[] = []
    const exitCbs: ((c: number | null) => void)[] = []
    let exited = false
    const exit = (c: number | null): void => {
      if (exited) return
      exited = true
      server.stop()
      exitCbs.forEach((cb) => cb(c))
    }
    const server = fakeMcp(
      { slow: args.includes('--slow'), crash: args.includes('--crash') },
      opts.env,
      (m: object) => setTimeout(() => !exited && lineCbs.forEach((cb) => cb(JSON.stringify(m)))),
      (l: string) => errCbs.forEach((cb) => cb(l)),
      (c: number) => setTimeout(() => exit(c))
    )
    return {
      pid: 1,
      write: (l) => void setTimeout(() => !exited && server.line(l)),
      onLine: (cb) => void lineCbs.push(cb),
      onErrLine: (cb) => void errCbs.push(cb),
      onExit: (cb) => void exitCbs.push(cb),
      kill: () => exit(null)
    }
  }
  return { spawner, spawned }
}

const noFetch = (() => {
  throw new Error('no network in this test')
}) as unknown as typeof fetch

let open: McpConnection[] = []
afterEach(async () => {
  await Promise.all(open.map((c) => c.close()))
  open = []
})
const keep = (c: McpConnection): McpConnection => (open.push(c), c)

describe('connect over stdio', () => {
  test('lists the three tools with their hints', async () => {
    const f = inProcess()
    const c = keep(await connect(stdioSpec(), { spawner: f.spawner, fetch: noFetch, env: {} }))
    const tools = await c.listTools()
    expect(tools.map((t) => t.name)).toEqual(['get_weather', 'create_note', 'send_message'])
    expect(tools[0]).toEqual({
      name: 'get_weather',
      description: '도시의 날씨를 알려 줘요',
      inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      readOnlyHint: true
    })
    expect(tools[1]).not.toHaveProperty('readOnlyHint')
  })

  test('spawns with the launch args and a filtered env', async () => {
    const f = inProcess()
    keep(
      await connect(stdioSpec([], { FAKE_KEY: 'k' }), {
        spawner: f.spawner,
        fetch: noFetch,
        env: { PATH: 'C:\\bin', ANTHROPIC_API_KEY: 'sk-ant' }
      })
    )
    expect(f.spawned).toEqual([['node.exe', [FIXTURE], { env: { PATH: 'C:\\bin', FAKE_KEY: 'k' } }]])
  })

  test('a call returns the text blocks', async () => {
    const f = inProcess()
    const c = keep(await connect(stdioSpec(), { spawner: f.spawner, fetch: noFetch, env: {} }))
    expect(await c.call('get_weather', { city: '서울' }, 1000)).toEqual({ ok: true, text: '서울 맑음 3도' })
  })

  test('a tool error is tool', async () => {
    const f = inProcess()
    const c = keep(await connect(stdioSpec(), { spawner: f.spawner, fetch: noFetch, env: {} }))
    expect(await c.call('nope', {}, 1000)).toEqual({ ok: false, error: 'tool', message: 'no tool nope' })
  })

  test('a slow server times out and the connection stays usable', async () => {
    const f = inProcess()
    const c = keep(await connect(stdioSpec(['--slow']), { spawner: f.spawner, fetch: noFetch, env: {} }))
    const r = await c.call('get_weather', { city: '서울' }, 50)
    expect(r).toMatchObject({ ok: false, error: 'timeout' })
    expect((await c.listTools()).length).toBe(3)
  })

  test('a crash is gone, with the masked stderr as the reason', async () => {
    const f = inProcess()
    const c = keep(
      await connect(stdioSpec(['--crash'], { FAKE_KEY: 'sk-test-SECRET' }), {
        spawner: f.spawner,
        fetch: noFetch,
        env: {}
      })
    )
    expect(c.alive()).toBe(true)
    const r = await c.call('get_weather', { city: '서울' }, 1000)
    expect(r).toMatchObject({ ok: false, error: 'gone' })
    expect(c.alive()).toBe(false) // the manager starts it again before the next call
    if (r.ok) return
    expect(r.message).toContain('FAKE_KEY=***')
    expect(r.message).not.toContain('sk-test-SECRET')
    expect(await c.call('get_weather', { city: '서울' }, 1000)).toMatchObject({ ok: false, error: 'gone' })
  })

  test('a server that never starts rejects connect', async () => {
    const dead: McpSpawner = () => ({
      pid: undefined,
      write: () => {},
      onLine: () => {},
      onErrLine: () => {},
      onExit: (cb) => cb(126),
      kill: () => {}
    })
    await expect(connect(stdioSpec(), { spawner: dead, fetch: noFetch, env: {} })).rejects.toThrow()
  })

  test('reports the pid as soon as it spawns, even when connecting then fails', async () => {
    const pids: number[] = []
    const exitsAtOnce: McpSpawner = () => ({
      pid: 321,
      write: () => {},
      onLine: () => {},
      onErrLine: () => {},
      onExit: (cb) => void setTimeout(() => cb(1)),
      kill: () => {}
    })
    await expect(
      connect(stdioSpec(), { spawner: exitsAtOnce, fetch: noFetch, env: {}, onSpawn: (p) => pids.push(p) })
    ).rejects.toThrow()
    expect(pids).toEqual([321])
  })
})

describe('connect over HTTP', () => {
  test('sends the configured headers and reads tools', async () => {
    const seen: { method: string; auth: string | null }[] = []
    const fakeFetch = (async (_url: string | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      seen.push({ method, auth: new Headers(init?.headers).get('authorization') })
      if (method !== 'POST') return new Response(null, { status: 405 })
      const msg = JSON.parse(String(init?.body))
      if (msg.id === undefined) return new Response(null, { status: 202 })
      const result =
        msg.method === 'initialize'
          ? {
              protocolVersion: '2025-11-25',
              capabilities: { tools: {} },
              serverInfo: { name: 'remote', version: '1' }
            }
          : { tools: [{ name: 'search', inputSchema: { type: 'object' } }] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as typeof fetch
    const spec: IntegrationSpec = {
      name: 'remote',
      label: '원격',
      words: ['원격'],
      readOnlyTools: [],
      enabled: true,
      kind: 'http',
      url: 'https://mcp.example.test/mcp',
      headers: { Authorization: 'Bearer tok' }
    }
    const c = keep(await connect(spec, { spawner: inProcess().spawner, fetch: fakeFetch, env: {} }))
    expect(await c.listTools()).toEqual([{ name: 'search', description: '', inputSchema: { type: 'object' } }])
    const posts = seen.filter((s) => s.method === 'POST')
    expect(posts.length).toBeGreaterThanOrEqual(3)
    expect(posts.every((s) => s.auth === 'Bearer tok')).toBe(true)
  })
})

describe('the fixture server for real', () => {
  test('talks to the fixture server for real', async () => {
    const spec: IntegrationSpec = { ...stdioSpec(), command: process.execPath }
    const c = keep(await connect(spec, { spawner: realMcpSpawner, fetch: noFetch, env: process.env }))
    expect((await c.listTools()).length).toBe(3)
    expect(await c.call('get_weather', { city: '서울' }, 5000)).toEqual({ ok: true, text: '서울 맑음 3도' })
  })
})
