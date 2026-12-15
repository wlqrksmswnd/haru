import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

/**
 * followup: the short listen after a card that waits for an answer (no wake word needed).
 * session: an utterance heard while Haru stays beside the user (continuous listening); numbered by seq.
 */
export type TranscriptSource = 'hotkey' | 'wake' | 'followup' | 'dictation' | 'session'
export type WakeState = 'on' | 'off' | 'unavailable'
/**
 * Why a transcript is empty: no speech start heard / Whisper read nothing / a hallucination dropped /
 * a session utterance thrown away unread (waiting line full).
 */
export type EmptyReason = 'no_speech_start' | 'whisper_empty' | 'hallucination' | 'dropped'
const EMPTY_REASONS: ReadonlySet<string> = new Set(['no_speech_start', 'whisper_empty', 'hallucination', 'dropped'])
export type WakeSettings = { enabled: boolean; threshold: number }

export type VoiceEvent =
  | { type: 'ready'; device: string }
  | { type: 'listening' }
  /** A session utterance began. seq counts per session and restarts at 1 with each new session or process. */
  | { type: 'speechStart'; seq: number }
  /** Text read so far while recording (sherpa, may be wrong); only between listening and transcript. */
  | { type: 'partial'; text: string; seq?: number }
  /** Recording over, before Whisper: sherpa's final live text ("" when it has none). Never for dictation. */
  | { type: 'speechEnd'; partial: string; source: TranscriptSource; seq?: number }
  | { type: 'transcript'; text: string; source: TranscriptSource; empty?: EmptyReason; seq?: number }
  /** The session is on/off. off WITH a reason ("mic", "error", "unavailable") ended or never started on its own. */
  | { type: 'sessionStatus'; on: boolean; reason?: string }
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
  return v === 'wake' || v === 'followup' || v === 'dictation' || v === 'session' ? v : 'hotkey'
}

/** A valid seq is a positive integer. */
function seqOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined
}

/** An event of continuous listening: speechStart, sessionStatus, or anything carrying a seq. */
export type SessionEvent =
  | Extract<VoiceEvent, { type: 'speechStart' | 'sessionStatus' }>
  | (Extract<VoiceEvent, { type: 'partial' | 'speechEnd' | 'transcript' }> & { seq: number })

export function isSessionEvent(e: VoiceEvent): e is SessionEvent {
  return e.type === 'speechStart' || e.type === 'sessionStatus' || ('seq' in e && e.seq !== undefined)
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
    case 'speechStart': {
      const seq = seqOf(o.seq)
      return o.source === 'session' && seq !== undefined ? { type: 'speechStart', seq } : null
    }
    case 'partial': {
      if (typeof o.text !== 'string') return null
      if (o.source !== 'session') return { type: 'partial', text: o.text }
      const seq = seqOf(o.seq)
      return seq === undefined ? null : { type: 'partial', text: o.text, seq }
    }
    case 'speechEnd': {
      if (typeof o.partial !== 'string') return null
      const source = sourceOf(o.source)
      if (source !== 'session') return { type: 'speechEnd', partial: o.partial, source }
      const seq = seqOf(o.seq)
      return seq === undefined ? null : { type: 'speechEnd', partial: o.partial, source, seq }
    }
    case 'transcript': {
      if (typeof o.text !== 'string') return null
      const t: VoiceEvent = { type: 'transcript', text: o.text, source: sourceOf(o.source) }
      if (t.source === 'session') {
        const seq = seqOf(o.seq)
        if (seq === undefined) return null
        t.seq = seq
      }
      if (typeof o.empty === 'string' && EMPTY_REASONS.has(o.empty)) t.empty = o.empty as EmptyReason
      return t
    }
    case 'sessionStatus': {
      if (typeof o.on !== 'boolean') return null
      return typeof o.reason === 'string'
        ? { type: 'sessionStatus', on: o.on, reason: o.reason }
        : { type: 'sessionStatus', on: o.on }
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
  /** Whether the user wants the session on, and whether the first start should carry the sound before it. */
  private wishOn = false
  private wishCarry = false
  /** What the current process was last told (a fresh process is off). Only on/off, so the same wish is not sent twice. */
  private sentOn = false
  /** A ready has been seen: later processes are restarts, which never carry. */
  private everReady = false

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
   * Continuous listening on/off. The wish is remembered: sent now if ready, else on the next ready
   * (and again after a restart or retry, without carry). The same on/off is not sent twice.
   * pause(), giving up and a session that ended by itself (sessionStatus off with a reason) forget it.
   */
  setSession(on: boolean, carry = false): void {
    if (this.disposed) return
    this.wishOn = on
    this.wishCarry = on && carry
    if (this.ready) this.sendSession(this.wishCarry)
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
    this.wishOn = false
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
    this.sentOn = false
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

  private sendSession(carry: boolean): void {
    if (!this.proc || this.sentOn === this.wishOn) return
    this.sentOn = this.wishOn
    this.proc.write(
      `${JSON.stringify(this.wishOn ? { cmd: 'session', on: true, carry } : { cmd: 'session', on: false })}\n`
    )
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
    this.sentOn = false
    p.onLine((line) => {
      if (this.proc !== p) return
      const ev = parseEvent(line)
      if (!ev) return
      if (ev.type === 'ready') {
        this.ready = true
        const w = this.opts.wakeSettings?.()
        if (w) this.sendWake(w)
        this.sendHints()
        this.sendSession(this.wishCarry && !this.everReady)
        this.everReady = true
      }
      if (ev.type === 'sessionStatus' && !ev.on && ev.reason !== undefined) {
        // Ended (or never started) on its own: a later setSession(true) must send again
        this.wishOn = false
        this.sentOn = false
      }
      if (isSessionEvent(ev)) {
        this.onEvent(ev) // these never touch busy or following
        return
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
    this.sentOn = false
    this.proc = null
    if (recent) {
      this.givenUp = true
      this.wishOn = false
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
