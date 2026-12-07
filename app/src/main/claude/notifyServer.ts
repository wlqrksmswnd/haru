import crypto from 'node:crypto'
import http from 'node:http'
import { parseClaudeEvent, type ClaudeEvent } from './events'

/** Stop input may carry the last answer; generous, but bounded. */
const MAX_BODY = 1024 * 1024
const stripBom = (s: string): string => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s)

export const newToken = (): string => crypto.randomBytes(24).toString('hex')

export type NotifyServer = { port: number; close: () => Promise<void> }

function tokenMatches(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error): void => {
      server.off('listening', onListening)
      reject(e)
    }
    const onListening = (): void => {
      server.off('error', onError)
      const addr = server.address()
      resolve(typeof addr === 'object' && addr ? addr.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}

/**
 * Local-only endpoint for Claude Code hooks. Requests need Haru's token, and any request with
 * an Origin header (a web page) is refused, so nothing but the hook can raise a notice.
 * A busy port moves to the next one (up to `tries`); the caller rewrites the hooks then.
 */
export async function startNotifyServer(opts: {
  token: string
  port: number
  onEvent: (e: ClaudeEvent) => void
  /**
   * Stage 3.5-5: the background agent's PreToolUse hook (POST /agent/pretool). Gets the body and
   * the x-haru-agent-token header and returns the hook's JSON answer, or null to refuse (403).
   */
  onAgentTool?: (body: unknown, token: string | undefined) => object | null
  tries?: number
}): Promise<NotifyServer> {
  const server = http.createServer((req, res) => {
    const done = (code: number): void => {
      res.writeHead(code).end()
    }
    if (req.method !== 'POST') return done(405)
    const agentPath = (req.url ?? '').split('?')[0] === '/agent/pretool'
    if (
      req.headers.origin !== undefined ||
      (agentPath ? !opts.onAgentTool : !tokenMatches(req.headers['x-haru-token'], opts.token))
    ) {
      req.resume()
      return done(403)
    }
    const chunks: Buffer[] = []
    let size = 0
    let tooBig = false
    req.on('data', (c: Buffer) => {
      if (tooBig) return
      size += c.length
      if (size > MAX_BODY) {
        tooBig = true
        res.writeHead(413, { Connection: 'close' }).end()
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (tooBig) return
      let body: unknown = null
      try {
        body = JSON.parse(stripBom(Buffer.concat(chunks).toString('utf8')))
      } catch {
        // not JSON: nothing to show
      }
      if (agentPath) {
        const t = req.headers['x-haru-agent-token']
        let answer: object | null = null
        try {
          answer = opts.onAgentTool!(body, typeof t === 'string' ? t : undefined)
        } catch (err) {
          console.error('[haru] agent hook failed:', err)
        }
        if (answer === null) return done(403)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer))
        return
      }
      const e = parseClaudeEvent((req.url ?? '').split('?')[0], body)
      done(204)
      if (e) {
        try {
          opts.onEvent(e)
        } catch (err) {
          console.error('[haru] claude notice failed:', err)
        }
      }
    })
    req.on('error', () => {})
  })
  const tries = opts.tries ?? 10
  let port = opts.port
  for (let i = 0; ; i++) {
    try {
      port = await listen(server, port)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || i + 1 >= tries || port === 0)
        throw e
      port += 1
    }
  }
  return {
    port,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}
