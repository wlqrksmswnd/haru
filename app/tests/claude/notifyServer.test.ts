import { afterEach, expect, test } from 'vitest'
import http from 'node:http'
import type { ClaudeEvent } from '../../src/main/claude/events'
import { newToken, startNotifyServer } from '../../src/main/claude/notifyServer'

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()))
})

async function start(token = 'tok') {
  const events: ClaudeEvent[] = []
  const s = await startNotifyServer({ token, port: 0, onEvent: (e) => events.push(e) })
  closers.push(s.close)
  return { ...s, events }
}

function request(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'POST',
        path: opts.path ?? '/haru-notify/stop',
        headers: opts.headers
      },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      }
    )
    req.on('error', reject)
    req.end(opts.body ?? '')
  })
}

const stopBody = JSON.stringify({ cwd: 'C:\\p\\blog' })

test('accepts token and calls onEvent', async () => {
  const s = await start()
  expect(s.port).toBeGreaterThan(0)
  const code = await request(s.port, { headers: { 'X-Haru-Token': 'tok' }, body: stopBody })
  expect(code).toBe(204)
  expect(s.events).toEqual([{ kind: 'done', project: 'blog' }])
})

test('unparsable or ignored events → 204, no event', async () => {
  const s = await start()
  expect(await request(s.port, { headers: { 'X-Haru-Token': 'tok' }, body: '{ nope' })).toBe(204)
  expect(
    await request(s.port, {
      path: '/haru-notify/notification',
      headers: { 'X-Haru-Token': 'tok' },
      body: JSON.stringify({ message: 'Claude is waiting for your input' })
    })
  ).toBe(204)
  expect(s.events).toEqual([])
})

test('wrong token → 403, no event', async () => {
  const s = await start()
  expect(await request(s.port, { headers: { 'X-Haru-Token': 'bad' }, body: stopBody })).toBe(403)
  expect(await request(s.port, { body: stopBody })).toBe(403)
  expect(s.events).toEqual([])
})

test('Origin header → 403', async () => {
  const s = await start()
  const code = await request(s.port, {
    headers: { 'X-Haru-Token': 'tok', Origin: 'https://evil.example' },
    body: stopBody
  })
  expect(code).toBe(403)
  expect(s.events).toEqual([])
})

test('GET → 405', async () => {
  const s = await start()
  expect(await request(s.port, { method: 'GET', headers: { 'X-Haru-Token': 'tok' } })).toBe(405)
})

test('body over 1MB → 413, no event', async () => {
  const s = await start()
  const big = JSON.stringify({ cwd: 'C:\\p\\blog', pad: 'x'.repeat(1_100_000) })
  const code = await request(s.port, { headers: { 'X-Haru-Token': 'tok' }, body: big }).catch(
    () => 413 // the server may cut the connection while the body is still being sent
  )
  expect(code).toBe(413)
  expect(s.events).toEqual([])
})

test('a long Stop body (a long last answer) still raises the notice', async () => {
  const s = await start()
  const body = JSON.stringify({ cwd: 'C:/p/blog', last_assistant_message: 'x'.repeat(200_000) })
  expect(await request(s.port, { headers: { 'X-Haru-Token': 'tok' }, body })).toBe(204)
  expect(s.events).toEqual([{ kind: 'done', project: 'blog' }])
})

test('busy port moves to the next one', async () => {
  const first = await start()
  const events: ClaudeEvent[] = []
  const second = await startNotifyServer({
    token: 'tok',
    port: first.port,
    onEvent: (e) => events.push(e)
  })
  closers.push(second.close)
  expect(second.port).toBe(first.port + 1)
})

test('close stops listening', async () => {
  const s = await startNotifyServer({ token: 'tok', port: 0, onEvent: () => {} })
  await s.close()
  await expect(
    request(s.port, { headers: { 'X-Haru-Token': 'tok' }, body: stopBody })
  ).rejects.toThrow()
})

test('newToken is long random hex', () => {
  const a = newToken()
  expect(a).toMatch(/^[0-9a-f]{48}$/)
  expect(newToken()).not.toBe(a)
})

function post(port: number, path: string, headers: Record<string, string>, body: string): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (text += c))
      res.on('end', () => resolve({ code: res.statusCode ?? 0, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('/agent/pretool: hands the body and agent token to onAgentTool and returns its JSON', async () => {
  const seen: { body: unknown; token: string | undefined }[] = []
  const s = await startNotifyServer({
    token: 'tok',
    port: 0,
    onEvent: () => {},
    onAgentTool: (body, token) => {
      seen.push({ body, token })
      return token === 'agent-tok' ? { hookSpecificOutput: { permissionDecision: 'allow' } } : null
    }
  })
  closers.push(s.close)
  const ok = await post(s.port, '/agent/pretool', { 'x-haru-agent-token': 'agent-tok' }, '{"tool_name":"Read"}')
  expect(ok.code).toBe(200)
  expect(JSON.parse(ok.text)).toEqual({ hookSpecificOutput: { permissionDecision: 'allow' } })
  expect(seen[0]).toEqual({ body: { tool_name: 'Read' }, token: 'agent-tok' })
  // a wrong token: onAgentTool says null → 403
  expect((await post(s.port, '/agent/pretool', { 'x-haru-agent-token': 'x' }, '{}')).code).toBe(403)
  // a web page (Origin) never reaches it
  expect((await post(s.port, '/agent/pretool', { 'x-haru-agent-token': 'agent-tok', Origin: 'http://evil' }, '{}')).code).toBe(403)
  expect(seen).toHaveLength(2)
  // the notice token does not open the agent path, and the agent token does not raise notices
  expect((await post(s.port, '/haru-notify/stop', { 'x-haru-agent-token': 'agent-tok' }, '{}')).code).toBe(403)
})

test('/agent/pretool without an agent handler → 403', async () => {
  const s = await start()
  expect((await post(s.port, '/agent/pretool', { 'X-Haru-Token': 'tok' }, '{}')).code).toBe(403)
})
