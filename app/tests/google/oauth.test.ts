import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  GoogleAuthError,
  SCOPES,
  OPTIONAL_SCOPES,
  authUrl,
  exchangeCode,
  parseClientFile,
  pkcePair,
  refreshAccess,
  revokeToken,
  waitForCode,
  type Listen
} from '../../src/main/google/oauth'

const client = { clientId: 'id.apps.googleusercontent.com', clientSecret: 'sec' }

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('parseClientFile', () => {
  it('reads a desktop client file', () => {
    const text = JSON.stringify({ installed: { client_id: 'a', client_secret: 'b' } })
    expect(parseClientFile(text)).toEqual({ clientId: 'a', clientSecret: 'b' })
  })
  it('rejects web clients, broken JSON and empty values', () => {
    expect(parseClientFile(JSON.stringify({ web: { client_id: 'a', client_secret: 'b' } }))).toBe(
      null
    )
    expect(parseClientFile('{')).toBe(null)
    expect(parseClientFile(JSON.stringify({ installed: { client_id: '', client_secret: 'b' } }))).toBe(
      null
    )
  })
})

describe('pkcePair', () => {
  it('challenge is the base64url sha256 of the verifier', () => {
    const { verifier, challenge } = pkcePair()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
  })
})

describe('authUrl', () => {
  it('has the PKCE, offline and consent parameters', () => {
    const u = new URL(authUrl(client, 'http://127.0.0.1:5000', 'chal', 'st'))
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const q = u.searchParams
    expect(q.get('client_id')).toBe(client.clientId)
    expect(q.get('response_type')).toBe('code')
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:5000')
    expect(q.get('scope')).toBe([...SCOPES, ...OPTIONAL_SCOPES].join(' '))
    expect(q.get('code_challenge')).toBe('chal')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('access_type')).toBe('offline')
    expect(q.get('prompt')).toBe('consent')
    expect(q.get('state')).toBe('st')
  })
  it('asks for gmail read-only and calendar events', () => {
    expect(SCOPES).toEqual([
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/calendar.events'
    ])
  })
})

describe('token endpoint', () => {
  it('exchangeCode posts the code with verifier and secret', async () => {
    const f = vi.fn(async () =>
      jsonResponse(200, { access_token: 'at', expires_in: 3599, refresh_token: 'rt' })
    )
    const t = await exchangeCode(f, client, 'c0de', 'ver', 'http://127.0.0.1:1', 1000)
    expect(t).toEqual({ accessToken: 'at', expiresAt: 1000 + 3599_000, refreshToken: 'rt' })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://oauth2.googleapis.com/token')
    expect(init.method).toBe('POST')
    const body = new URLSearchParams(String(init.body))
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('c0de')
    expect(body.get('code_verifier')).toBe('ver')
    expect(body.get('client_secret')).toBe('sec')
    expect(body.get('redirect_uri')).toBe('http://127.0.0.1:1')
  })
  it('refreshAccess returns a new access token', async () => {
    const f = vi.fn(async () => jsonResponse(200, { access_token: 'at2', expires_in: 100 }))
    expect(await refreshAccess(f, client, 'rt', 0)).toEqual({
      accessToken: 'at2',
      expiresAt: 100_000
    })
    const body = new URLSearchParams(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.get('grant_type')).toBe('refresh_token')
    expect(body.get('refresh_token')).toBe('rt')
  })
  it('refreshAccess: invalid_grant is a GoogleAuthError', async () => {
    const f = vi.fn(async () => jsonResponse(400, { error: 'invalid_grant' }))
    const err = await refreshAccess(f, client, 'rt', 0).catch((e) => e)
    expect(err).toBeInstanceOf(GoogleAuthError)
    expect(err.code).toBe('invalid_grant')
  })
  it('refreshAccess: a server error is a plain error', async () => {
    const f = vi.fn(async () => jsonResponse(500, {}))
    const err = await refreshAccess(f, client, 'rt', 0).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(GoogleAuthError)
  })
  it('revokeToken never throws', async () => {
    const f = vi.fn(async () => {
      throw new Error('offline')
    })
    await expect(revokeToken(f, 'rt')).resolves.toBeUndefined()
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toContain(
      'https://oauth2.googleapis.com/revoke'
    )
  })
})

describe('waitForCode', () => {
  function fakeListen(): {
    listen: Listen
    hit: (query: string) => { status: number; html: string }
    closed: () => boolean
  } {
    let handler: Parameters<Listen>[0] = () => {}
    let closed = false
    const listen: Listen = async (h) => {
      handler = h
      return { port: 5123, close: () => (closed = true) }
    }
    return {
      listen,
      hit: (query) => {
        let out = { status: 0, html: '' }
        handler(new URL(`http://127.0.0.1:5123/${query}`), (status, html) => (out = { status, html }))
        return out
      },
      closed: () => closed
    }
  }

  it('resolves the code when the state matches', async () => {
    const l = fakeListen()
    const w = waitForCode(l.listen, 'st', 60_000)
    expect(await w.redirectUri).toBe('http://127.0.0.1:5123')
    const wrong = l.hit('?state=other&code=x')
    expect(wrong.status).toBe(400)
    const ok = l.hit('?state=st&code=c0de')
    expect(ok.status).toBe(200)
    expect(ok.html).toContain('하루에 연결했어요')
    expect(await w.code).toBe('c0de')
    expect(l.closed()).toBe(true)
  })
  it('rejects when the user denies', async () => {
    const l = fakeListen()
    const w = waitForCode(l.listen, 'st', 60_000)
    await w.redirectUri
    l.hit('?state=st&error=access_denied')
    await expect(w.code).rejects.toThrow('denied')
  })
  it('rejects after the timeout and closes', async () => {
    vi.useFakeTimers()
    try {
      const l = fakeListen()
      const w = waitForCode(l.listen, 'st', 1000)
      await w.redirectUri
      const rejected = expect(w.code).rejects.toThrow('timeout')
      await vi.advanceTimersByTimeAsync(1000)
      await rejected
      expect(l.closed()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
