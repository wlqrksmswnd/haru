import { describe, expect, test } from 'vitest'
import { guardExec, guardHostSpawner, guardMcpSpawner, guardSpawner } from '../../src/main/safety/guard'
import { hostArgs } from '../../src/main/tools/desktopHost'
import type { ActionEntry } from '../../src/main/safety/actionLog'
import { runPowerShell, type Exec, type ExecResult } from '../../src/main/shell'
import type { ChildLike, Spawner } from '../../src/main/tools/devServer'

function fakes(result: ExecResult = { stdout: 'done', stderr: '', code: 0 }) {
  const calls: [string, string[]][] = []
  const logged: Omit<ActionEntry, 'at'>[] = []
  const exec: Exec = async (file, args) => {
    calls.push([file, args])
    return result
  }
  const log = { record: (e: Omit<ActionEntry, 'at'>) => void logged.push(e) }
  return { calls, logged, exec, log }
}

describe('guardExec', () => {
  test("Haru's own taskkill runs and is logged", async () => {
    const f = fakes()
    const r = await guardExec(f.exec, f.log, 'haru')('taskkill', ['/PID', '123', '/T', '/F'])
    expect(r.code).toBe(0)
    expect(f.calls).toHaveLength(1)
    expect(f.logged).toEqual([
      { by: 'haru', command: 'taskkill /PID 123 /T /F', class: 'ask', result: 'ok', code: 0 }
    ])
  })

  test('a blocked command is not run', async () => {
    const f = fakes()
    const r = await runPowerShell(guardExec(f.exec, f.log, 'haru'), 'Remove-Item x')
    expect(f.calls).toHaveLength(0)
    expect(r.code).toBe(126)
    expect(r.stderr).toBe('막힌 명령이라 실행하지 않았어요: 휴지통을 거치지 않는 지우기')
    expect(f.logged).toHaveLength(1)
    expect(f.logged[0]).toMatchObject({ result: 'blocked', class: 'block' })
    expect(f.logged[0].command).not.toContain('OutputEncoding')
    expect(f.logged[0].command).toContain('Remove-Item x')
  })

  test('reads run and are not logged', async () => {
    const f = fakes()
    await runPowerShell(guardExec(f.exec, f.log, 'haru'), 'Get-NetTCPConnection -LocalPort 3000')
    expect(f.calls).toHaveLength(1)
    expect(f.logged).toEqual([])
  })

  test('a failing change is logged as fail with its code', async () => {
    const f = fakes({ stdout: '', stderr: 'no such process', code: 1 })
    await guardExec(f.exec, f.log, 'haru')('taskkill', ['/PID', '9'])
    expect(f.logged[0]).toMatchObject({ result: 'fail', code: 1 })
  })

  test('a log that throws does not stop the command', async () => {
    const f = fakes()
    const throwing = {
      record: () => {
        throw new Error('disk full')
      }
    }
    const r = await guardExec(f.exec, throwing, 'haru')('taskkill', ['/PID', '1'])
    expect(f.calls).toHaveLength(1)
    expect(r).toEqual({ stdout: 'done', stderr: '', code: 0 })
  })
})

describe('guardSpawner', () => {
  const child: ChildLike = { pid: 5, onLine: () => {}, onExit: () => {} }

  test('every spawn is logged with its folder', () => {
    const f = fakes()
    const spawned: string[] = []
    const spawner: Spawner = (cmd) => (spawned.push(cmd), child)
    expect(guardSpawner(spawner, f.log, 'haru')('npm run dev', 'C:\\p')).toBe(child)
    expect(spawned).toEqual(['npm run dev'])
    expect(f.logged).toEqual([{ by: 'haru', command: 'npm run dev', cwd: 'C:\\p', class: 'ask', result: 'ok' }])
  })

  test('a blocked command is not spawned: a child that never started (callers handle that)', () => {
    const f = fakes()
    const spawned: string[] = []
    const spawner: Spawner = (cmd) => (spawned.push(cmd), child)
    const c = guardSpawner(spawner, f.log, 'haru')('Remove-Item x', 'C:\\p')
    expect(c.pid).toBeUndefined()
    const lines: string[] = []
    const exits: (number | null)[] = []
    c.onLine((l) => lines.push(l))
    c.onExit((code) => exits.push(code))
    expect(lines).toEqual(['막힌 명령이라 실행하지 않았어요: 휴지통을 거치지 않는 지우기'])
    expect(exits).toEqual([126])
    expect(spawned).toEqual([])
    expect(f.logged[0]).toMatchObject({ result: 'blocked' })
  })
})

describe('guardHostSpawner', () => {
  const child = { pid: 7, write: () => {}, onLine: () => {}, onExit: () => {}, kill: () => {} }

  test('the desktop helper starts and its command is logged', () => {
    const f = fakes()
    const spawned: string[][] = []
    const g = guardHostSpawner((file, args) => (spawned.push([file, ...args]), child), f.log, 'haru')
    expect(g('powershell.exe', hostArgs('C:\d\desktop-host.ps1'))).toBe(child)
    expect(spawned).toHaveLength(1)
    expect(f.logged).toEqual([
      {
        by: 'haru',
        command: 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\d\desktop-host.ps1',
        class: 'ask',
        result: 'ok'
      }
    ])
  })

  test('a blocked command never starts', () => {
    const f = fakes()
    let n = 0
    const g = guardHostSpawner(() => (n++, child), f.log, 'haru')
    const c = g('powershell.exe', ['-Command', 'Remove-Item x'])
    expect(n).toBe(0)
    expect(c.pid).toBeUndefined()
    let code: number | null = 0
    c.onExit((x) => (code = x))
    expect(code).toBe(126)
    expect(f.logged[0]).toMatchObject({ class: 'block', result: 'blocked' })
  })
})

describe('guardMcpSpawner', () => {
  const child = {
    pid: 9,
    write: () => {},
    onLine: () => {},
    onErrLine: () => {},
    onExit: () => {},
    kill: () => {}
  }

  test('an MCP server starts and is logged without its env', () => {
    const f = fakes()
    const spawned: unknown[] = []
    const g = guardMcpSpawner((...a) => (spawned.push(a), child), f.log)
    const opts = { cwd: 'C:\work', env: { FAKE_KEY: 'sk-test-SECRET' } }
    expect(g('cmd.exe', ['/d', '/s', '/c', 'npx', '-y', 'x'], opts)).toBe(child)
    expect(spawned).toEqual([['cmd.exe', ['/d', '/s', '/c', 'npx', '-y', 'x'], opts]])
    expect(f.logged).toEqual([
      { by: 'haru', command: 'cmd.exe /d /s /c npx -y x', cwd: 'C:\work', class: 'ask', result: 'ok' }
    ])
    expect(JSON.stringify(f.logged)).not.toContain('sk-test-SECRET')
  })

  test('a blocked command never starts', () => {
    const f = fakes()
    let n = 0
    const g = guardMcpSpawner(() => (n++, child), f.log)
    const c = g('powershell.exe', ['-Command', 'Format-Volume'], { env: { FAKE_KEY: 'sk-test-SECRET' } })
    expect(n).toBe(0)
    expect(c.pid).toBeUndefined()
    let code: number | null = 0
    c.onExit((x) => (code = x))
    expect(code).toBe(126)
    expect(f.logged[0]).toMatchObject({ class: 'block', result: 'blocked' })
    expect(JSON.stringify(f.logged)).not.toContain('sk-test-SECRET')
  })
})
