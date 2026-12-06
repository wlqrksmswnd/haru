import { describe, expect, it, vi } from 'vitest'
import { GoogleClient, NotConnectedError } from '../../src/main/google/client'
import type { Fetch } from '../../src/main/google/oauth'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type Route = (url: string, init?: RequestInit) => Response
function setup(route: Route, refresh: string | null = 'rt') {
  let now = 0
  const calls: { url: string; init?: RequestInit }[] = []
  const fetch: Fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return route(url, init)
  })
  const store = { load: vi.fn(() => refresh), save: vi.fn(() => true), clear: vi.fn() }
  const onExpired = vi.fn()
  const c = new GoogleClient({
    fetch,
    client: () => ({ clientId: 'id', clientSecret: 's' }),
    store,
    now: () => now,
    onExpired
  })
  return { c, calls, store, onExpired, setNow: (n: number) => (now = n) }
}
const isToken = (url: string): boolean => url.startsWith('https://oauth2.googleapis.com/token')

describe('GoogleClient', () => {
  it('refreshes first, then calls with the bearer token', async () => {
    const s = setup((url) =>
      isToken(url) ? json(200, { access_token: 'at', expires_in: 3600 }) : json(200, { ok: 1 })
    )
    expect(s.c.state).toBe('connected')
    expect(await s.c.get('https://api/x')).toEqual({ ok: 1 })
    const api = s.calls.find((x) => x.url === 'https://api/x')!
    expect((api.init?.headers as Record<string, string>).authorization).toBe('Bearer at')
    await s.c.get('https://api/x')
    expect(s.calls.filter((x) => isToken(x.url))).toHaveLength(1) // cached
  })

  it('refreshes again a minute before expiry', async () => {
    const s = setup((url) =>
      isToken(url) ? json(200, { access_token: 'at', expires_in: 3600 }) : json(200, {})
    )
    await s.c.get('https://api/x')
    s.setNow(3600_000 - 59_000)
    await s.c.get('https://api/x')
    expect(s.calls.filter((x) => isToken(x.url))).toHaveLength(2)
  })

  it('on 401 refreshes once and retries; a second 401 throws', async () => {
    let n = 0
    const s = setup((url) => {
      if (isToken(url)) return json(200, { access_token: `at${++n}`, expires_in: 3600 })
      return json(401, {})
    })
    await expect(s.c.get('https://api/x')).rejects.toThrow('401')
    expect(s.calls.filter((x) => isToken(x.url))).toHaveLength(2)
    expect(s.calls.filter((x) => x.url === 'https://api/x')).toHaveLength(2)
  })

  it('invalid_grant marks it expired and tells once', async () => {
    const s = setup((url) =>
      isToken(url) ? json(400, { error: 'invalid_grant' }) : json(200, {})
    )
    await expect(s.c.get('https://api/x')).rejects.toBeInstanceOf(NotConnectedError)
    await expect(s.c.get('https://api/x')).rejects.toBeInstanceOf(NotConnectedError)
    expect(s.c.state).toBe('expired')
    expect(s.onExpired).toHaveBeenCalledTimes(1)
    expect(s.store.clear).not.toHaveBeenCalled()
  })

  it('without a token it is disconnected', async () => {
    const s = setup(() => json(200, {}), null)
    expect(s.c.state).toBe('disconnected')
    await expect(s.c.get('https://api/x')).rejects.toBeInstanceOf(NotConnectedError)
    expect(s.calls).toHaveLength(0)
  })

  it('connected() saves the refresh token and uses the access token', async () => {
    const s = setup(() => json(200, { a: 1 }), null)
    expect(s.c.connected({ accessToken: 'fresh', expiresAt: 3600_000, refreshToken: 'r2' })).toBe(
      true
    )
    expect(s.store.save).toHaveBeenCalledWith('r2')
    expect(s.c.state).toBe('connected')
    await s.c.post('https://api/y', { t: 1 })
    const y = s.calls[0]
    expect((y.init?.headers as Record<string, string>).authorization).toBe('Bearer fresh')
    expect(y.init?.method).toBe('POST')
    expect(y.init?.body).toBe('{"t":1}')
  })

  it('disconnect revokes (even if that fails) and clears', async () => {
    const s = setup((url) => {
      if (url.includes('revoke')) throw new Error('offline')
      return json(200, {})
    })
    await s.c.disconnect()
    expect(s.calls.some((x) => x.url.includes('revoke'))).toBe(true)
    expect(s.store.clear).toHaveBeenCalled()
    expect(s.c.state).toBe('disconnected')
  })

  it('an API error carries the status', async () => {
    const s = setup((url) =>
      isToken(url) ? json(200, { access_token: 'at', expires_in: 3600 }) : json(503, {})
    )
    await expect(s.c.get('https://api/x')).rejects.toThrow('503')
  })
})

describe('GoogleClient patch and delete (stage 3.5-4)', () => {
  it('patch sends JSON with PATCH and retries one 401; delete takes an empty 204', async () => {
    let first = true
    const s = setup((url, init) => {
      if (isToken(url)) return json(200, { access_token: 'at', expires_in: 3600 })
      if (init?.method === 'PATCH' && first) {
        first = false
        return json(401, {})
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return json(200, { id: 'e1' })
    })
    expect(await s.c.patch('https://api/e1', { a: 1 })).toEqual({ id: 'e1' })
    const patches = s.calls.filter((x) => x.init?.method === 'PATCH')
    expect(patches).toHaveLength(2)
    expect(patches[1].init?.body).toBe('{"a":1}')
    expect((patches[1].init?.headers as Record<string, string>)['content-type']).toBe('application/json')
    await expect(s.c.delete('https://api/e1')).resolves.toEqual({})
  })
})
