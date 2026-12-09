import { describe, expect, test } from 'vitest'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { SpawnerTransport, childEnv, launchArgs } from '../../src/main/integrations/spawnTransport'
import type { McpChild, McpSpawner } from '../../src/main/integrations/mcpSpawner'

const stdio = (command: string, args: string[]) => ({
  name: 'x',
  label: 'x',
  words: ['x'],
  readOnlyTools: [],
  enabled: true,
  kind: 'stdio' as const,
  command,
  args,
  env: {}
})

describe('launchArgs', () => {
  test('npx (no extension) goes through cmd.exe', () => {
    expect(launchArgs(stdio('npx', ['-y', 'x']))).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', 'npx', '-y', 'x']
    })
  })

  test('.cmd and .bat go through cmd.exe', () => {
    expect(launchArgs(stdio('uvx.CMD', ['a'])).file).toBe('cmd.exe')
    expect(launchArgs(stdio('C:\\tools\\run.bat', [])).args).toEqual(['/d', '/s', '/c', 'C:\\tools\\run.bat'])
  })

  test('an .exe runs as is', () => {
    expect(launchArgs(stdio('node.exe', ['server.js']))).toEqual({ file: 'node.exe', args: ['server.js'] })
  })
})

describe('childEnv', () => {
  const base = {
    PATH: 'C:\\bin',
    SystemRoot: 'C:\\Windows',
    ANTHROPIC_API_KEY: 'sk-ant-1',
    CLAUDE_CODE_X: '1',
    SECRET_THING: 'nope'
  }

  test('passes only the Windows basics plus the integration env', () => {
    expect(childEnv(base, { NOTION_TOKEN: 't' })).toEqual({
      PATH: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      NOTION_TOKEN: 't'
    })
  })

  test('drops ANTHROPIC_* and CLAUDE* even when the integration names them', () => {
    const env = childEnv(base, { ANTHROPIC_API_KEY: 'x', CLAUDE_CONFIG_DIR: 'y', OK: 'z' })
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(env.OK).toBe('z')
  })

  test('finds a basic variable whatever its case', () => {
    expect(childEnv({ Path: 'C:\\p' }, {})).toEqual({ PATH: 'C:\\p' })
  })
})

function fakeChild(started = true) {
  const written: string[] = []
  let line: (l: string) => void = () => {}
  let errLine: (l: string) => void = () => {}
  let exit: (c: number | null) => void = () => {}
  let killed = 0
  const child: McpChild = {
    pid: started ? 5 : undefined,
    write: (l) => void written.push(l),
    onLine: (cb) => void (line = cb),
    onErrLine: (cb) => void (errLine = cb),
    onExit: (cb) => void (exit = cb),
    kill: () => void killed++
  }
  return {
    child,
    written,
    emit: (l: string) => line(l),
    emitErr: (l: string) => errLine(l),
    exit: (c: number | null) => exit(c),
    killed: () => killed
  }
}

describe('SpawnerTransport', () => {
  const opts = { env: { FAKE_KEY: 'sk-test-SECRET' } }

  test('spawns on start, writes one line per message and reads lines back', async () => {
    const f = fakeChild()
    const calls: Parameters<McpSpawner>[] = []
    const t = new SpawnerTransport((...a) => (calls.push(a), f.child), 'node.exe', ['s.mjs'], opts, [])
    const got: JSONRPCMessage[] = []
    t.onmessage = (m) => void got.push(m)
    await t.start()
    expect(calls).toEqual([['node.exe', ['s.mjs'], opts]])

    await t.send({ jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(f.written).toEqual(['{"jsonrpc":"2.0","id":1,"method":"ping"}'])

    f.emit('{"jsonrpc":"2.0","id":1,"result":{}}')
    expect(got).toEqual([{ jsonrpc: '2.0', id: 1, result: {} }])
  })

  test('a line that is not JSON-RPC goes to onerror, not onmessage', async () => {
    const f = fakeChild()
    const t = new SpawnerTransport(() => f.child, 'node.exe', [], opts, [])
    const errors: Error[] = []
    let n = 0
    t.onerror = (e) => void errors.push(e)
    t.onmessage = () => void n++
    await t.start()
    f.emit('hello')
    f.emit('{"nope":1}')
    f.emit('')
    expect(n).toBe(0)
    expect(errors).toHaveLength(2)
  })

  test('the child exiting closes the transport once', async () => {
    const f = fakeChild()
    const t = new SpawnerTransport(() => f.child, 'node.exe', [], opts, [])
    let closed = 0
    t.onclose = () => void closed++
    await t.start()
    f.exit(1)
    await t.close()
    expect(closed).toBe(1)
    await expect(t.send({ jsonrpc: '2.0', id: 2, method: 'ping' })).rejects.toThrow()
  })

  test('close kills the child', async () => {
    const f = fakeChild()
    const t = new SpawnerTransport(() => f.child, 'node.exe', [], opts, [])
    let closed = 0
    t.onclose = () => void closed++
    await t.start()
    await t.close()
    expect(f.killed()).toBe(1)
    expect(closed).toBe(1)
  })

  test('keeps the last 20 stderr lines with secrets masked', async () => {
    const f = fakeChild()
    const t = new SpawnerTransport(() => f.child, 'node.exe', [], opts, ['sk-test-SECRET'])
    await t.start()
    for (let i = 0; i < 25; i++) f.emitErr(`line ${i}`)
    f.emitErr('auth failed for sk-test-SECRET')
    const tail = t.stderrTail()
    expect(tail.split('\n')).toHaveLength(20)
    expect(tail).not.toContain('line 5\n')
    expect(tail).toContain('line 6')
    expect(tail).toContain('auth failed for ***')
    expect(tail).not.toContain('sk-test-SECRET')
  })

  test('a child that never started fails start', async () => {
    const f = fakeChild(false)
    const t = new SpawnerTransport(() => f.child, 'x.exe', [], opts, [])
    await expect(t.start()).rejects.toThrow()
  })
})
