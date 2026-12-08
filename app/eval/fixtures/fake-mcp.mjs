// A tiny MCP server for tests: newline-delimited JSON-RPC over stdio, no SDK.
// `node fake-mcp.mjs [--slow] [--crash]`: --slow answers tools/call 30 s late, --crash exits on the
// first tools/call (after one stderr line that carries FAKE_KEY, to test masking).
// Tests can also import fakeMcp() and drive it in-process.
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

// LATEST_PROTOCOL_VERSION of @modelcontextprotocol/sdk 1.32.2
const PROTOCOL_VERSION = '2025-11-25'
const SLOW_MS = 30_000

const obj = (props) => ({ type: 'object', properties: props, required: Object.keys(props) })
const str = { type: 'string' }

export const TOOLS = [
  {
    name: 'get_weather',
    description: '도시의 날씨를 알려 줘요',
    inputSchema: obj({ city: str }),
    annotations: { readOnlyHint: true }
  },
  { name: 'create_note', description: '메모를 만들어요', inputSchema: obj({ title: str }) },
  { name: 'send_message', description: '메시지를 보내요', inputSchema: obj({ to: str, text: str }) }
]

const answer = (name, args) => {
  if (name === 'get_weather') return `${args.city} 맑음 3도`
  if (name === 'create_note') return `메모 "${args.title}"를 만들었어요`
  if (name === 'send_message') return `${args.to}에게 보냈어요`
  return null
}

/**
 * @param {{ slow: boolean, crash: boolean }} flags
 * @param {Record<string, string | undefined>} env
 * @param {(msg: object) => void} out one JSON-RPC message to stdout
 * @param {(line: string) => void} err one line to stderr
 * @param {(code: number) => void} exit
 */
export function fakeMcp(flags, env, out, err, exit) {
  const timers = new Set()
  const reply = (id, result) => out({ jsonrpc: '2.0', id, result })

  const call = (id, params) => {
    if (flags.crash) {
      err(`crashing, FAKE_KEY=${env.FAKE_KEY ?? ''}`)
      exit(1)
      return
    }
    const run = () => {
      const text = answer(params?.name, params?.arguments ?? {})
      reply(
        id,
        text === null
          ? { content: [{ type: 'text', text: `no tool ${params?.name}` }], isError: true }
          : { content: [{ type: 'text', text }] }
      )
    }
    if (!flags.slow) return run()
    const t = setTimeout(() => {
      timers.delete(t)
      run()
    }, SLOW_MS)
    timers.add(t)
  }

  return {
    line(l) {
      let msg
      try {
        msg = JSON.parse(l)
      } catch {
        return
      }
      // Notifications (initialized, cancelled) and responses carry no request to answer
      if (msg?.id === undefined || typeof msg.method !== 'string') return
      const { id, method, params } = msg
      if (method === 'initialize') {
        reply(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'fake-mcp', version: '1.0.0' }
        })
      } else if (method === 'tools/list') reply(id, { tools: TOOLS })
      else if (method === 'tools/call') call(id, params)
      else if (method === 'ping') reply(id, {})
      else out({ jsonrpc: '2.0', id, error: { code: -32601, message: `no method ${method}` } })
    },
    stop() {
      timers.forEach(clearTimeout)
      timers.clear()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flags = { slow: process.argv.includes('--slow'), crash: process.argv.includes('--crash') }
  const server = fakeMcp(
    flags,
    process.env,
    (m) => process.stdout.write(JSON.stringify(m) + '\n'),
    (l) => process.stderr.write(l + '\n'),
    (code) => process.stderr.write('', () => process.exit(code))
  )
  process.stdin.setEncoding('utf8')
  createInterface({ input: process.stdin }).on('line', (l) => server.line(l))
  // stdin closes when the client goes: drop waiting replies so the process can end
  process.stdin.on('end', () => server.stop())
}
