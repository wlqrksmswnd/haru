import type { Exec } from '../shell'
import { killProcessTree } from '../tools/ports'
import { usesKey, withKey, type CachedTools, type IntegrationProblem, type IntegrationSpec } from './config'
import type { IntegrationKeys } from './keyStore'
import type { McpConnection } from './mcpConnection'

/** After the voice is ready, the enabled integrations are started this long later. */
export const START_DELAY_MS = 10_000
/** A call waits this long for its server to come up (connect + tool list). */
export const START_WAIT_MS = 20_000
/** One tool call. */
export const CALL_TIMEOUT_MS = 20_000
/** This many crashes within CRASH_WINDOW_MS and the integration rests until restarted from the tray. */
export const CRASH_LIMIT = 3
const CRASH_WINDOW_MS = 10 * 60_000

export type CachedToolsMap = Record<string, CachedTools>

export type CallResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'resting' | 'timeout' | 'failed' | 'unknown'; message: string }

export type ManagerDeps = {
  specs: () => IntegrationSpec[]
  problems: () => IntegrationProblem[]
  keys: Pick<IntegrationKeys, 'get'>
  /** connect() bound to its spawner, fetch and env; `onSpawn` is ConnectDeps.onSpawn */
  connect: (spec: IntegrationSpec, onSpawn: (pid: number) => void) => Promise<McpConnection>
  memory: { get(): CachedToolsMap; set(m: CachedToolsMap): void }
  now: () => number
  /** taskkill /T for the process tree of a stdio server (cmd.exe shims leave node behind) */
  exec: Exec
  /** masked lines about failures; console.error by default */
  log?: (line: string) => void
}

const SCHEMA_REJECTED = '도구 모양을 API가 받지 않아요'

type State = {
  conn: McpConnection | null
  /** the start in flight, shared by startAll and calls */
  starting: Promise<McpConnection> | null
  crashes: number[]
  resting: string | null
  lastError: string | null
}

type Started = { conn: McpConnection; tools: CachedTools['tools'] }

type Ready = { spec: IntegrationSpec; secrets: string[] }

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Every string the manager keeps or hands out goes through this: keys never leave as text. */
function mask(text: string, secrets: string[]): string {
  return secrets.reduce((s, x) => s.split(x).join('***'), text)
}

/** Keys in what a server sends back (tool lists, results) are masked too. */
function maskDeep<T>(v: T, secrets: string[]): T {
  if (typeof v === 'string') return mask(v, secrets) as T
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, secrets)) as T
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [mask(k, secrets), maskDeep(x, secrets)])
    ) as T
  }
  return v
}

class StartTimeout extends Error {}
/** The start was superseded by stopAll (game mode, quit): not a crash. */
class Stopped extends Error {}

/** Starts MCP servers, caches their tool lists, and rests the ones that keep dying. */
export class IntegrationManager {
  private readonly states = new Map<string, State>()
  /** pids of servers spawned by starts still in flight: stopAll kills them too */
  private readonly pending = new Set<number>()
  /** Bumped by stopAll: a start that began before it closes its server when it comes up. */
  private generation = 0
  private readonly log: (line: string) => void

  constructor(private readonly deps: ManagerDeps) {
    this.log = deps.log ?? ((l) => console.error(`[haru] ${l}`))
  }

  private state(name: string): State {
    let s = this.states.get(name)
    if (!s) {
      s = { conn: null, starting: null, crashes: [], resting: null, lastError: null }
      this.states.set(name, s)
    }
    return s
  }

  private spec(name: string): IntegrationSpec | undefined {
    return this.deps.specs().find((s) => s.name === name && s.enabled)
  }

  /** The spec with its key filled in, and every value that must be masked; null without a key. */
  private ready(spec: IntegrationSpec): Ready | null {
    const key = usesKey(spec) ? this.deps.keys.get(spec.name) : null
    const filled = withKey(spec, key)
    if (!filled) return null
    const values = Object.values(filled.kind === 'stdio' ? filled.env : filled.headers)
    const secrets = [...values, ...(key ? [key] : [])]
      .filter((s) => s !== '')
      .sort((a, b) => b.length - a.length)
    return { spec: filled, secrets }
  }

  private crashCount(s: State): number {
    const since = this.deps.now() - CRASH_WINDOW_MS
    s.crashes = s.crashes.filter((t) => t > since)
    return s.crashes.length
  }

  private crashed(spec: IntegrationSpec, s: State, message: string): void {
    s.lastError = message
    s.crashes.push(this.deps.now())
    const n = this.crashCount(s)
    this.log(`integration ${spec.name} failed: ${message}`)
    if (n >= CRASH_LIMIT) s.resting = `${n}번 죽음`
  }

  private async killPid(pid: number): Promise<void> {
    await killProcessTree(this.deps.exec, pid).catch((e) =>
      this.log(`integration stop failed: ${errText(e)}`)
    )
  }

  private async kill(conn: McpConnection): Promise<void> {
    // The tree first: close() kills cmd.exe alone and its node children would be orphaned
    if (conn.pid !== undefined) await this.killPid(conn.pid)
    await conn.close().catch(() => {})
  }

  /** Connect and refresh the tool cache; shared while in flight. Rejects with a masked message. */
  private start(spec: IntegrationSpec, r: Ready, s: State): Promise<McpConnection> {
    if (s.starting) return s.starting
    const gen = this.generation
    let pid: number | undefined
    const run = async (): Promise<Started> => {
      let conn: McpConnection
      try {
        conn = await this.deps.connect(r.spec, (p) => {
          pid = p
          this.pending.add(p)
        })
      } catch (err) {
        // connect() closed only the process it started (cmd.exe for npx): its children are left
        if (pid !== undefined) await this.killPid(pid)
        throw err
      }
      try {
        return { conn, tools: await conn.listTools() }
      } catch (err) {
        await this.kill(conn)
        throw err
      }
    }
    const started = run()
    void started.then(
      () => pid !== undefined && this.pending.delete(pid),
      () => pid !== undefined && this.pending.delete(pid)
    )
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new StartTimeout()), START_WAIT_MS)
    })
    const p = Promise.race([started, timeout])
      .then(({ conn, tools }) => {
        if (gen !== this.generation) {
          void this.kill(conn)
          throw new Stopped()
        }
        s.conn = conn
        s.lastError = null
        this.deps.memory.set({
          ...this.deps.memory.get(),
          [spec.name]: { fetchedAt: this.deps.now(), tools: maskDeep(tools, r.secrets) }
        })
        return conn
      })
      .catch((err: unknown) => {
        if (err instanceof StartTimeout) {
          // Hung: kill what it spawned; if it still comes up, that is not wanted either
          if (pid !== undefined && this.pending.delete(pid)) void this.killPid(pid)
          void started.then((x) => this.kill(x.conn), () => {})
        }
        if (err instanceof Stopped || gen !== this.generation) throw new Stopped()
        this.crashed(
          spec,
          s,
          err instanceof StartTimeout ? `${START_WAIT_MS / 1000}초 안에 켜지지 않았어요` : mask(errText(err), r.secrets)
        )
        throw err
      })
      .finally(() => {
        clearTimeout(timer)
        if (s.starting === p) s.starting = null
      })
    s.starting = p
    return p
  }

  async startAll(): Promise<void> {
    const jobs = this.deps.specs().flatMap((spec) => {
      if (!spec.enabled) return []
      const s = this.state(spec.name)
      const r = this.ready(spec)
      if (!r || s.resting || s.conn) return []
      return [this.start(spec, r, s)]
    })
    await Promise.allSettled(jobs)
  }

  async stopAll(): Promise<void> {
    this.generation++
    const conns: McpConnection[] = []
    for (const s of this.states.values()) {
      if (s.conn) conns.push(s.conn)
      s.conn = null
      s.starting = null
    }
    // Starts still in flight: their late connection is killed when it comes (generation check)
    const pids = [...this.pending]
    this.pending.clear()
    await Promise.all([...conns.map((c) => this.kill(c)), ...pids.map((p) => this.killPid(p))])
  }

  /** Tray "연동 다시 켜기": resting ones get another chance. */
  async restartAll(): Promise<void> {
    for (const s of this.states.values()) {
      s.resting = null
      s.crashes = []
      s.lastError = null
    }
    await this.stopAll()
    await this.startAll()
  }

  /** A new or removed key: only this integration is stopped and started again (resting ones too). */
  async restart(name: string): Promise<void> {
    const gen = this.generation
    const s = this.state(name)
    // A start in flight used the old key: let it finish, then take its server down
    if (s.starting) await s.starting.catch(() => {})
    // stopAll (game mode, quit) ran meanwhile: it took everything down, nothing is started again
    if (gen !== this.generation) return
    s.resting = null
    s.crashes = []
    s.lastError = null
    const conn = s.conn
    s.conn = null
    if (conn) await this.kill(conn)
    if (gen !== this.generation) return
    const spec = this.spec(name)
    const r = spec ? this.ready(spec) : null
    if (spec && r) await this.start(spec, r, s).catch(() => {})
  }

  /** Enabled, not resting, with a key if one is needed and a cached tool list (raw, untrimmed). */
  available(): { spec: IntegrationSpec; tools: CachedTools['tools'] }[] {
    const cache = this.deps.memory.get()
    return this.deps.specs().flatMap((spec) => {
      const cached = cache[spec.name]
      if (!spec.enabled || !cached || this.states.get(spec.name)?.resting) return []
      if (usesKey(spec) && !this.deps.keys.get(spec.name)) return []
      return [{ spec, tools: cached.tools }]
    })
  }

  async call(
    name: string,
    tool: string,
    args: Record<string, unknown>,
    onWaiting: () => void
  ): Promise<CallResult> {
    const spec = this.spec(name)
    if (!spec) return { ok: false, reason: 'unknown', message: `${name} 연동이 없어요` }
    const r = this.ready(spec)
    if (!r) return { ok: false, reason: 'unknown', message: `${spec.label}: 키가 없어요` }
    const s = this.state(name)
    const restingMsg = `${spec.label} 연동이 쉬는 중이에요. 트레이에서 다시 켤 수 있어요`
    const noAnswer = `${spec.label}이(가) 답하지 않아요`
    const stopped: CallResult = { ok: false, reason: 'failed', message: `${spec.label} 연동을 껐어요` }
    if (s.resting) return { ok: false, reason: 'resting', message: restingMsg }

    let conn = s.conn
    if (!conn) {
      onWaiting()
      try {
        conn = await this.start(spec, r, s)
      } catch (err) {
        if (err instanceof Stopped) return stopped
        if (err instanceof StartTimeout) return { ok: false, reason: 'timeout', message: noAnswer }
        return { ok: false, reason: 'failed', message: s.lastError ?? mask(errText(err), r.secrets) }
      }
    }

    const res = await conn.call(tool, args, CALL_TIMEOUT_MS)
    if (res.ok) return { ok: true, text: mask(res.text, r.secrets) }
    if (res.error === 'timeout') return { ok: false, reason: 'timeout', message: noAnswer }
    const message = mask(res.message, r.secrets)
    if (res.error === 'gone') {
      // stopAll (game mode, quit) already took it away and killed it: not a crash
      if (s.conn !== conn) return stopped
      s.conn = null
      this.crashed(spec, s, message)
      await this.kill(conn)
    }
    return { ok: false, reason: 'failed', message }
  }

  /** The API refused the request because of this integration's tool schemas: it rests. */
  markSchemaRejected(name: string): void {
    const s = this.state(name)
    s.resting = SCHEMA_REJECTED
    const conn = s.conn
    s.conn = null
    if (conn) void this.kill(conn)
  }

  /** One line per integration for the tray's log panel; keys are never in them. */
  statusLines(): string[] {
    const cache = this.deps.memory.get()
    const lines = this.deps.specs().map((spec) => {
      const s = this.states.get(spec.name)
      const r = spec.enabled ? this.ready(spec) : null
      const line = ((): string => {
        if (!spec.enabled) return `${spec.label}: 꺼 둠`
        if (!r) return `${spec.label}: 키가 없어요`
        if (s?.resting) return `${spec.label}: 쉬는 중(${s.resting})`
        if (s?.conn) return `${spec.label}: 켜짐, 도구 ${cache[spec.name]?.tools.length ?? 0}개`
        if (s?.starting) return `${spec.label}: 켜는 중`
        const saved = cache[spec.name] ? `, 저장된 도구 ${cache[spec.name].tools.length}개` : ''
        const last = s?.lastError ? ` (마지막 오류: ${s.lastError})` : ''
        return `${spec.label}: 꺼져 있음${saved}${last}`
      })()
      return r ? mask(line, r.secrets) : line
    })
    return [...lines, ...this.deps.problems().map((p) => `${p.name}: ${p.reason}`)]
  }
}
