import { createHash, randomBytes } from 'node:crypto'

/** Google OAuth for a desktop app: loopback redirect + PKCE (the user's own client). */
export type ClientInfo = { clientId: string; clientSecret: string }
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
/** scope: what the user actually granted (space-separated), when Google says. */
export type Tokens = { accessToken: string; expiresAt: number; refreshToken?: string; scope?: string }

export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events'
]
/** Asked for, but not needed to connect: Google Tasks (stage 3.5-4). */
export const OPTIONAL_SCOPES = ['https://www.googleapis.com/auth/tasks']
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

export class GoogleAuthError extends Error {
  constructor(readonly code: string) {
    super(`google auth: ${code}`)
  }
}

/** The JSON the Cloud console gives for a "Desktop app" client; null for anything else. */
export function parseClientFile(text: string): ClientInfo | null {
  try {
    const j = JSON.parse(text.replace(/^﻿/, '')) as {
      installed?: { client_id?: unknown; client_secret?: unknown }
    }
    const id = j.installed?.client_id
    const secret = j.installed?.client_secret
    if (typeof id !== 'string' || typeof secret !== 'string' || !id || !secret) return null
    return { clientId: id, clientSecret: secret }
  } catch {
    return null
  }
}

export function pkcePair(random: (n: number) => Buffer = randomBytes): {
  verifier: string
  challenge: string
} {
  const verifier = random(48).toString('base64url') // 64 chars
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export function authUrl(
  c: ClientInfo,
  redirectUri: string,
  challenge: string,
  state: string
): string {
  const q = new URLSearchParams({
    client_id: c.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: [...SCOPES, ...OPTIONAL_SCOPES].join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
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
    if (j.error === 'invalid_grant') throw new GoogleAuthError('invalid_grant')
    throw new Error(`token endpoint ${res.status} ${j.error ?? ''}`.trim())
  }
  if (typeof j.access_token !== 'string') throw new Error('token endpoint: no access_token')
  return {
    accessToken: j.access_token,
    expiresAt: now + (j.expires_in ?? 3600) * 1000,
    ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}),
    ...(j.scope ? { scope: j.scope } : {})
  }
}

export function exchangeCode(
  f: Fetch,
  c: ClientInfo,
  code: string,
  verifier: string,
  redirectUri: string,
  now: number
): Promise<Tokens> {
  return tokenRequest(
    f,
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: redirectUri
    },
    now
  )
}

export function refreshAccess(
  f: Fetch,
  c: ClientInfo,
  refreshToken: string,
  now: number
): Promise<Tokens> {
  return tokenRequest(
    f,
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: c.clientId,
      client_secret: c.clientSecret
    },
    now
  )
}

/** Best effort: the token is forgotten locally whatever Google answers. */
export async function revokeToken(f: Fetch, token: string): Promise<void> {
  try {
    await f(`${REVOKE_URL}?${new URLSearchParams({ token })}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }
    })
  } catch {
    // offline or already revoked
  }
}

/** A one-shot HTTP listener on 127.0.0.1, port chosen by the OS. */
export type Listen = (
  handler: (url: URL, reply: (status: number, html: string) => void) => void
) => Promise<{ port: number; close(): void }>

const page = (text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Haru</title><p style="font:16px sans-serif;margin:3em">${text}</p>`

/**
 * Waits for Google's redirect back to the loopback address. Only a request carrying `state`
 * is accepted; the listener closes on the code, a denial, a timeout or cancel().
 */
export function waitForCode(
  listen: Listen,
  state: string,
  ms: number
): { redirectUri: Promise<string>; code: Promise<string>; cancel(): void } {
  let settle: { ok: (c: string) => void; fail: (e: Error) => void } | null = null
  let server: { close(): void } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const finish = (): void => {
    clearTimeout(timer)
    server?.close()
    settle = null
  }
  const code = new Promise<string>((ok, fail) => {
    settle = { ok, fail }
  })
  const redirectUri = listen((url, reply) => {
    if (url.searchParams.get('state') !== state) {
      reply(400, page('잘못된 요청이에요.'))
      return
    }
    const s = settle
    const error = url.searchParams.get('error')
    const c = url.searchParams.get('code')
    if (error || !c) {
      reply(200, page('연결을 취소했어요. 이 창은 닫아도 돼요.'))
      finish()
      s?.fail(new Error('denied'))
      return
    }
    reply(200, page('하루에 연결했어요. 이 창은 닫아도 돼요.'))
    finish()
    s?.ok(c)
  }).then((srv) => {
    server = srv
    timer = setTimeout(() => {
      const s = settle
      finish()
      s?.fail(new Error('timeout'))
    }, ms)
    return `http://127.0.0.1:${srv.port}`
  })
  redirectUri.catch((e: Error) => {
    const s = settle
    finish()
    s?.fail(e)
  })
  return {
    redirectUri,
    code,
    cancel: () => {
      const s = settle
      finish()
      s?.fail(new Error('cancelled'))
    }
  }
}
