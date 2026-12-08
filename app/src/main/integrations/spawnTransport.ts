import path from 'node:path'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { JSONRPCMessageSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { IntegrationSpec } from './config'
import type { McpChild, McpSpawner } from './mcpSpawner'

export type StdioSpec = Extract<IntegrationSpec, { kind: 'stdio' }>

/** npx·uvx are .cmd shims on Windows: those (and bare names) start through cmd.exe. */
export function launchArgs(spec: StdioSpec): { file: string; args: string[] } {
  const ext = path.win32.extname(spec.command).toLowerCase()
  return ext === '' || ext === '.cmd' || ext === '.bat'
    ? { file: 'cmd.exe', args: ['/d', '/s', '/c', spec.command, ...spec.args] }
    : { file: spec.command, args: spec.args }
}

const BASE_ENV = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'TEMP',
  'TMP',
  'ProgramFiles',
  'ProgramData',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE'
]
const NEVER_PASSED = /^(ANTHROPIC_|CLAUDE)/i

/** The Windows basics from `base` plus the integration's own env; Haru's AI keys never pass. */
export function childEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of BASE_ENV) {
    // Windows names are case-insensitive (Path vs PATH)
    const v = base[name] ?? Object.entries(base).find(([k]) => k.toUpperCase() === name.toUpperCase())?.[1]
    if (v !== undefined) out[name] = v
  }
  for (const [k, v] of Object.entries(extra)) if (!NEVER_PASSED.test(k)) out[k] = v
  return out
}

const TAIL_LINES = 20

/** The SDK Transport over an injected McpSpawner: one JSON-RPC message per line. */
export class SpawnerTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage) => void

  private child: McpChild | null = null
  private closed = false
  private readonly tail: string[] = []
  private readonly secrets: string[]

  constructor(
    private readonly spawner: McpSpawner,
    private readonly file: string,
    private readonly args: string[],
    private readonly opts: { cwd?: string; env: Record<string, string> },
    /** values masked as *** in stderrTail (the integration's env values: keys may be among them) */
    secrets: string[]
  ) {
    this.secrets = secrets.filter((s) => s !== '').sort((a, b) => b.length - a.length)
  }

  /** The started child's pid (cmd.exe for .cmd shims): the manager kills its whole tree. */
  get pid(): number | undefined {
    return this.child?.pid
  }

  async start(): Promise<void> {
    if (this.child) throw new Error('already started')
    const child = this.spawner(this.file, this.args, this.opts)
    this.child = child
    if (child.pid === undefined) {
      this.closed = true
      throw new Error(`could not start ${this.file}`)
    }
    child.onLine((l) => this.receive(l))
    child.onErrLine((l) => {
      this.tail.push(l)
      if (this.tail.length > TAIL_LINES) this.tail.shift()
    })
    child.onExit(() => this.finish())
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (!this.child || this.closed) throw new Error('not connected')
    this.child.write(JSON.stringify(message))
  }

  async close(): Promise<void> {
    if (!this.child || this.closed) return
    this.child.kill()
    this.finish()
  }

  /** The server's last stderr lines with secrets masked, for error reasons. */
  stderrTail(): string {
    return this.tail.map((l) => this.secrets.reduce((s, x) => s.split(x).join('***'), l)).join('\n')
  }

  private receive(line: string): void {
    if (line.trim() === '') return
    let message: JSONRPCMessage
    try {
      message = JSONRPCMessageSchema.parse(JSON.parse(line))
    } catch (err) {
      this.onerror?.(err instanceof Error ? err : new Error(String(err)))
      return
    }
    this.onmessage?.(message)
  }

  private finish(): void {
    if (this.closed) return
    this.closed = true
    this.onclose?.()
  }
}
