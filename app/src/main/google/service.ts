import { randomBytes } from 'node:crypto'
import path from 'node:path'
import type { Presentation } from '../commands/types'
import type { Memory } from '../store/jsonStore'
import { saveAttachments } from './attachments'
import { createCalendar } from './calendar'
import { CalendarWatcher } from './calendarWatcher'
import { GoogleClient, type GoogleState } from './client'
import { createGmail, type Gmail } from './gmail'
import { MailWatcher } from './mailWatcher'
import { Notices } from './notices'
import {
  authUrl,
  exchangeCode,
  parseClientFile,
  pkcePair,
  SCOPES,
  waitForCode,
  type ClientInfo,
  type Fetch,
  type Listen
} from './oauth'
import { localDate } from './reminders'
import { TokenStore, type Crypt, type FileIo } from './tokenStore'
import { createGoogleTools, EXPIRED, type GoogleTools } from './tools'
import { createTasks, TASKS_SCOPE } from './tasks'

export type GoogleMemory = NonNullable<Memory['google']>

export type ServiceDeps = {
  /** %APPDATA%\Haru: google-client.json (the user's) and google-token.bin (encrypted) */
  dir: string
  fetch: Fetch
  listen: Listen
  openExternal(url: string): void
  io: FileIo & { exists(p: string): boolean; list(dir: string): string[] }
  crypt: Crypt
  now: () => number
  timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
  memory: { get(): GoogleMemory | null; set(g: GoogleMemory | null): void }
  /** For answers to the user's own action (connect, disconnect). */
  notify(p: Presentation): void
  /** For notices nobody asked for; `priority` for a verification code. */
  notifyWhenFree(p: Presentation, priority?: boolean): void
  copy(text: string): void
  openUrl(url: string): void
  showItemInFolder(file: string): void
  downloads(): string
  tz: string
  /** Safe mode: moving and deleting events ask first (true when left out). */
  safeMode?: () => boolean
  /** Connection state changed: rebuild the tray menu. */
  onChange(): void
}

export const CLIENT_FILE = 'google-client.json'
export const TOKEN_FILE = 'google-token.bin'
const SIGN_IN_MS = 5 * 60_000
const MAIL_MS = 20_000
const MAIL_MAX_BACKOFF_MS = 5 * 60_000
const CAL_TICK_MS = 30_000
const CAL_REFRESH_MS = 5 * 60_000
const WEEKDAYS = '일월화수목금토'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const FRESH = { seenMail: null, mailSince: null, firedReminders: {}, todoDigestDate: null }
export const MISSING_SCOPE =
  'Gmail·캘린더 권한이 빠졌어요. 다시 연결할 때 두 항목 모두 체크해 주세요'

/** Google connection, its two watchers and the voice tools, all on injected I/O. */
export class GoogleService {
  readonly tools: GoogleTools
  private readonly client: GoogleClient
  private readonly gmail: Gmail
  private readonly notices = new Notices()
  private readonly mail: MailWatcher
  private readonly cal: CalendarWatcher
  private handles: unknown[] = []
  /** Bumped on stop so a loop still awaiting a request does not schedule itself again. */
  private generation = 0
  private lastRefresh = -Infinity
  /** The sign-in being waited for; a new connect replaces it (Google's error pages never come back). */
  private signIn: { cancel(): void } | null = null

  constructor(private readonly d: ServiceDeps) {
    const store = new TokenStore(path.join(d.dir, TOKEN_FILE), d.crypt, d.io)
    this.client = new GoogleClient({
      fetch: d.fetch,
      client: () => this.clientInfo(),
      store,
      now: d.now,
      onExpired: () => {
        this.stop()
        d.notify(bubble(EXPIRED))
        d.onChange()
      }
    })
    this.gmail = createGmail(this.client)
    const calendar = createCalendar(this.client)
    const notify = (p: Presentation, priority?: boolean): void => d.notifyWhenFree(p, priority)
    this.mail = new MailWatcher({
      gmail: this.gmail,
      me: () => d.memory.get()?.email ?? null,
      state: () => ({
        seenMail: d.memory.get()?.seenMail ?? null,
        since: d.memory.get()?.mailSince ?? null
      }),
      save: (s) => this.saveMemory({ seenMail: s.seenMail, mailSince: s.since }),
      notices: this.notices,
      notify,
      now: d.now
    })
    const now = (): Date => new Date(d.now())
    this.cal = new CalendarWatcher({
      calendar,
      now,
      state: () => ({
        firedReminders: d.memory.get()?.firedReminders ?? {},
        todoDigestDate: d.memory.get()?.todoDigestDate ?? null
      }),
      save: (s) => this.saveMemory(s),
      notices: this.notices,
      notify: (p) => notify(p)
    })
    this.tools = createGoogleTools({
      state: () => this.state,
      calendar,
      gmail: this.gmail,
      notices: this.notices,
      now,
      tz: d.tz,
      copy: d.copy,
      openUrl: d.openUrl,
      saveAttachments: (msgId) =>
        saveAttachments(this.gmail, msgId, d.downloads(), {
          exists: d.io.exists,
          write: d.io.write
        }),
      reveal: d.showItemInFolder,
      safeMode: () => d.safeMode?.() ?? true,
      tasks: createTasks(this.client),
      tasksGranted: () => (d.memory.get()?.scopes ?? []).includes(TASKS_SCOPE),
      afterInsert: () => {
        this.lastRefresh = -Infinity // read again at the next calendar tick
      }
    })
  }

  get state(): GoogleState {
    return this.client.state
  }

  get email(): string | null {
    return this.d.memory.get()?.email ?? null
  }

  /** For the AI: offered only when connected. */
  aiContext(): { today: string } | undefined {
    if (this.state !== 'connected') return undefined
    const n = new Date(this.d.now())
    return { today: `${localDate(n)} ${WEEKDAYS[n.getDay()]}요일` }
  }

  /** At app start: watch if a token was saved. */
  start(): void {
    if (this.state === 'connected') this.startWatchers()
  }

  stop(): void {
    this.generation++
    for (const h of this.handles) this.d.timers.clear(h)
    this.handles = []
  }

  async connect(): Promise<void> {
    const r = this.readClient()
    if ('missing' in r) {
      return this.d.notify(bubble(`${CLIENT_FILE}이 없어요. 준비 방법은 문서를 봐 주세요`))
    }
    if ('invalid' in r) {
      return this.d.notify(
        bubble(`${CLIENT_FILE} 형식이 달라요. '데스크톱 앱' 클라이언트의 JSON인지 확인해 주세요`)
      )
    }
    const client = r.client
    this.signIn?.cancel()
    const { verifier, challenge } = pkcePair()
    const state = randomBytes(16).toString('hex')
    const wait = waitForCode(this.d.listen, state, SIGN_IN_MS)
    this.signIn = wait
    const current = (): boolean => this.signIn === wait
    try {
      const redirectUri = await wait.redirectUri
      this.d.openExternal(authUrl(client, redirectUri, challenge, state))
      this.d.notify(bubble('브라우저에서 Google 로그인을 마쳐 주세요'))
      let code: string
      try {
        code = await wait.code
      } catch {
        // replaced by a newer connect: that one speaks
        if (current()) this.d.notify(bubble('Google 연결을 취소했어요'))
        return
      }
      const tokens = await exchangeCode(this.d.fetch, client, code, verifier, redirectUri, this.d.now())
      // The consent screen lets each permission be unticked: without both, every call is a 403.
      const granted = tokens.scope?.split(' ') ?? SCOPES
      if (!SCOPES.every((s) => granted.includes(s))) {
        this.client.connected(tokens)
        await this.client.disconnect()
        return this.d.notify(bubble(MISSING_SCOPE))
      }
      const stored = this.client.connected(tokens)
      const email = await this.gmail.profile()
      this.d.memory.set({ email, ...FRESH, ...(tokens.scope ? { scopes: granted } : {}) })
      this.stop()
      this.startWatchers()
      this.d.notify(
        bubble(
          stored
            ? `Google에 연결했어요 (${email})`
            : `Google에 연결했어요 (${email}). 토큰을 안전하게 저장할 수 없어서 다음 실행 때 다시 연결해야 해요`
        )
      )
    } catch (e) {
      console.error('[haru] google connect failed:', e instanceof Error ? e.message : e)
      this.d.notify(bubble('Google에 연결하지 못했어요'))
    } finally {
      if (current()) this.signIn = null
      this.d.onChange()
    }
  }

  async disconnect(): Promise<void> {
    this.stop()
    await this.client.disconnect()
    this.d.memory.set(null)
    this.d.notify(bubble('Google 연결을 끊었어요'))
    this.d.onChange()
  }

  private clientInfo(): ClientInfo | null {
    const r = this.readClient()
    return 'client' in r ? r.client : null
  }

  /**
   * google-client.json, or the same with a second ".json" (Explorer hides extensions), or the
   * name Google downloads it as (client_secret_….json).
   */
  private readClient(): { client: ClientInfo } | { missing: true } | { invalid: true } {
    let names: string[] = []
    try {
      names = this.d.io.list(this.d.dir)
    } catch {
      // no folder yet
    }
    const candidates = [
      CLIENT_FILE,
      `${CLIENT_FILE}.json`,
      ...names.filter((n) => /^client_secret.*\.json$/i.test(n)).sort()
    ]
    let found = false
    for (const name of candidates) {
      const b = this.d.io.read(path.join(this.d.dir, name))
      if (!b) continue
      found = true
      const client = parseClientFile(b.toString('utf8'))
      if (client) return { client }
    }
    return found ? { invalid: true } : { missing: true }
  }

  private saveMemory(part: Partial<GoogleMemory>): void {
    const g = this.d.memory.get()
    if (g) this.d.memory.set({ ...g, ...part })
  }

  private startWatchers(): void {
    const gen = this.generation
    const later = (fn: () => void, ms: number): void => {
      if (gen !== this.generation) return
      const h = this.d.timers.set(() => {
        this.handles = this.handles.filter((x) => x !== h)
        fn()
      }, ms)
      this.handles.push(h)
    }
    let backoff = MAIL_MS
    const mailLoop = async (): Promise<void> => {
      if (!this.d.memory.get()) {
        // a token from before, but the account is not known yet
        try {
          const email = await this.gmail.profile()
          this.d.memory.set({ email, ...FRESH })
        } catch {
          // try again next time
        }
      }
      const ok = this.d.memory.get() ? await this.mail.tick() : false
      backoff = ok ? MAIL_MS : Math.min(backoff * 2, MAIL_MAX_BACKOFF_MS)
      later(() => void mailLoop(), backoff)
    }
    const calLoop = async (): Promise<void> => {
      if (this.d.now() - this.lastRefresh >= CAL_REFRESH_MS) {
        if (await this.cal.refresh()) this.lastRefresh = this.d.now()
      }
      if (this.d.memory.get()) this.cal.tick()
      later(() => void calLoop(), CAL_TICK_MS)
    }
    later(() => void mailLoop(), 0)
    later(() => void calLoop(), 0)
  }
}
