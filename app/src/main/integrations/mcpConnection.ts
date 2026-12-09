import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { CachedTools, IntegrationSpec } from './config'
import type { McpSpawner } from './mcpSpawner'
import { SpawnerTransport, childEnv, launchArgs } from './spawnTransport'

export type CallResult =
  | { ok: true; text: string }
  | { ok: false; error: 'timeout' | 'tool' | 'gone'; message: string }

export type McpConnection = {
  /** stdio only: the launched process, whose tree is killed on stop (close() alone leaves npx's node). */
  pid?: number
  /** False once the connection closed (the server died or was closed): a call would send nothing. */
  alive(): boolean
  listTools(): Promise<CachedTools['tools']>
  call(tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<CallResult>
  close(): Promise<void>
}

export type ConnectDeps = {
  spawner: McpSpawner
  fetch: typeof fetch
  env: NodeJS.ProcessEnv
  /** Told the pid as soon as a stdio server is spawned, so a failed or hung start can be killed. */
  onSpawn?: (pid: number) => void
}

/** A server that keeps handing back cursors should not keep Haru listing forever. */
const MAX_PAGES = 10

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** One MCP server, local (stdio through the spawner) or remote (Streamable HTTP through fetch). */
export async function connect(spec: IntegrationSpec, deps: ConnectDeps): Promise<McpConnection> {
  // No capabilities: the server may not ask for sampling, elicitation or roots
  const client = new Client({ name: 'haru', version: '1.0.0' }, { capabilities: {} })
  let stderrTail = (): string => ''
  let pid = (): number | undefined => undefined
  let transport: SpawnerTransport | StreamableHTTPClientTransport
  if (spec.kind === 'stdio') {
    const { file, args } = launchArgs(spec)
    const spawner: McpSpawner = (f, a, o) => {
      const child = deps.spawner(f, a, o)
      if (child.pid !== undefined) deps.onSpawn?.(child.pid)
      return child
    }
    const t = new SpawnerTransport(
      spawner,
      file,
      args,
      { ...(spec.cwd ? { cwd: spec.cwd } : {}), env: childEnv(deps.env, spec.env) },
      Object.values(spec.env)
    )
    stderrTail = () => t.stderrTail()
    pid = () => t.pid
    transport = t
  } else {
    transport = new StreamableHTTPClientTransport(new URL(spec.url), {
      requestInit: { headers: spec.headers },
      fetch: deps.fetch
    })
  }
  const withTail = (message: string): string => {
    const tail = stderrTail()
    return tail ? `${message}\n${tail}` : message
  }

  let closed = false
  client.onclose = () => {
    closed = true
  }
  try {
    await client.connect(transport)
  } catch (err) {
    await client.close().catch(() => {})
    throw new Error(withTail(errText(err)))
  }

  return {
    pid: pid(),
    alive: () => !closed,
    async listTools() {
      const out: CachedTools['tools'] = []
      let cursor: string | undefined
      for (let page = 0; page < MAX_PAGES; page++) {
        const r = await client.listTools(cursor ? { cursor } : undefined)
        for (const t of r.tools) {
          const a = t.annotations
          out.push({
            name: t.name,
            description: t.description ?? '',
            inputSchema: t.inputSchema as Record<string, unknown>,
            ...(typeof a?.readOnlyHint === 'boolean' ? { readOnlyHint: a.readOnlyHint } : {}),
            ...(typeof a?.destructiveHint === 'boolean' ? { destructiveHint: a.destructiveHint } : {})
          })
        }
        cursor = r.nextCursor
        if (!cursor) break
      }
      return out
    },

    async call(tool, args, timeoutMs) {
      const gone = (message: string): CallResult => ({ ok: false, error: 'gone', message: withTail(message) })
      if (closed) return gone('connection closed')
      try {
        const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: timeoutMs })
        const blocks = Array.isArray(r.content) ? (r.content as { type: string; text?: unknown }[]) : []
        const text = blocks
          .filter((b) => b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text as string)
          .join('\n')
        return r.isError ? { ok: false, error: 'tool', message: text } : { ok: true, text }
      } catch (err) {
        if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) {
          return { ok: false, error: 'timeout', message: errText(err) }
        }
        if (closed || (err instanceof McpError && err.code === ErrorCode.ConnectionClosed)) {
          return gone(errText(err))
        }
        return { ok: false, error: 'tool', message: errText(err) }
      }
    },

    async close() {
      await client.close()
    }
  }
}
