import { describe, expect, it, vi } from 'vitest'
import {
  exchangeSpotifyCode,
  refreshSpotify,
  SPOTIFY_PORT,
  SPOTIFY_REDIRECT,
  SPOTIFY_SCOPES,
  SpotifyError,
  spotifyAuthUrl
} from '../../src/main/spotify/oauth'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('spotifyAuthUrl', () => {
  it('asks for the three scopes with S256 PKCE and the fixed loopback redirect', () => {
    expect(SPOTIFY_PORT).toBe(47617)
    expect(SPOTIFY_REDIRECT).toBe('http://127.0.0.1:47617/callback')
    const u = new URL(spotifyAuthUrl('cid', 'chal', 'st'))
    expect(`${u.origin}${u.pathname}`).toBe('https://accounts.spotify.com/authorize')
    const q = u.searchParams
    expect(q.get('client_id')).toBe('cid')
    expect(q.get('response_type')).toBe('code')
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:47617/callback')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toBe('chal')
    expect(q.get('state')).toBe('st')
    expect(q.get('scope')?.split(' ').sort()).toEqual([...SPOTIFY_SCOPES].sort())
    expect(SPOTIFY_SCOPES).toEqual([
      'user-read-playback-state',
      'user-modify-playback-state',
      'user-read-currently-playing'
    ])
  })
})

describe('token requests', () => {
  it('exchanges the code without a client secret', async () => {
    const f = vi.fn(async () => json(200, { access_token: 'at', expires_in: 3600, refresh_token: 'rt' }))
    const t = await exchangeSpotifyCode(f, 'cid', 'code1', 'ver1', 1000)
    expect(t).toEqual({ accessToken: 'at', expiresAt: 1000 + 3600_000, refreshToken: 'rt' })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://accounts.spotify.com/api/token')
    expect(init.method).toBe('POST')
    const body = new URLSearchParams(String(init.body))
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'code1',
      code_verifier: 'ver1',
      client_id: 'cid',
      redirect_uri: 'http://127.0.0.1:47617/callback'
    })
    expect(String(init.body)).not.toContain('client_secret')
  })

  it('refreshes without a secret, keeping a rotated refresh token', async () => {
    const f = vi.fn(async () => json(200, { access_token: 'at2', expires_in: 60, refresh_token: 'rt2' }))
    const t = await refreshSpotify(f, 'cid', 'rt', 0)
    expect(t.refreshToken).toBe('rt2')
    const body = new URLSearchParams(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(Object.fromEntries(body)).toEqual({ grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'cid' })
  })

  it('invalid_grant is a disconnection', async () => {
    const f = vi.fn(async () => json(400, { error: 'invalid_grant' }))
    await expect(refreshSpotify(f, 'cid', 'rt', 0)).rejects.toBeInstanceOf(SpotifyError)
    await expect(refreshSpotify(f, 'cid', 'rt', 0)).rejects.toMatchObject({ code: 'disconnected' })
  })
})
