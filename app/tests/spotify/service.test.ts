import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import type { Listen } from '../../src/main/google/oauth'
import {
  DEVICE_WAIT_MS,
  NO_DEVICE,
  NOT_CONNECTED,
  DISCONNECTED,
  PORT_BUSY,
  PREMIUM,
  SpotifyService,
  TOKEN_FILE,
  type SpotifyServiceDeps
} from '../../src/main/spotify/service'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (): Response => new Response(null, { status: 204 })
const apiError = (status: number, reason: string): Response =>
  json(status, { error: { status, message: reason, reason } })

const SEARCH = {
  tracks: {
    items: [
      { uri: 'spotify:track:goodday', name: '좋은 날', artists: [{ name: 'IU' }] },
      { uri: 'spotify:track:goodday-en', name: 'Good Day', artists: [{ name: 'IU' }] },
      { uri: 'spotify:track:night', name: '밤편지', artists: [{ name: 'IU' }] },
      { uri: 'spotify:track:blueming', name: 'Blueming', artists: [{ name: 'IU' }] }
    ]
  },
  artists: { items: [{ uri: 'spotify:artist:iu', name: 'IU' }, { uri: 'spotify:artist:nj', name: 'NewJeans' }] },
  playlists: { items: [{ uri: 'spotify:playlist:nj', name: 'NewJeans Best' }] }
}
const NOTHING = { tracks: { items: [] }, artists: { items: [] }, playlists: { items: [] } }

/** Not plain text: a refresh token must never be readable in the file. */
const xor = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a))
const crypt = {
  available: () => true,
  encrypt: (s: string) => xor(Buffer.from(s, 'utf8')),
  decrypt: (b: Buffer) => xor(b).toString('utf8')
}

type Device = { id: string; name: string; type: string; is_active: boolean }

function setup(
  opts: {
    token?: string | null
    clientId?: string
    search?: unknown
    /** Answer for PUT /me/player/play: given the device id (or null). */
    play?: (deviceId: string | null) => Response
    devices?: (now: number) => Device[]
    listenFails?: string
    hostname?: string
  } = {}
) {
  const dir = 'U'
  const files = new Map<string, Buffer>()
  const token = opts.token === undefined ? 'rt-saved' : opts.token
  if (token) files.set(path.join(dir, TOKEN_FILE), crypt.encrypt(token))
  let clock = 0
  const shown: Presentation[] = []
  let handler: Parameters<Listen>[0] = () => {}
  const listen = vi.fn<Listen>(async (h) => {
    if (opts.listenFails) throw Object.assign(new Error('listen'), { code: opts.listenFails })
    handler = h
    return { port: 47617, close: () => {} }
  })
  const played: { body: unknown; deviceId: string | null }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === 'https://accounts.spotify.com/api/token')
      return json(200, { access_token: 'at', expires_in: 3600, refresh_token: 'rt-fresh-secret' })
    const u = new URL(url)
    if (u.pathname === '/v1/search') return json(200, opts.search ?? SEARCH)
    if (u.pathname === '/v1/me/player/play') {
      const deviceId = u.searchParams.get('device_id')
      played.push({ body: JSON.parse(String(init.body)), deviceId })
      return opts.play ? opts.play(deviceId) : empty()
    }
    if (u.pathname === '/v1/me/player/devices') return json(200, { devices: opts.devices?.(clock) ?? [] })
    if (u.pathname === '/v1/me/player/currently-playing') return empty()
    if (u.pathname.startsWith('/v1/me/player/')) return empty()
    return json(404, {})
  })
  const opened: string[] = []
  const launchSpotify = vi.fn(async () => {})
  const deps: SpotifyServiceDeps = {
    dir,
    fetch,
    listen,
    openExternal: (u) => void opened.push(u),
    io: {
      read: (p) => files.get(p) ?? null,
      write: (p, b) => void files.set(p, b),
      remove: (p) => void files.delete(p)
    },
    crypt,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    hostname: () => opts.hostname ?? 'MY-PC',
    launchSpotify,
    clientId: () => opts.clientId ?? 'cid',
    notify: (p) => void shown.push(p),
    onChange: vi.fn()
  }
  const service = new SpotifyService(deps)
  return {
    service,
    deps,
    files,
    shown,
    played,
    opened,
    fetch,
    listen,
    launchSpotify,
    clock: () => clock,
    callback: (query: string) => handler(new URL(`http://127.0.0.1:47617/callback?${query}`), () => {})
  }
}

const text = (o: ToolOutcome | null): string | undefined =>
  o && 'present' in o && o.present.kind === 'bubble' ? o.present.text : undefined
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('SpotifyService: connecting', () => {
  it('without a client id, points to the setup document', async () => {
    const s = setup({ token: null, clientId: '' })
    await s.service.connect()
    expect(s.listen).not.toHaveBeenCalled()
    const t = (s.shown[0] as { text: string }).text
    expect(t).toContain('spotifyClientId')
    expect(t).toContain('docs/spotify-setup.md')
  })

  it('signs in on the fixed port and stores the refresh token encrypted', async () => {
    const s = setup({ token: null })
    expect(s.service.connected()).toBe(false)
    const done = s.service.connect()
    await flush()
    const auth = new URL(s.opened[0])
    expect(auth.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:47617/callback')
    s.callback(`code=c1&state=${auth.searchParams.get('state')}`)
    await done
    expect(s.service.connected()).toBe(true)
    const file = s.files.get(path.join('U', TOKEN_FILE))
    expect(file).toBeDefined()
    expect(file!.toString('utf8')).not.toContain('rt-fresh-secret')
    expect(file!.toString('latin1')).not.toContain('rt-fresh-secret')
    expect(crypt.decrypt(file!)).toBe('rt-fresh-secret')
    expect((s.shown.at(-1) as { text: string }).text).toBe('Spotify에 연결했어요')
    expect(s.deps.onChange).toHaveBeenCalled()
  })

  it('a busy port says so', async () => {
    const s = setup({ token: null, listenFails: 'EADDRINUSE' })
    await s.service.connect()
    expect(s.opened).toEqual([])
    expect((s.shown.at(-1) as { text: string }).text).toBe(PORT_BUSY)
    expect(PORT_BUSY).toBe('47617 포트가 바빠서 연결을 못 해요')
  })

  it('disconnect removes the token file', async () => {
    const s = setup()
    expect(s.service.connected()).toBe(true)
    await s.service.disconnect()
    expect(s.service.connected()).toBe(false)
    expect(s.files.size).toBe(0)
    expect((s.shown.at(-1) as { text: string }).text).toBe('Spotify 연결을 끊었어요')
  })
})

describe('SpotifyService: playing', () => {
  it('not connected: says how to connect', async () => {
    const s = setup({ token: null })
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe(NOT_CONNECTED)
    expect(NOT_CONNECTED).toBe("Spotify를 연결하면 곡을 골라 틀 수 있어요. 트레이 'Spotify 연결'")
  })

  it('never set up (no client id): a miss, nothing asked of Spotify; set up but not connected: no miss', async () => {
    const none = setup({ token: null, clientId: '  ' })
    expect(await none.service.play('아이유 좋은 날', 'any')).toEqual({ present: { kind: 'bubble', text: NOT_CONNECTED }, miss: true })
    expect(none.fetch).not.toHaveBeenCalled()
    const unconnected = await setup({ token: null }).service.play('아이유 좋은 날', 'any')
    expect(unconnected).toEqual({ present: { kind: 'bubble', text: NOT_CONNECTED } })
  })

  it('a song named in the sentence plays at once', async () => {
    const s = setup()
    const o = await s.service.play('아이유 좋은 날', 'any')
    expect(o).toEqual({ present: { kind: 'bubble', text: '▶ IU - 좋은 날' }, ok: true })
    expect(s.played).toEqual([{ body: { uris: ['spotify:track:goodday'] }, deviceId: null }])
  })

  it('an artist or playlist plays as a context', async () => {
    const s = setup()
    expect(text(await s.service.play('아이유', 'artist'))).toBe('▶ IU 노래 모음')
    expect(text(await s.service.play('뉴진스', 'playlist'))).toBe('▶ NewJeans Best')
    expect(s.played.map((p) => p.body)).toEqual([
      { context_uri: 'spotify:artist:iu' },
      { context_uri: 'spotify:playlist:nj' }
    ])
  })

  it('no song name matches: a candidate card of 3 songs and the artist, "2번" plays the second', async () => {
    const s = setup()
    const o = await s.service.play('아이유', 'any')
    expect(s.played).toEqual([])
    if (!('confirm' in o)) throw new Error('expected a card')
    const card = o.confirm.prompt
    if (card.kind !== 'card') throw new Error('expected a card')
    expect(card.rows).toEqual([
      { label: '1번', value: 'IU - 좋은 날' },
      { label: '2번', value: 'IU - Good Day' },
      { label: '3번', value: 'IU - 밤편지' },
      { label: '4번', value: 'IU 노래 모음' }
    ])
    expect(card.actions?.map((a) => a.id)).toEqual(['pick:0', 'pick:1', 'pick:2', 'pick:3', 'no'])
    expect(o.confirm.choices).toHaveLength(4)
    // "응" names no song
    expect(await o.confirm.run()).toEqual({ kind: 'bubble', text: '몇 번인지 골라 주세요' })
    expect(s.played).toEqual([])
    const r = await o.confirm.choices![1]()
    expect(text(r as ToolOutcome)).toBe('▶ IU - Good Day')
    expect(s.played).toEqual([{ body: { uris: ['spotify:track:goodday-en'] }, deviceId: null }])
    await o.confirm.choices![3]()
    expect(s.played.at(-1)?.body).toEqual({ context_uri: 'spotify:artist:iu' })
  })

  it('nothing found', async () => {
    const s = setup({ search: NOTHING })
    expect(text(await s.service.play('없는곡', 'any'))).toBe("'없는곡'을 Spotify에서 못 찾았어요")
  })

  it('without Premium says what still works', async () => {
    const s = setup({ play: () => apiError(403, 'PREMIUM_REQUIRED') })
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe(PREMIUM)
    expect(PREMIUM).toBe('곡을 골라 틀려면 Spotify Premium이 필요해요. 재생·멈춤·다음 곡은 돼요')
  })

  it('no active device: plays on this PC’s desktop app', async () => {
    const s = setup({
      hostname: 'my-pc',
      play: (id) => (id ? empty() : apiError(404, 'NO_ACTIVE_DEVICE')),
      devices: () => [
        { id: 'phone', name: 'Galaxy', type: 'Smartphone', is_active: false },
        { id: 'other', name: 'LAPTOP-2', type: 'Computer', is_active: false },
        { id: 'mine', name: 'MY-PC', type: 'Computer', is_active: false }
      ]
    })
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe('▶ IU - 좋은 날')
    expect(s.played.at(-1)).toEqual({ body: { uris: ['spotify:track:goodday'] }, deviceId: 'mine' })
    expect(s.launchSpotify).not.toHaveBeenCalled()
  })

  it('no active device and no PC of this name: the first Computer', async () => {
    const s = setup({
      play: (id) => (id ? empty() : apiError(404, 'NO_ACTIVE_DEVICE')),
      devices: () => [
        { id: 'phone', name: 'Galaxy', type: 'Smartphone', is_active: false },
        { id: 'other', name: 'LAPTOP-2', type: 'Computer', is_active: false }
      ]
    })
    await s.service.play('아이유 좋은 날', 'any')
    expect(s.played.at(-1)?.deviceId).toBe('other')
  })

  it('no device at all: starts Spotify and plays once it appears (2 s)', async () => {
    const s = setup({
      play: (id) => (id ? empty() : apiError(404, 'NO_ACTIVE_DEVICE')),
      devices: (now) => (now >= 2000 ? [{ id: 'mine', name: 'MY-PC', type: 'Computer', is_active: false }] : [])
    })
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe('▶ IU - 좋은 날')
    expect(s.launchSpotify).toHaveBeenCalledTimes(1)
    expect(s.played.at(-1)?.deviceId).toBe('mine')
    expect(s.clock()).toBe(2000)
  })

  it('no device within 5 s: asks to open the app', async () => {
    const s = setup({ play: () => apiError(404, 'NO_ACTIVE_DEVICE'), devices: () => [] })
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe(NO_DEVICE)
    expect(NO_DEVICE).toBe('Spotify 앱을 켜 주세요')
    expect(DEVICE_WAIT_MS).toBe(5_000)
    expect(s.launchSpotify).toHaveBeenCalledTimes(1)
    expect(s.clock()).toBe(DEVICE_WAIT_MS)
  })

  it('a revoked connection says to reconnect', async () => {
    const s = setup()
    s.fetch.mockImplementation(async () => json(400, { error: 'invalid_grant' }))
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe(DISCONNECTED)
    expect(s.service.connected()).toBe(false)
    expect(text(await s.service.play('아이유 좋은 날', 'any'))).toBe(DISCONNECTED)
  })
})

describe('SpotifyService: now playing and settings', () => {
  it('nowPlaying: null when not connected or nothing plays, else a card', async () => {
    expect(await setup({ token: null }).service.nowPlaying()).toBe(null)
    const s = setup()
    expect(await s.service.nowPlaying()).toBe(null)
    s.fetch.mockImplementation(async (url: string) =>
      url.includes('currently-playing')
        ? json(200, { is_playing: true, item: { type: 'track', name: '밤편지', artists: [{ name: 'IU' }] } })
        : json(200, { access_token: 'at', expires_in: 3600 })
    )
    const o = await s.service.nowPlaying()
    expect(o).toEqual({
      present: {
        kind: 'card',
        title: '지금 나오는 곡',
        rows: [
          { label: '곡', value: '밤편지' },
          { label: '가수', value: 'IU' }
        ],
        actions: [{ id: 'copy', label: '복사' }]
      }
    })
  })

  it('set: shuffle and repeat through the API', async () => {
    const s = setup()
    expect(await s.service.set('shuffle', true)).toEqual({ present: { kind: 'bubble', text: '셔플을 켰어요' }, ok: true })
    expect(text(await s.service.set('repeat', false))).toBe('반복을 껐어요')
    const urls = s.fetch.mock.calls.map((c) => c[0]).filter((u) => u.includes('/me/player/'))
    expect(urls).toEqual([
      'https://api.spotify.com/v1/me/player/shuffle?state=true',
      'https://api.spotify.com/v1/me/player/repeat?state=off'
    ])
  })

  it('set: Premium missing, no device or not connected is a miss (the caller presses the button instead)', async () => {
    const premium = setup()
    premium.fetch.mockImplementation(async (url: string) =>
      url.includes('shuffle') ? apiError(403, 'PREMIUM_REQUIRED') : json(200, { access_token: 'at', expires_in: 3600 })
    )
    expect(await premium.service.set('shuffle', true)).toEqual({ present: { kind: 'bubble', text: PREMIUM }, miss: true })
    const noDevice = setup()
    noDevice.fetch.mockImplementation(async (url: string) =>
      url.includes('repeat') ? apiError(404, 'NO_ACTIVE_DEVICE') : json(200, { access_token: 'at', expires_in: 3600 })
    )
    expect(await noDevice.service.set('repeat', true)).toEqual({ present: { kind: 'bubble', text: NO_DEVICE }, miss: true })
    expect(noDevice.launchSpotify).not.toHaveBeenCalled()
    expect(await setup({ token: null }).service.set('shuffle', true)).toMatchObject({ miss: true })
  })
})
