import type { Fetch } from '../google/oauth'
import type { TokenStore } from '../google/tokenStore'
import { refreshSpotify, SpotifyError, type SpotifyErrorCode } from './oauth'

export { SpotifyError, type SpotifyErrorCode }

export type SpotifyHits = {
  tracks: { uri: string; name: string; artists: string[] }[]
  artists: { uri: string; name: string }[]
  playlists: { uri: string; name: string }[]
}
export type SpotifyDevice = { id: string; name: string; type: string; isActive: boolean }
export type SpotifyState = 'disconnected' | 'connected' | 'expired'
export type PlayTarget = { uris?: string[]; contextUri?: string }
export type Hit = { kind: 'track' | 'artist' | 'playlist'; uri: string; label: string }

const API = 'https://api.spotify.com/v1'
/** Refresh this long before the access token runs out. */
const EARLY_MS = 60_000

/** Authorized calls to the Spotify Web API. Refreshes the access token and retries one 401. */
export class SpotifyClient {
  private refresh: string | null
  private access: { token: string; expiresAt: number } | null = null
  private expired = false
  /** The refresh in flight, shared by every call that needs a token meanwhile. */
  private refreshing: Promise<string> | null = null

  constructor(
    private readonly deps: {
      fetch: Fetch
      clientId: () => string
      store: Pick<TokenStore, 'load' | 'save' | 'clear'>
      now: () => number
      /** The refresh token stopped working (revoked, password change): called once. */
      onExpired: () => void
    }
  ) {
    this.refresh = deps.store.load()
  }

  get state(): SpotifyState {
    if (this.expired) return 'expired'
    return this.refresh ? 'connected' : 'disconnected'
  }

  /** After the sign-in: false when the refresh token could not be stored safely. */
  connected(t: { accessToken: string; expiresAt: number; refreshToken?: string }): boolean {
    this.expired = false
    this.access = { token: t.accessToken, expiresAt: t.expiresAt }
    if (!t.refreshToken) return false
    this.refresh = t.refreshToken
    return this.deps.store.save(t.refreshToken)
  }

  /** Spotify has no revoke endpoint: the token is forgotten here (the user can remove the app in their account). */
  async disconnect(): Promise<void> {
    this.refresh = null
    this.access = null
    this.expired = false
    this.deps.store.clear()
  }

  async search(q: string): Promise<SpotifyHits> {
    const query = new URLSearchParams({ q, type: 'track,artist,playlist', limit: '5', market: 'from_token' })
    type Item = { uri?: unknown; name?: unknown; artists?: { name?: unknown }[] } | null
    const j = (await this.call('GET', `/search?${query}`)) as {
      tracks?: { items?: Item[] }
      artists?: { items?: Item[] }
      playlists?: { items?: Item[] }
    } | null
    // Spotify's search answer may hold null entries (playlists especially)
    const valid = (items: Item[] | undefined): { uri: string; name: string; artists?: { name?: unknown }[] }[] =>
      (items ?? []).filter(
        (i): i is { uri: string; name: string } => !!i && typeof i.uri === 'string' && typeof i.name === 'string'
      )
    return {
      tracks: valid(j?.tracks?.items).map((t) => ({
        uri: t.uri,
        name: t.name,
        artists: (t.artists ?? []).map((a) => a?.name).filter((n): n is string => typeof n === 'string')
      })),
      artists: valid(j?.artists?.items).map((a) => ({ uri: a.uri, name: a.name })),
      playlists: valid(j?.playlists?.items).map((p) => ({ uri: p.uri, name: p.name }))
    }
  }

  async play(target: PlayTarget, deviceId?: string): Promise<void> {
    const q = deviceId ? `?${new URLSearchParams({ device_id: deviceId })}` : ''
    const body = target.contextUri ? { context_uri: target.contextUri } : { uris: target.uris ?? [] }
    await this.call('PUT', `/me/player/play${q}`, body)
  }

  async devices(): Promise<SpotifyDevice[]> {
    const j = (await this.call('GET', '/me/player/devices')) as {
      devices?: { id?: unknown; name?: unknown; type?: unknown; is_active?: unknown }[]
    } | null
    return (j?.devices ?? [])
      .filter((d) => typeof d.id === 'string' && d.id !== '')
      .map((d) => ({
        id: d.id as string,
        name: typeof d.name === 'string' ? d.name : '',
        type: typeof d.type === 'string' ? d.type : '',
        isActive: d.is_active === true
      }))
  }

  /**
   * The track playing now; null for nothing, a pause (a song paused an hour ago is not what "이 노래
   * 뭐야" asks about over a video), an ad or a podcast episode.
   */
  async now(): Promise<{ track: string; artists: string[] } | null> {
    const j = (await this.call('GET', '/me/player/currently-playing')) as {
      is_playing?: unknown
      item?: { type?: unknown; name?: unknown; artists?: { name?: unknown }[] } | null
    } | null
    if (j?.is_playing !== true) return null
    const item = j.item
    if (!item || item.type !== 'track' || typeof item.name !== 'string') return null
    return {
      track: item.name,
      artists: (item.artists ?? []).map((a) => a?.name).filter((n): n is string => typeof n === 'string')
    }
  }

  async setShuffle(on: boolean): Promise<void> {
    await this.call('PUT', `/me/player/shuffle?state=${on}`)
  }

  /** On repeats the playlist or album (Spotify's "context"), not one track. */
  async setRepeat(on: boolean): Promise<void> {
    await this.call('PUT', `/me/player/repeat?state=${on ? 'context' : 'off'}`)
  }

  /**
   * A usable access token. `rejected`: the token a 401 just refused; a fresher one already in
   * hand is used instead of refreshing again.
   */
  private async token(rejected?: string): Promise<string> {
    if (this.expired) throw new SpotifyError('disconnected')
    if (!this.refresh) throw new SpotifyError('notConnected')
    const a = this.access
    const fresh = a && a.expiresAt - EARLY_MS > this.deps.now()
    if (a && fresh && a.token !== rejected) return a.token
    // One refresh at a time: Spotify rotates the refresh token, so a second request with the
    // old one would get invalid_grant and look like a lost connection.
    if (!this.refreshing) {
      this.refreshing = this.refreshAccess().finally(() => {
        this.refreshing = null
      })
    }
    return this.refreshing
  }

  private async refreshAccess(): Promise<string> {
    const refresh = this.refresh
    if (!refresh) throw new SpotifyError('notConnected')
    const clientId = this.deps.clientId()
    if (!clientId) throw new SpotifyError('notConnected')
    try {
      const t = await refreshSpotify(this.deps.fetch, clientId, refresh, this.deps.now())
      this.access = { token: t.accessToken, expiresAt: t.expiresAt }
      if (t.refreshToken && t.refreshToken !== refresh && this.refresh === refresh) {
        this.refresh = t.refreshToken
        if (!this.deps.store.save(t.refreshToken)) {
          console.error('[haru] spotify: the new refresh token could not be saved; connect again after a restart')
        }
      }
      return t.accessToken
    } catch (e) {
      // (not when the user disconnected or reconnected while it was in flight)
      if (e instanceof SpotifyError && e.code === 'disconnected' && this.refresh === refresh) {
        this.expired = true
        this.access = null
        this.deps.onExpired()
      }
      throw e
    }
  }

  private async call(method: string, pathAndQuery: string, body?: unknown): Promise<unknown> {
    let rejected: string | undefined
    for (let attempt = 0; ; attempt++) {
      const token = await this.token(rejected)
      const headers: Record<string, string> = { authorization: `Bearer ${token}` }
      if (body !== undefined) headers['content-type'] = 'application/json'
      const res = await this.deps.fetch(`${API}${pathAndQuery}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
      if (res.status === 401 && attempt === 0) {
        rejected = token
        continue
      }
      const text = await res.text()
      if (!res.ok) {
        let reason = ''
        try {
          reason = String((JSON.parse(text) as { error?: { reason?: unknown } }).error?.reason ?? '')
        } catch {
          // not JSON
        }
        if (res.status === 403 && reason === 'PREMIUM_REQUIRED') throw new SpotifyError('premium')
        if (res.status === 404 && reason === 'NO_ACTIVE_DEVICE') throw new SpotifyError('noDevice')
        throw new SpotifyError('api', `${method} ${pathAndQuery.split('?')[0]} ${res.status} ${reason}`.trim())
      }
      return text === '' ? null : JSON.parse(text)
    }
  }
}

/** Spaces, case and bracketed parts ("(feat. …)", "[Live]") do not count. */
function norm(s: string): string {
  return s
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()
}
/** A one-letter title would match almost any sentence. */
const MIN_NAME = 2

/**
 * Which search result the sentence means. Artist names are never compared: Spotify gives Korean
 * artists their English names (IU, NewJeans, BTS), so the search order is trusted for them.
 * null: no song title is in the sentence (the caller shows candidates rather than guessing).
 */
export function pickHit(query: string, hits: SpotifyHits, want: 'any' | 'playlist' | 'artist'): Hit | null {
  if (want === 'playlist') {
    const p = hits.playlists[0]
    return p ? { kind: 'playlist', uri: p.uri, label: p.name } : null
  }
  if (want === 'artist') {
    const a = hits.artists[0]
    return a ? { kind: 'artist', uri: a.uri, label: a.name } : null
  }
  const q = norm(query)
  const t = hits.tracks.find((t) => {
    const n = norm(t.name)
    return n.length >= MIN_NAME && q.includes(n)
  })
  return t ? { kind: 'track', uri: t.uri, label: trackLabel(t) } : null
}

export function trackLabel(t: { name: string; artists: string[] }): string {
  return t.artists.length ? `${t.artists.join(', ')} - ${t.name}` : t.name
}
