import type { HostRows } from './fileSearch'
import type { FocusInfo, ListenTarget, UiControl } from './uiTypes'
import { spawn } from 'node:child_process'
import readline from 'node:readline'

/**
 * The resident PowerShell helper (stage 3.5-2): one powershell.exe that compiles its C# once
 * (window moves, keys, volume) and then answers JSON lines on stdin, so a window or volume
 * command takes a few milliseconds instead of a PowerShell start and an Add-Type each time.
 */
export type HostRequest =
  | { op: 'move'; hwnd: number; x: number; y: number; w: number; h: number }
  | { op: 'show'; hwnd: number; state: 'max' | 'min' | 'restore' | 'front' }
  | { op: 'close'; hwnd: number }
  /** Whether the window is still there (a disabled or minimized one counts). */
  | { op: 'exists'; hwnd: number }
  /** The window's text by Windows OCR (errors: minimized, no window, no ocr). Nothing is saved. */
  | { op: 'ocr'; hwnd: number }
  | { op: 'key'; vk: number }
  | { op: 'volume' }
  | { op: 'setVolume'; level: number }
  | { op: 'mute'; on: boolean }
  | { op: 'lnkTarget'; path: string }
  /** Windows Search SQL, built by tools/fileSearch.ts searchSql */
  | { op: 'search'; sql: string }
  /** Stage 3.5-7. The foreground window (reply `front`). */
  | { op: 'front' }
  /** The focused element (reply `focus`). */
  | { op: 'focusInfo'; hwnd: number }
  /**
   * Types the text as Unicode key input, never Enter. Errors: newline (checked here too),
   * not front (another window is in front, also checked between chunks), elevated, gone,
   * ime (a Hangul syllable being composed could not be committed, or the IME could not be
   * opened again after: nothing was typed).
   */
  | { op: 'typeText'; hwnd: number; text: string }
  /** One of four fixed keys, only into the front window (errors: not front, elevated, gone). */
  | { op: 'chord'; hwnd: number; keys: 'ctrl+f' | 'ctrl+k' | 'escape' | 'enter' }
  /** Buttons, menu items, checks, toggles, tabs, list items and links by name (reply `controls`). */
  | { op: 'uiaList'; hwnd: number }
  /**
   * Presses a control from uiaList without the mouse (reply `toggle`; errors: gone, timeout,
   * no pattern). on/off only for a control with a toggle: any other gets no pattern, unpressed.
   */
  | { op: 'uiaPress'; hwnd: number; id: string; action: 'press' | 'on' | 'off' }
  /**
   * ControlType, Name and ClassName as an indented tree, for app profiles (reply `dump`). Can take
   * up to 20 s: only for scripts/uia-dump.ts, whose DesktopHost waits 30 s.
   */
  | { op: 'uiaDump'; hwnd: number; depth: number }

export type HostReply =
  | {
      ok: true
      level?: number
      muted?: boolean
      /** lnkTarget's path */
      target?: string
      rows?: HostRows
      exists?: boolean
      text?: string
      front?: ListenTarget
      focus?: FocusInfo
      controls?: UiControl[]
      toggle?: 'on' | 'off'
      dump?: string
    }
  | { ok: false; error: string }

/** The line written to the helper. uiaPress's element id goes as `element`: `id` is the request's. */
const wireLine = (id: number, r: HostRequest): string =>
  JSON.stringify(
    r.op === 'uiaPress' ? { id, op: r.op, hwnd: r.hwnd, element: r.id, action: r.action } : { id, ...r }
  )

/** A child with stdin: the dev-server Spawner has none (it only reads output). */
export type HostChild = {
  /** undefined when the process could not be spawned at all */
  pid: number | undefined
  write(line: string): void
  onLine(cb: (l: string) => void): void
  onExit(cb: (code: number | null) => void): void
  kill(): void
}
export type HostSpawner = (file: string, args: string[]) => HostChild

export const hostArgs = (scriptPath: string): string[] => [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  scriptPath
]

export const realHostSpawner: HostSpawner = (file, args) => {
  const child = spawn(file, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const lineCbs: ((l: string) => void)[] = []
  const exitCbs: ((c: number | null) => void)[] = []
  let exited = false
  const reportExit = (code: number | null): void => {
    if (exited) return
    exited = true
    exitCbs.forEach((cb) => cb(code))
  }
  child.on('error', (err) => {
    console.error(`[haru] desktop helper spawn error: ${err.message}`)
    reportExit(null)
  })
  child.on('exit', (code) => reportExit(code))
  child.stdin?.on('error', () => {}) // writing after it died: the exit report says so
  child.stdout.setEncoding('utf8')
  readline.createInterface({ input: child.stdout }).on('line', (l) => lineCbs.forEach((cb) => cb(l)))
  readline
    .createInterface({ input: child.stderr })
    .on('line', (l) => console.error(`[haru] desktop helper: ${l}`))
  return {
    pid: child.pid,
    write: (line) => {
      if (!exited && child.stdin?.writable) child.stdin.write(line + '\n', 'utf8')
    },
    onLine: (cb) => void lineCbs.push(cb),
    onExit: (cb) => void exitCbs.push(cb),
    kill: () => {
      if (!exited) child.kill()
    }
  }
}

/** A request waits on the helper it was written to: a late exit of an old helper fails only its own. */
type Waiting = { resolve: (r: HostReply) => void; timer: ReturnType<typeof setTimeout>; child: HostChild }

export class DesktopHost {
  private child: HostChild | null = null
  private nextId = 1
  private waiting = new Map<number, Waiting>()
  private disposed = false
  private readonly timeoutMs: number

  constructor(
    private readonly spawner: HostSpawner,
    private readonly opts: { scriptPath: string; timeoutMs?: number }
  ) {
    this.timeoutMs = opts.timeoutMs ?? 5_000
  }

  /** Starts the helper ahead of the first command (its C# takes a second or more to compile). */
  start(): void {
    if (this.disposed || this.child) return
    const child = this.spawner('powershell.exe', hostArgs(this.opts.scriptPath))
    this.child = child
    child.onLine((l) => this.onLine(l))
    child.onExit(() => {
      if (this.child === child) this.child = null
      this.failAll('exited', child)
    })
  }

  pid(): number | null {
    return this.child?.pid ?? null
  }

  request(r: HostRequest): Promise<HostReply> {
    if (this.disposed) return Promise.resolve({ ok: false, error: 'disposed' })
    // A line break in a chat app is Enter = send. The helper refuses it too (two layers).
    if (r.op === 'typeText' && /[\r\n]/.test(r.text)) return Promise.resolve({ ok: false, error: 'newline' })
    this.start()
    const child = this.child
    if (!child) return Promise.resolve({ ok: false, error: 'exited' }) // died while starting
    const id = this.nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        resolve({ ok: false, error: 'timeout' })
        // A helper that hangs on one request would hang on the next: start afresh
        if (this.child === child) {
          this.child = null
          child.kill()
        }
      }, this.timeoutMs)
      this.waiting.set(id, { resolve, timer, child })
      child.write(wireLine(id, r))
    })
  }

  dispose(): void {
    this.disposed = true
    const c = this.child
    this.child = null
    c?.kill()
    this.failAll('disposed')
  }

  private onLine(line: string): void {
    let msg: unknown
    try {
      msg = JSON.parse(line)
    } catch {
      return // PowerShell warnings and such
    }
    if (!msg || typeof msg !== 'object') return
    const { id, ...rest } = msg as { id?: unknown }
    if (typeof id !== 'number') return
    const w = this.waiting.get(id)
    if (!w) return
    this.waiting.delete(id)
    clearTimeout(w.timer)
    w.resolve(rest as HostReply)
  }

  private failAll(error: string, child?: HostChild): void {
    for (const [id, w] of this.waiting) {
      if (child && w.child !== child) continue
      clearTimeout(w.timer)
      w.resolve({ ok: false, error })
      this.waiting.delete(id)
    }
  }
}
