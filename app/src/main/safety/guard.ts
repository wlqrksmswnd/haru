import type { Exec } from '../shell'
import type { Spawner } from '../tools/devServer'
import type { HostSpawner } from '../tools/desktopHost'
import type { McpSpawner } from '../integrations/mcpSpawner'
import type { ActionLog } from './actionLog'
import { classifyCommand } from './policy'

/**
 * Wrappers around the Exec and Spawner index.ts hands to the tools: blocked commands never run,
 * commands that change something are written to actions.jsonl, reads (polled every few seconds)
 * pass silently. A log that fails never stops the command.
 */
export type Recorder = Pick<ActionLog, 'record'>
type By = 'haru' | 'agent'

const UTF8_PREFIX = /^\[Console\]::OutputEncoding=\[Text\.Encoding\]::UTF8;/

const blockedText = (reason?: string): string =>
  `막힌 명령이라 실행하지 않았어요${reason ? `: ${reason}` : ''}`

function safeRecord(log: Recorder, e: Parameters<Recorder['record']>[0]): void {
  try {
    log.record(e)
  } catch (err) {
    console.warn('[haru] action log', err)
  }
}

export function guardExec(exec: Exec, log: Recorder, by: By): Exec {
  return async (file, args, opts) => {
    const verdict = classifyCommand(file, args)
    const command = [file, ...args.map((a) => a.replace(UTF8_PREFIX, ''))].join(' ')
    if (verdict.class === 'block') {
      safeRecord(log, { by, command, class: 'block', result: 'blocked' })
      return { stdout: '', stderr: blockedText(verdict.reason), code: 126 }
    }
    const r = await exec(file, args, opts)
    if (verdict.class === 'ask') {
      safeRecord(log, { by, command, class: 'ask', result: r.code === 0 ? 'ok' : 'fail', code: r.code })
    }
    return r
  }
}

/** The resident desktop helper (tools/desktopHost.ts): judged and logged like a spawned server. */
export function guardHostSpawner(spawn: HostSpawner, log: Recorder, by: By): HostSpawner {
  return (file, args) => {
    const verdict = classifyCommand(file, args)
    const command = [file, ...args].join(' ')
    if (verdict.class === 'block') {
      safeRecord(log, { by, command, class: 'block', result: 'blocked' })
      return { pid: undefined, write: () => {}, onLine: () => {}, onExit: (cb) => cb(126), kill: () => {} }
    }
    const child = spawn(file, args)
    safeRecord(log, { by, command, class: 'ask', result: 'ok' })
    return child
  }
}

/**
 * MCP servers (integrations/mcpSpawner.ts): judged and logged like the desktop helper. Only the
 * command line is logged: keys live in `env`, which never reaches actions.jsonl.
 */
export function guardMcpSpawner(spawn: McpSpawner, log: Recorder): McpSpawner {
  return (file, args, opts) => {
    const verdict = classifyCommand(file, args)
    const command = [file, ...args].join(' ')
    const cwd = opts.cwd
    if (verdict.class === 'block') {
      safeRecord(log, { by: 'haru', command, cwd, class: 'block', result: 'blocked' })
      return {
        pid: undefined,
        write: () => {},
        onLine: () => {},
        onErrLine: () => {},
        onExit: (cb) => cb(126),
        kill: () => {}
      }
    }
    const child = spawn(file, args, opts)
    safeRecord(log, { by: 'haru', command, cwd, class: 'ask', result: 'ok' })
    return child
  }
}

/** Spawned commands (servers, builds, tests) run in PowerShell; all are logged. */
export function guardSpawner(spawn: Spawner, log: Recorder, by: By): Spawner {
  return (cmd, cwd, env) => {
    const verdict = classifyCommand('powershell.exe', ['-Command', cmd])
    if (verdict.class === 'block') {
      safeRecord(log, { by, command: cmd, cwd, class: 'block', result: 'blocked' })
      // A child that never started (pid undefined): the server and task tools already handle it
      const text = blockedText(verdict.reason)
      return {
        pid: undefined,
        onLine: (cb) => cb(text),
        onExit: (cb) => cb(126)
      }
    }
    const child = spawn(cmd, cwd, env)
    safeRecord(log, { by, command: cmd, cwd, class: 'ask', result: 'ok' })
    return child
  }
}
