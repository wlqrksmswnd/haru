import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

export type VoiceEvent =
  | { type: 'ready'; device: string }
  | { type: 'listening' }
  | { type: 'transcript'; text: string }
  | { type: 'error'; message: string }
  | { type: 'crashed' }

export type ProcLike = {
  write(line: string): void
  onLine(cb: (l: string) => void): void
  onExit(cb: (code: number | null) => void): void
  kill(): void
}

const RESTART_WINDOW_MS = 60_000

function parseEvent(line: string): VoiceEvent | null {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  switch (o.type) {
    case 'ready':
      return typeof o.device === 'string' ? { type: 'ready', device: o.device } : null
    case 'listening':
      return { type: 'listening' }
    case 'transcript':
      return typeof o.text === 'string' ? { type: 'transcript', text: o.text } : null
    case 'error':
      return typeof o.message === 'string' ? { type: 'error', message: o.message } : null
    default:
      return null
  }
}

export class VoiceClient {
  private proc: ProcLike | null = null
  private ready = false
  private disposed = false
  private lastCrashAt: number | null = null

  constructor(
    private readonly start: () => ProcLike,
    private readonly onEvent: (e: VoiceEvent) => void,
    private readonly opts: { now?: () => number } = {}
  ) {
    this.spawnProc()
  }

  get isReady(): boolean {
    return this.ready
  }

  listen(): void {
    if (!this.ready || !this.proc) return
    this.proc.write('{"cmd":"listen"}\n')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.ready = false
    const p = this.proc
    this.proc = null
    if (!p) return
    try {
      p.write('{"cmd":"shutdown"}\n')
    } catch {
      // process may already be gone; kill below is what matters
    }
    p.kill()
  }

  private spawnProc(): void {
    const p = this.start()
    this.proc = p
    this.ready = false
    p.onLine((line) => {
      if (this.proc !== p) return
      const ev = parseEvent(line)
      if (!ev) return
      if (ev.type === 'ready') this.ready = true
      this.onEvent(ev)
    })
    p.onExit(() => {
      if (this.proc !== p || this.disposed) return
      this.handleCrash()
    })
  }

  private handleCrash(): void {
    const now = (this.opts.now ?? Date.now)()
    const recent = this.lastCrashAt !== null && now - this.lastCrashAt < RESTART_WINDOW_MS
    this.lastCrashAt = now
    this.ready = false
    this.proc = null
    this.onEvent({ type: 'crashed' })
    if (!recent && !this.disposed) this.spawnProc()
  }
}

export function realVoiceProcess(voiceDir: string): ProcLike {
  const child = spawn(join(voiceDir, '.venv', 'Scripts', 'python.exe'), ['-m', 'haru_voice'], {
    cwd: voiceDir,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const lineCbs: ((l: string) => void)[] = []
  const exitCbs: ((c: number | null) => void)[] = []
  let exited = false
  const reportExit = (code: number | null): void => {
    if (exited) return
    exited = true
    exitCbs.forEach((cb) => cb(code))
  }
  createInterface({ input: child.stdout }).on('line', (l) => lineCbs.forEach((cb) => cb(l)))
  createInterface({ input: child.stderr }).on('line', (l) => console.error(`[voice] ${l}`))
  child.stdin.on('error', () => {
    // broken pipe when the process dies; the exit handler reports it
  })
  child.on('error', (err) => {
    console.error(`[voice] spawn error: ${err.message}`)
    reportExit(null)
  })
  child.on('exit', (code) => reportExit(code))
  return {
    write: (line) => {
      child.stdin.write(line)
    },
    onLine: (cb) => {
      lineCbs.push(cb)
    },
    onExit: (cb) => {
      exitCbs.push(cb)
    },
    kill: () => {
      child.kill()
    }
  }
}
