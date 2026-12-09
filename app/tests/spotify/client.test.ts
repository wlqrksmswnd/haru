import { describe, expect, it, vi } from 'vitest'
import { pickHit, SpotifyClient, type SpotifyHits } from '../../src/main/spotify/client'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204): Response => new Response(null, { status })
const apiError = (status: number, reason: string): Response =>
  json(status, { error: { status, message: reason.toLowerCase(), reason } })

type Route = (url: string, init: RequestInit) => Response | undefined

function setup(route: Route, token: string | null = 'rt') {
  let saved: string | null = token
  const store = {
    load: () => saved,
    save: vi.fn((s: string) => {
      saved = s
      return true
    }),
    clear: vi.fn(() => {
      saved = null
    })
  }
  let n = 0
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    if (url === 'https://accounts.spotify.com/api/token') {
      n++
      return json(200, { access_token: `at${n}`, expires_in: 3600 })
    }
    return route(url, init) ?? json(404, {})
  })
  const onExpired = vi.fn()
  const client = new SpotifyClient({ fetch, clientId: () => 'cid', store, now: () => 0, onExpired })
  const api = (): { url: string; init: RequestInit }[] => calls.filter((c) => c.url.startsWith('https://api.spotify.com'))
  return { client, fetch, store, calls, api, onExpired, saved: () => saved }
}

const auth = (init: RequestInit): string => (init.headers as Record<string, string>).authorization

describe('SpotifyClient', () => {
  it('refreshes once on a 401 and retries with the new token', async () => {
    let first = true
    const s = setup((url, init) => {
      if (!url.includes('/me/player/devices')) return undefined
      if (first) {
        first = false
        expect(auth(init)).toBe('Bearer at1')
        return json(401, { error: { status: 401, message: 'expired' } })
      }
      expect(auth(init)).toBe('Bearer at2')
      return json(200, { devices: [{ id: 'd1', name: 'PC', type: 'Computer', is_active: false }] })
    })
    expect(await s.client.devices()).toEqual([{ id: 'd1', name: 'PC', type: 'Computer', isActive: false }])
    expect(s.api()).toHaveLength(2)
  })

  it('403 PREMIUM_REQUIRED is premium, 404 NO_ACTIVE_DEVICE is noDevice', async () => {
    const s = setup((url) =>
      url.endsWith('/me/player/play') ? apiError(403, 'PREMIUM_REQUIRED') : apiError(404, 'NO_ACTIVE_DEVICE')
    )
    await expect(s.client.play({ uris: ['spotify:track:1'] })).rejects.toMatchObject({ code: 'premium' })
    await expect(s.client.setShuffle(true)).rejects.toMatchObject({ code: 'noDevice' })
  })

  it('a revoked refresh token is disconnected, reported once', async () => {
    const s = setup(() => undefined)
    s.fetch.mockImplementation(async () => json(400, { error: 'invalid_grant' }))
    await expect(s.client.devices()).rejects.toMatchObject({ code: 'disconnected' })
    await expect(s.client.devices()).rejects.toMatchObject({ code: 'disconnected' })
    expect(s.onExpired).toHaveBeenCalledTimes(1)
    expect(s.client.state).toBe('expired')
  })

  it('keeps a refresh token Spotify rotated', async () => {
    const s = setup((url) => (url.includes('devices') ? json(200, { devices: [] }) : undefined))
    s.fetch.mockImplementationOnce(async () =>
      json(200, { access_token: 'atX', expires_in: 3600, refresh_token: 'rt-new' })
    )
    await s.client.devices()
    expect(s.saved()).toBe('rt-new')
  })

  describe('one refresh at a time (Spotify rotates the refresh token)', () => {
    /** Token endpoint that rotates: an old refresh token gets invalid_grant, like Spotify. */
    function rotating(): { s: ReturnType<typeof setup>; tokenCalls: () => number } {
      let current = 'rt'
      let n = 0
      const s = setup((url, init) =>
        url.includes('/me/player/devices')
          ? auth(init) === 'Bearer old'
            ? json(401, { error: { status: 401, message: 'expired' } })
            : json(200, { devices: [] })
          : undefined
      )
      const route = s.fetch.getMockImplementation()!
      s.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
        if (url !== 'https://accounts.spotify.com/api/token') return route(url, init)
        n++
        const sent = new URLSearchParams(String(init.body)).get('refresh_token')
        await new Promise((r) => setTimeout(r, 5)) // still in flight when the other call asks
        if (sent !== current) return json(400, { error: 'invalid_grant' })
        current = `rt${n + 1}`
        return json(200, { access_token: `at${n}`, expires_in: 3600, refresh_token: current })
      })
      return { s, tokenCalls: () => n }
    }

    it('two calls refused with 401 at once share one refresh', async () => {
      const { s, tokenCalls } = rotating()
      s.client.connected({ accessToken: 'old', expiresAt: 10 ** 12, refreshToken: 'rt' })
      await expect(Promise.all([s.client.devices(), s.client.devices()])).resolves.toEqual([[], []])
      expect(tokenCalls()).toBe(1)
      expect(s.client.state).toBe('connected')
      expect(s.onExpired).not.toHaveBeenCalled()
      expect(s.saved()).toBe('rt2')
    })

    it('two calls without an access token share one refresh', async () => {
      const { s, tokenCalls } = rotating()
      await expect(Promise.all([s.client.devices(), s.client.devices(), s.client.devices()])).resolves.toEqual([[], [], []])
      expect(tokenCalls()).toBe(1)
      expect(s.client.state).toBe('connected')
      expect(s.onExpired).not.toHaveBeenCalled()
    })
  })

  it('a rotated refresh token that cannot be saved is logged, without the token', async () => {
    const s = setup((url) => (url.includes('devices') ? json(200, { devices: [] }) : undefined))
    s.store.save.mockReturnValue(false)
    s.fetch.mockImplementationOnce(async () =>
      json(200, { access_token: 'atX', expires_in: 3600, refresh_token: 'rt-new-secret' })
    )
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await s.client.devices()
    expect(err).toHaveBeenCalled()
    expect(JSON.stringify(err.mock.calls)).not.toContain('rt-new-secret')
    err.mockRestore()
  })

  it('without a token it is not connected', async () => {
    const s = setup(() => undefined, null)
    expect(s.client.state).toBe('disconnected')
    await expect(s.client.devices()).rejects.toMatchObject({ code: 'notConnected' })
  })

  it('searches tracks, artists and playlists, skipping null items', async () => {
    const s = setup((url) =>
      url.includes('/v1/search')
        ? json(200, {
            tracks: { items: [{ uri: 'spotify:track:1', name: '좋은 날', artists: [{ name: 'IU' }] }] },
            artists: { items: [{ uri: 'spotify:artist:iu', name: 'IU' }] },
            playlists: { items: [null, { uri: 'spotify:playlist:p', name: 'IU Mix' }] }
          })
        : undefined
    )
    expect(await s.client.search('아이유 좋은 날')).toEqual({
      tracks: [{ uri: 'spotify:track:1', name: '좋은 날', artists: ['IU'] }],
      artists: [{ uri: 'spotify:artist:iu', name: 'IU' }],
      playlists: [{ uri: 'spotify:playlist:p', name: 'IU Mix' }]
    })
    const u = new URL(s.api()[0].url)
    expect(u.pathname).toBe('/v1/search')
    expect(u.searchParams.get('q')).toBe('아이유 좋은 날')
    expect(u.searchParams.get('type')).toBe('track,artist,playlist')
    expect(u.searchParams.get('limit')).toBe('5')
    expect(u.searchParams.get('market')).toBe('from_token')
  })

  it('plays uris or a context on a device; shuffle and repeat by query', async () => {
    const s = setup((url) => (url.includes('/me/player') ? empty() : undefined))
    await s.client.play({ uris: ['spotify:track:1'] })
    await s.client.play({ contextUri: 'spotify:artist:iu' }, 'dev 1')
    await s.client.setShuffle(true)
    await s.client.setRepeat(true)
    await s.client.setRepeat(false)
    const [a, b, c, d, e] = s.api()
    expect(a.url).toBe('https://api.spotify.com/v1/me/player/play')
    expect(a.init.method).toBe('PUT')
    expect(JSON.parse(String(a.init.body))).toEqual({ uris: ['spotify:track:1'] })
    expect(b.url).toBe('https://api.spotify.com/v1/me/player/play?device_id=dev+1')
    expect(JSON.parse(String(b.init.body))).toEqual({ context_uri: 'spotify:artist:iu' })
    expect(c.url).toBe('https://api.spotify.com/v1/me/player/shuffle?state=true')
    expect(d.url).toBe('https://api.spotify.com/v1/me/player/repeat?state=context')
    expect(e.url).toBe('https://api.spotify.com/v1/me/player/repeat?state=off')
    expect([c, d, e].every((x) => x.init.method === 'PUT')).toBe(true)
  })

  it('now: the playing track, or null when nothing plays', async () => {
    let r: Response = empty()
    const s = setup((url) => (url.includes('currently-playing') ? r : undefined))
    expect(await s.client.now()).toBe(null)
    r = json(200, { is_playing: true, currently_playing_type: 'track', item: { type: 'track', name: '밤편지', artists: [{ name: 'IU' }] } })
    expect(await s.client.now()).toEqual({ track: '밤편지', artists: ['IU'] })
    r = json(200, { is_playing: true, currently_playing_type: 'ad', item: null })
    expect(await s.client.now()).toBe(null)
  })

  it('now: a paused track is no answer (the next stage may look at the screen)', async () => {
    let r: Response = json(200, { is_playing: false, currently_playing_type: 'track', item: { type: 'track', name: '밤편지', artists: [{ name: 'IU' }] } })
    const s = setup((url) => (url.includes('currently-playing') ? r : undefined))
    expect(await s.client.now()).toBe(null)
    r = json(200, { currently_playing_type: 'track', item: { type: 'track', name: '밤편지', artists: [{ name: 'IU' }] } })
    expect(await s.client.now()).toBe(null)
    r = json(200, { is_playing: true, currently_playing_type: 'track', item: null })
    expect(await s.client.now()).toBe(null)
  })

  it('disconnect forgets the token', async () => {
    const s = setup(() => undefined)
    await s.client.disconnect()
    expect(s.store.clear).toHaveBeenCalled()
    expect(s.client.state).toBe('disconnected')
  })
})

// Shaped like a real search answer for "아이유": Spotify names Korean artists in English.
const HITS: SpotifyHits = {
  tracks: [
    { uri: 'spotify:track:goodday', name: '좋은 날', artists: ['IU'] },
    { uri: 'spotify:track:goodday-en', name: 'Good Day', artists: ['IU'] },
    { uri: 'spotify:track:night', name: '밤편지', artists: ['IU'] },
    { uri: 'spotify:track:blueming', name: 'Blueming', artists: ['IU'] }
  ],
  artists: [
    { uri: 'spotify:artist:iu', name: 'IU' },
    { uri: 'spotify:artist:nj', name: 'NewJeans' }
  ],
  playlists: [
    { uri: 'spotify:playlist:nj', name: 'NewJeans Best' },
    { uri: 'spotify:playlist:x', name: 'K-Pop Hits' }
  ]
}

describe('pickHit', () => {
  it('a song name inside the sentence picks that song', () => {
    expect(pickHit('아이유 좋은 날', HITS, 'any')).toEqual({
      kind: 'track',
      uri: 'spotify:track:goodday',
      label: 'IU - 좋은 날'
    })
    expect(pickHit('아이유 밤편지', HITS, 'any')?.uri).toBe('spotify:track:night')
  })
  it('ignores spaces, case and a bracketed part', () => {
    const hits = { ...HITS, tracks: [{ uri: 'spotify:track:g', name: 'Good Day (feat. Someone)', artists: ['IU'] }] }
    expect(pickHit('아이유 goodday', hits, 'any')?.uri).toBe('spotify:track:g')
  })
  it('an artist or a playlist trusts the search order', () => {
    expect(pickHit('아이유', HITS, 'artist')).toEqual({ kind: 'artist', uri: 'spotify:artist:iu', label: 'IU' })
    expect(pickHit('뉴진스', HITS, 'playlist')).toEqual({
      kind: 'playlist',
      uri: 'spotify:playlist:nj',
      label: 'NewJeans Best'
    })
  })
  it('no song name in the sentence: null (a candidate card), never the first song', () => {
    expect(pickHit('아이유', HITS, 'any')).toBe(null)
  })
  it('nothing of the wanted kind: null', () => {
    expect(pickHit('뉴진스', { ...HITS, playlists: [] }, 'playlist')).toBe(null)
  })
})
