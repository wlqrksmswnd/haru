import {
  GoogleAuthError,
  refreshAccess,
  revokeToken,
  type ClientInfo,
  type Fetch,
  type Tokens
} from './oauth'
import type { TokenStore } from './tokenStore'

export type GoogleState = 'disconnected' | 'connected' | 'expired'
export class NotConnectedError extends Error {
  constructor() {
    super('google not connected')
  }
}

/** Refresh this long before the access token runs out. */
const EARLY_MS = 60_000

/** Authorized JSON calls to Google APIs. Refreshes the access token and retries one 401. */
export class GoogleClient {
  private refresh: string | null
  private access: { token: string; expiresAt: number } | null = null
  private expired = false

  constructor(
    private readonly deps: {
      fetch: Fetch
      client: () => ClientInfo | null
      store: Pick<TokenStore, 'load' | 'save' | 'clear'>
      now: () => number
      /** The refresh token stopped working (password change, revoked): called once. */
      onExpired: () => void
    }
  ) {
    this.refresh = deps.store.load()
  }

  get state(): GoogleState {
    if (this.expired) return 'expired'
    return this.refresh ? 'connected' : 'disconnected'
  }

  /** After the sign-in: false when the refresh token could not be stored safely. */
  connected(t: Tokens): boolean {
    this.expired = false
    this.access = { token: t.accessToken, expiresAt: t.expiresAt }
    if (!t.refreshToken) return false
    this.refresh = t.refreshToken
    return this.deps.store.save(t.refreshToken)
  }

  async disconnect(): Promise<void> {
    const token = this.refresh
    this.refresh = null
    this.access = null
    this.expired = false
    if (token) await revokeToken(this.deps.fetch, token)
    this.deps.store.clear()
  }

  get<T>(url: string): Promise<T> {
    return this.call<T>(url, { method: 'GET' })
  }

  post<T>(url: string, body: unknown): Promise<T> {
    return this.call<T>(url, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' }
    })
  }

  patch<T>(url: string, body: unknown): Promise<T> {
    return this.call<T>(url, {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' }
    })
  }

  delete(url: string): Promise<unknown> {
    return this.call<unknown>(url, { method: 'DELETE' })
  }

  private async token(force: boolean): Promise<string> {
    if (this.expired || !this.refresh) throw new NotConnectedError()
    const a = this.access
    if (!force && a && a.expiresAt - EARLY_MS > this.deps.now()) return a.token
    const client = this.deps.client()
    if (!client) throw new NotConnectedError()
    try {
      const t = await refreshAccess(this.deps.fetch, client, this.refresh, this.deps.now())
      this.access = { token: t.accessToken, expiresAt: t.expiresAt }
      return t.accessToken
    } catch (e) {
      if (e instanceof GoogleAuthError && e.code === 'invalid_grant') {
        this.expired = true
        this.access = null
        this.deps.onExpired()
        throw new NotConnectedError()
      }
      throw e
    }
  }

  private async call<T>(url: string, init: RequestInit): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.token(attempt > 0)
      const headers = { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` }
      const res = await this.deps.fetch(url, { ...init, headers })
      if (res.status === 401 && attempt === 0) continue
      if (!res.ok) throw new Error(`google api ${res.status}`)
      const text = await res.text()
      return (text === '' ? {} : JSON.parse(text)) as T
    }
  }
}
