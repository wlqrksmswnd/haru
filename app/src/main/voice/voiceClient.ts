import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

/** followup: the short listen after a card that waits for an answer (no wake word needed). */
export type TranscriptSource = 'hotkey' | 'wake' | 'followup' | 'dictation'
export type WakeState = 'on' | 'off' | 'unavailable'
/** Why a transcript is empty: no speech start heard / Whisper read nothing / a hallucination dropped. */
export type EmptyReason = 'no_speech_start' | 'whisper_empty' | 'hallucination'
const EMPTY_REASONS: ReadonlySet<string> = new Set(['no_speech_start', 'whisper_empty', 'hallucination'])
export type WakeSettings = { enabled: boolean; threshold: number }

export type VoiceEvent =
  | { type: 'ready'; device: string }
  | { type: 'listening' }
  /** Text read so far while recording (sherpa, may be wrong); only between listening and transcript. */
  | { type: 'partial'; text: string }
  /** Recording over, before Whisper: sherpa's final live text ("" when it has none). Never for dictation. */
  | { type: 'speechEnd'; partial: string; source: TranscriptSource }
  | { type: 'transcript'; text: string; source: TranscriptSource; empty?: EmptyReason }
  | { type: 'wake'; score: number }
  | { type: 'wakeStatus'; state: WakeState; reason?: string }
  | { type: 'error'; message: string }
  | { type: 'crashed' }
  /** Crashed twice within a minute; nothing restarts until retry(). */
  | { type: 'gaveUp' }

export type ProcLike = {
  write(line: string): void
  onLine(cb: (l: string) => void): void
  onExit(cb: (code: number | null) => void): void
  kill(): void
}

const RESTART_WINDOW_MS = 60_000

function sourceOf(v: unknown): TranscriptSource {
  return v === 'wake' || v === 'followup' || v === 'dictation' ? v : 'hotkey'
}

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
    case 'partial':
      return typeof o.text === 'string' ? { type: 'partial', text: o.text } : null
    case 'speechEnd':
      return typeof o.partial === 'string' ? { type: 'speechEnd', partial: o.partial, source: sourceOf(o.source) } : null
    case 'transcript': {
      if (typeof o.text !== 'string') return null
      const t: VoiceEvent = { type: 'transcript', text: o.text, source: sourceOf(o.source) }
      if (typeof o.empty === 'string' && EMPTY_REASONS.has(o.empty)) t.empty = o.empty as EmptyReason
      return t
    }
    case 'wake':
      return typeof o.score === 'number' && Number.isFinite(o.score)
        ? { type: 'wake', score: o.score }
        : null
    case 'wakeStatus': {
      if (o.state !== 'on' && o.state !== 'off' && o.state !== 'unavailable') return null
      return typeof o.reason === 'string'
        ? { type: 'wakeStatus', state: o.state, reason: o.reason }
        : { type: 'wakeStatus', state: o.state }
    }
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
  private givenUp = false
  /** Stopped on purpose (game mode): no process, nothing restarts until resume(). */
  private paused = false
  /** A recording is under way (listen sent, or wake heard) and its transcript/error has not come back yet. */
  private busy = false
  /** The recording under way is a follow-up; a hotkey press makes it a hotkey one ('takenOver'). */
  private following: 'no' | 'yes' | 'takenOver' = 'no'
  private wake: WakeState = 'off'
  /** Last hint words given; sent on every ready so a restarted process gets them too. */
  private hints: string[] | null = null

  constructor(
    private readonly start: () => ProcLike,
    private readonly onEvent: (e: VoiceEvent) => void,
    private readonly opts: { now?: () => number; wakeSettings?: () => WakeSettings } = {}
  ) {
    this.spawnProc()
  }

  get isReady(): boolean {
    return this.ready
  }

  get hasGivenUp(): boolean {
    return this.givenUp
  }

  /** Last wake word state reported by the voice process ('off' until it says otherwise). */
  get wakeState(): WakeState {
    return this.wake
  }

  /** Pushes new wake settings now if ready; otherwise the next ready sends opts.wakeSettings. */
  setWake(s: WakeSettings): void {
    if (this.ready) this.sendWake(s)
  }

  /**
   * Whisper hint words. Sent now if ready, else on the next ready (and again after a restart).
   * Returns false, sending nothing, when the list is the same as last time.
   */
  setHints(words: string[]): boolean {
    if (this.hints && JSON.stringify(this.hints) === JSON.stringify(words)) return false
    this.hints = [...words]
    if (this.ready) this.sendHints()
    return true
  }

  /**
   * Starts one recording. False (and nothing sent) when not ready or already recording, except
   * during a follow-up: that recording becomes this hotkey one (its transcript says hotkey).
   */
  listen(): boolean {
    if (this.following === 'yes') {
      this.following = 'takenOver'
      return true
    }
    if (!this.ready || !this.proc || this.busy) return false
    this.busy = true
    this.proc.write('{"cmd":"listen"}\n')
    return true
  }

  /** Starts a follow-up recording (an answer to a card, no wake word). Refused like listen(). */
  followUp(): boolean {
    if (!this.ready || !this.proc || this.busy) return false
    this.busy = true
    this.following = 'yes'
    this.proc.write('{"cmd":"listen","followup":true}\n')
    return true
  }

  /** Starts one long recording for dictation ("받아써줘"). Refused like listen(). */
  dictate(): boolean {
    if (!this.ready || !this.proc || this.busy) return false
    this.busy = true
    this.proc.write('{"cmd":"listen","dictation":true}\n')
    return true
  }

  /** A follow-up recording is under way and no hotkey took it over. */
  get isFollowingUp(): boolean {
    return this.following === 'yes'
  }

  get isPaused(): boolean {
    return this.paused
  }

  /**
   * Game mode: shut the voice process down so its models leave GPU memory and the mic is let
   * go. Its exit is no crash. resume() starts a fresh process (models load again, ~5 s).
   */
  pause(): void {
    if (this.disposed || this.paused) return
    this.paused = true
    this.stopProc()
  }

  resume(): void {
    if (this.disposed || !this.paused) return
    this.paused = false
    this.lastCrashAt = null
    this.givenUp = false
    this.spawnProc()
  }

  /** Manual restart (tray): forget recent crashes and start a fresh process. */
  retry(): void {
    if (this.disposed || this.paused) return
    const old = this.proc
    this.proc = null // its exit and lines are ignored from here on
    old?.kill()
    this.lastCrashAt = null
    this.givenUp = false
    this.spawnProc()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopProc()
  }

  /** Asks the process to shut down and kills it; its exit is ignored from here on. */
  private stopProc(): void {
    this.ready = false
    this.busy = false
    this.following = 'no'
    this.wake = 'off'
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

  private sendHints(): void {
    if (this.hints) this.proc?.write(`${JSON.stringify({ cmd: 'hints', words: this.hints })}\n`)
  }

  private sendWake(s: WakeSettings): void {
    this.proc?.write(`${JSON.stringify({ cmd: 'wake', enabled: s.enabled, threshold: s.threshold })}\n`)
  }

  private spawnProc(): void {
    const p = this.start()
    this.proc = p
    this.ready = false
    this.busy = false
    this.following = 'no'
    this.wake = 'off'
    p.onLine((line) => {
      if (this.proc !== p) return
      const ev = parseEvent(line)
      if (!ev) return
      if (ev.type === 'ready') {
        this.ready = true
        const w = this.opts.wakeSettings?.()
        if (w) this.sendWake(w)
        this.sendHints()
      }
      if (ev.type === 'wake' || ev.type === 'listening') this.busy = true
      let out = ev
      if (ev.type === 'speechEnd' && this.following === 'takenOver') out = { ...ev, source: 'hotkey' }
      if (ev.type === 'transcript' || ev.type === 'error') {
        if (ev.type === 'transcript' && this.following === 'takenOver') {
          out = { ...ev, source: 'hotkey' }
        }
        this.busy = false
        this.following = 'no'
      }
      if (ev.type === 'wakeStatus') this.wake = ev.state
      this.onEvent(out)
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
    this.busy = false
    this.following = 'no'
    this.wake = 'off'
    this.proc = null
    if (recent) {
      this.givenUp = true
      this.onEvent({ type: 'gaveUp' })
      return
    }
    this.onEvent({ type: 'crashed' })
    if (!this.disposed) this.spawnProc()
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
