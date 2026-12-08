import { spawn } from 'node:child_process'
import readline from 'node:readline'
import type { HostChild } from '../tools/desktopHost'

/** An MCP stdio server: stdout lines are JSON-RPC (`onLine`), stderr lines come apart (`onErrLine`). */
export type McpChild = HostChild & { onErrLine(cb: (l: string) => void): void }

/** `env` is the whole environment of the child: nothing of Haru's own is added. */
export type McpSpawner = (
  file: string,
  args: string[],
  opts: { cwd?: string; env: Record<string, string> }
) => McpChild

export const realMcpSpawner: McpSpawner = (file, args, opts) => {
  const child = spawn(file, args, {
    cwd: opts.cwd,
    env: opts.env,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const lineCbs: ((l: string) => void)[] = []
  const errCbs: ((l: string) => void)[] = []
  const exitCbs: ((c: number | null) => void)[] = []
  let exited = false
  const reportExit = (code: number | null): void => {
    if (exited) return
    exited = true
    exitCbs.forEach((cb) => cb(code))
  }
  child.on('error', (err) => {
    console.error(`[haru] MCP server spawn error: ${err.message}`)
    reportExit(null)
  })
  child.on('exit', (code) => reportExit(code))
  child.stdin?.on('error', () => {}) // writing after it died: the exit report says so
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  readline.createInterface({ input: child.stdout }).on('line', (l) => lineCbs.forEach((cb) => cb(l)))
  // stderr may carry a key: it goes only to the caller, which masks it
  readline.createInterface({ input: child.stderr }).on('line', (l) => errCbs.forEach((cb) => cb(l)))
  return {
    pid: child.pid,
    write: (line) => {
      if (!exited && child.stdin?.writable) child.stdin.write(line + '\n', 'utf8')
    },
    onLine: (cb) => void lineCbs.push(cb),
    onErrLine: (cb) => void errCbs.push(cb),
    onExit: (cb) => void exitCbs.push(cb),
    kill: () => {
      if (!exited) child.kill()
    }
  }
}
