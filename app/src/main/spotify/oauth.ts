import type { Fetch, Tokens } from '../google/oauth'

/**
 * Spotify sign-in for a desktop app: Authorization Code with PKCE on a loopback redirect
 * (the user's own app, no client secret). The redirect is fixed: it must match the one
 * registered in the Spotify dashboard character for character (docs/spotify-setup.md).
 */
export const SPOTIFY_PORT = 47617
export const SPOTIFY_REDIRECT = `http://127.0.0.1:${SPOTIFY_PORT}/callback`
export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing'
]
const AUTH_URL = 'https://accounts.spotify.com/authorize'
const TOKEN_URL = 'https://accounts.spotify.com/api/token'

/**
 * premium: 403 PREMIUM_REQUIRED. noDevice: 404 NO_ACTIVE_DEVICE. disconnected: the refresh
 * token stopped working (invalid_grant). notConnected: no token. api: anything else.
 */
export type SpotifyErrorCode = 'premium' | 'noDevice' | 'disconnected' | 'notConnected' | 'api'
export class SpotifyError extends Error {
  constructor(
    readonly code: SpotifyErrorCode,
    detail?: string
  ) {
    super(`spotify: ${code}${detail ? ` ${detail}` : ''}`)
  }
}

export function spotifyAuthUrl(clientId: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: SPOTIFY_REDIRECT,
    scope: SPOTIFY_SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state
  })
  return `${AUTH_URL}?${q}`
}

async function tokenRequest(f: Fetch, body: Record<string, string>, now: number): Promise<Tokens> {
  const res = await f(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  })
  const j = (await res.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    refresh_token?: string
    scope?: string
    error?: string
  }
  if (!res.ok) {
    if (j.error === 'invalid_grant') throw new SpotifyError('disconnected')
    throw new SpotifyError('api', `token ${res.status} ${j.error ?? ''}`.trim())
  }
  if (typeof j.access_token !== 'string') throw new SpotifyError('api', 'token: no access_token')
  return {
    accessToken: j.access_token,
    expiresAt: now + (j.expires_in ?? 3600) * 1000,
    ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}),
    ...(j.scope ? { scope: j.scope } : {})
  }
}

export function exchangeSpotifyCode(
  f: Fetch,
  clientId: string,
  code: string,
  verifier: string,
  now: number
): Promise<Tokens> {
  return tokenRequest(
    f,
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: SPOTIFY_REDIRECT
    },
    now
  )
}

/** Spotify may answer with a new refresh token that replaces the old one. */
export function refreshSpotify(
  f: Fetch,
  clientId: string,
  refreshToken: string,
  now: number
): Promise<Tokens> {
  return tokenRequest(
    f,
    { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId },
    now
  )
}
