import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { pickId, type Presentation, type ToolOutcome } from '../commands/types'
import { pkcePair, waitForCode, type Fetch, type Listen } from '../google/oauth'
import { TokenStore, type Crypt, type FileIo } from '../google/tokenStore'
import {
  pickHit,
  SpotifyClient,
  SpotifyError,
  trackLabel,
  type Hit,
  type SpotifyDevice,
  type SpotifyHits,
  type SpotifyState
} from './client'
import { exchangeSpotifyCode, SPOTIFY_PORT, spotifyAuthUrl } from './oauth'

export type SpotifyServiceDeps = {
  /** %APPDATA%\Haru: spotify-token.bin (encrypted) */
  dir: string
  fetch: Fetch
  /** A one-shot listener on 127.0.0.1:SPOTIFY_PORT (fixed: Spotify checks the redirect). */
  listen: Listen
  openExternal(url: string): void
  io: FileIo
  crypt: Crypt
  now: () => number
  sleep(ms: number): Promise<void>
  /** This PC's name (os.hostname()): the Spotify desktop app's device is named after it. */
  hostname(): string
  /** Starts the Spotify desktop app (the usual app launch). */
  launchSpotify(): Promise<unknown>
  /** config.json spotifyClientId: the user's own app; '' when not set up. */
  clientId(): string
  /** For answers to the user's own action (connect, disconnect). */
  notify(p: Presentation): void
  /** Connection state changed: rebuild the tray menu. */
  onChange(): void
}

export const TOKEN_FILE = 'spotify-token.bin'
export const DEVICE_WAIT_MS = 5_000
const DEVICE_POLL_MS = 1_000
const SIGN_IN_MS = 5 * 60_000
/** How many songs a candidate card offers (plus the first artist). */
const CANDIDATE_TRACKS = 3

export const NOT_CONNECTED = "Spotify를 연결하면 곡을 골라 틀 수 있어요. 트레이 'Spotify 연결'"
export const DISCONNECTED = 'Spotify 연결이 끊겼어요. 트레이에서 다시 연결해 주세요'
export const PREMIUM = '곡을 골라 틀려면 Spotify Premium이 필요해요. 재생·멈춤·다음 곡은 돼요'
export const NO_DEVICE = 'Spotify 앱을 켜 주세요'
export const PORT_BUSY = `${SPOTIFY_PORT} 포트가 바빠서 연결을 못 해요`
export const NO_CLIENT_ID =
  'config.json에 spotifyClientId가 없어요. 준비 방법은 docs/spotify-setup.md를 봐 주세요'
const FAILED = 'Spotify에 요청하지 못했어요'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
/** 을 after a final consonant, else 를 (Hangul); 을(를) for anything else. */
function eul(word: string): string {
  const c = word.trim().slice(-1).charCodeAt(0) - 0xac00
  if (!(c >= 0 && c < 11172)) return '을(를)'
  return c % 28 === 0 ? '를' : '을'
}

/** What a failed call says; noDevice only after the device fallback has had its turn. */
function errorText(e: unknown): string {
  if (e instanceof SpotifyError) {
    if (e.code === 'premium') return PREMIUM
    if (e.code === 'noDevice') return NO_DEVICE
    if (e.code === 'disconnected') return DISCONNECTED
    if (e.code === 'notConnected') return NOT_CONNECTED
  }
  console.error('[haru] spotify:', e instanceof Error ? e.message : e)
  return FAILED
}

/**
 * Spotify connection and the Web API calls behind the voice commands (stage 3.5-8).
 * A song is chosen only when its title is in the sentence; otherwise a candidate card.
 */
export class SpotifyService {
  private readonly client: SpotifyClient
  /** The sign-in being waited for; a new connect replaces it. */
  private signIn: { cancel(): void } | null = null

  constructor(private readonly d: SpotifyServiceDeps) {
    this.client = new SpotifyClient({
      fetch: d.fetch,
      clientId: () => d.clientId().trim(),
      store: new TokenStore(path.join(d.dir, TOKEN_FILE), d.crypt, d.io),
      now: d.now,
      // the call that found it says so (DISCONNECTED); the tray shows "Spotify 다시 연결"
      onExpired: () => d.onChange()
    })
  }

  get state(): SpotifyState {
    return this.client.state
  }

  connected(): boolean {
    return this.client.state === 'connected'
  }

  /** Whether Spotify was ever set up (a client id in config.json); without it the play rule does not exist. */
  configured(): boolean {
    return this.d.clientId().trim() !== ''
  }

  async connect(): Promise<void> {
    const clientId = this.d.clientId().trim()
    if (!clientId) return this.d.notify(bubble(NO_CLIENT_ID))
    this.signIn?.cancel()
    const { verifier, challenge } = pkcePair()
    const state = randomBytes(16).toString('hex')
    const wait = waitForCode(this.d.listen, state, SIGN_IN_MS)
    this.signIn = wait
    const current = (): boolean => this.signIn === wait
    wait.code.catch(() => {}) // a failed listen rejects both; handled below
    try {
      try {
        await wait.redirectUri // only to know the listener is up: the redirect itself is fixed
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') return this.d.notify(bubble(PORT_BUSY))
        throw e
      }
      this.d.openExternal(spotifyAuthUrl(clientId, challenge, state))
      this.d.notify(bubble('브라우저에서 Spotify 로그인을 마쳐 주세요'))
      let code: string
      try {
        code = await wait.code
      } catch {
        // replaced by a newer connect: that one speaks
        if (current()) this.d.notify(bubble('Spotify 연결을 취소했어요'))
        return
      }
      const tokens = await exchangeSpotifyCode(this.d.fetch, clientId, code, verifier, this.d.now())
      const stored = this.client.connected(tokens)
      this.d.notify(
        bubble(
          stored
            ? 'Spotify에 연결했어요'
            : 'Spotify에 연결했어요. 토큰을 안전하게 저장할 수 없어서 다음 실행 때 다시 연결해야 해요'
        )
      )
    } catch (e) {
      console.error('[haru] spotify connect failed:', e instanceof Error ? e.message : e)
      this.d.notify(bubble('Spotify에 연결하지 못했어요'))
    } finally {
      if (current()) this.signIn = null
      this.d.onChange()
    }
  }

  async disconnect(): Promise<void> {
    await this.client.disconnect()
    this.d.notify(bubble('Spotify 연결을 끊었어요'))
    this.d.onChange()
  }

  /**
   * Search and play. `want`: 'artist' for "○○ 노래", 'playlist' for "○○ 플레이리스트".
   * A song whose title is in the sentence wins even then ("좋은 날 노래").
   */
  async play(query: string, want: 'any' | 'playlist' | 'artist'): Promise<ToolOutcome> {
    // Spotify never set up (no client id in config.json): a miss, so the sentence goes on to the
    // learned phrases and the AI as before this rule existed
    if (!this.d.clientId().trim()) return { present: bubble(NOT_CONNECTED), miss: true }
    const unconnected = this.unconnected()
    if (unconnected) return { present: bubble(unconnected) }
    let hits: SpotifyHits
    try {
      hits = await this.client.search(query)
    } catch (e) {
      return { present: bubble(errorText(e)) }
    }
    const hit = (want === 'artist' ? pickHit(query, hits, 'any') : null) ?? pickHit(query, hits, want)
    if (hit) return this.start(hit)
    const candidates: Hit[] = [
      ...hits.tracks
        .slice(0, CANDIDATE_TRACKS)
        .map((t): Hit => ({ kind: 'track', uri: t.uri, label: trackLabel(t) })),
      ...hits.artists.slice(0, 1).map((a): Hit => ({ kind: 'artist', uri: a.uri, label: a.name }))
    ]
    if (candidates.length === 0 && hits.playlists[0]) {
      const p = hits.playlists[0]
      candidates.push({ kind: 'playlist', uri: p.uri, label: p.name })
    }
    if (candidates.length === 0) return { present: bubble(`'${query}'${eul(query)} Spotify에서 못 찾았어요`) }
    return {
      confirm: {
        prompt: {
          kind: 'card',
          title: `'${query}' 무엇을 틀까요?`,
          rows: candidates.map((c, i) => ({ label: `${i + 1}번`, value: shown(c) })),
          actions: [
            ...candidates.map((_, i) => ({ id: pickId(i), label: `${i + 1}번 틀기` })),
            { id: 'no', label: '취소' }
          ]
        },
        // "응" names no song (like the other candidate cards)
        run: async () => bubble('몇 번인지 골라 주세요'),
        choices: candidates.map((c) => () => this.start(c))
      }
    }
  }

  /** The song now playing as a card; null when not connected or nothing plays (the caller moves on). */
  async nowPlaying(): Promise<ToolOutcome | null> {
    if (!this.connected()) return null
    let now: { track: string; artists: string[] } | null
    try {
      now = await this.client.now()
    } catch (e) {
      console.error('[haru] spotify now playing:', e instanceof Error ? e.message : e)
      return null
    }
    if (!now) return null
    return {
      present: {
        kind: 'card',
        title: '지금 나오는 곡',
        rows: [
          { label: '곡', value: now.track },
          { label: '가수', value: now.artists.join(', ') }
        ],
        actions: [{ id: 'copy', label: '복사' }]
      }
    }
  }

  /**
   * Shuffle or repeat through the API. Any failure (not connected, no Premium, no device) is a
   * `miss`: the caller presses the app's button instead, as before Spotify was connected.
   */
  async set(op: 'shuffle' | 'repeat', on: boolean): Promise<ToolOutcome> {
    const unconnected = this.unconnected()
    if (unconnected) return { present: bubble(unconnected), miss: true }
    try {
      if (op === 'shuffle') await this.client.setShuffle(on)
      else await this.client.setRepeat(on)
    } catch (e) {
      return { present: bubble(errorText(e)), miss: true }
    }
    const name = op === 'shuffle' ? '셔플' : '반복'
    return { present: bubble(`${name}${eul(name)} ${on ? '켰어요' : '껐어요'}`), ok: true }
  }

  private unconnected(): string | null {
    const s = this.client.state
    if (s === 'expired') return DISCONNECTED
    if (s === 'disconnected') return NOT_CONNECTED
    return null
  }

  /** Plays on the active device; with none, on this PC's Spotify app (started if need be). */
  private async start(hit: Hit): Promise<ToolOutcome> {
    const target = hit.kind === 'track' ? { uris: [hit.uri] } : { contextUri: hit.uri }
    try {
      try {
        await this.client.play(target)
      } catch (e) {
        if (!(e instanceof SpotifyError && e.code === 'noDevice')) throw e
        const device = await this.findDevice()
        if (!device) return { present: bubble(NO_DEVICE) }
        await this.client.play(target, device.id)
      }
    } catch (e) {
      return { present: bubble(errorText(e)) }
    }
    return { present: bubble(`▶ ${shown(hit)}`), ok: true }
  }

  /** This PC's desktop app, else any computer; with none, start Spotify and wait for it. */
  private async findDevice(): Promise<SpotifyDevice | null> {
    const host = this.d.hostname().toLowerCase()
    const choose = (list: SpotifyDevice[]): SpotifyDevice | null => {
      const computers = list.filter((x) => x.type === 'Computer')
      return computers.find((x) => x.name.toLowerCase() === host) ?? computers[0] ?? null
    }
    const first = choose(await this.client.devices())
    if (first) return first
    try {
      await this.d.launchSpotify()
    } catch (e) {
      console.error('[haru] starting Spotify failed:', e instanceof Error ? e.message : e)
    }
    const deadline = this.d.now() + DEVICE_WAIT_MS
    while (this.d.now() < deadline) {
      await this.d.sleep(DEVICE_POLL_MS)
      const found = choose(await this.client.devices())
      if (found) return found
    }
    return null
  }
}

function shown(h: Hit): string {
  return h.kind === 'artist' ? `${h.label} 노래 모음` : h.label
}
