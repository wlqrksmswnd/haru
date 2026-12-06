import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Presentation } from '../../src/main/commands/types'
import { GoogleService, type GoogleMemory, type ServiceDeps } from '../../src/main/google/service'
import type { Listen } from '../../src/main/google/oauth'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const CLIENT = JSON.stringify({ installed: { client_id: 'id', client_secret: 'sec' } })

function setup(
  opts: {
    clientFile?: string | null
    clientName?: string
    token?: string
    google?: GoogleMemory
    scope?: string
  } = {}
) {
  const files = new Map<string, Buffer>()
  const dir = 'U'
  if (opts.clientFile !== null) files.set(path.join(dir, opts.clientName ?? 'google-client.json'), Buffer.from(opts.clientFile ?? CLIENT))
  if (opts.token) files.set(path.join(dir, 'google-token.bin'), Buffer.from(`enc:${opts.token}`))
  let mem: GoogleMemory | null = opts.google ?? null
  const shown: Presentation[] = []
  const timers: { fn: () => void; ms: number; id: number }[] = []
  let nextId = 0
  let handler: Parameters<Listen>[0] = () => {}
  const listen: Listen = async (h) => {
    handler = h
    return { port: 5000, close: () => {} }
  }
  const fetch = vi.fn(async (url: string) => {
    if (url.startsWith('https://oauth2.googleapis.com/token'))
      return json(200, {
        access_token: 'at',
        expires_in: 3600,
        refresh_token: 'rt',
        ...(opts.scope ? { scope: opts.scope } : {})
      })
    if (url.includes('/profile')) return json(200, { emailAddress: 'Me@Gmail.com' })
    if (url.includes('revoke')) return json(200, {})
    if (url.includes('/messages?')) return json(200, { messages: [] })
    if (url.includes('/events?')) return json(200, { items: [] })
    return json(404, {})
  })
  const opened: string[] = []
  const deps: ServiceDeps = {
    dir,
    fetch,
    listen,
    openExternal: (u) => void opened.push(u),
    io: {
      read: (p) => files.get(p) ?? null,
      write: (p, b) => void files.set(p, b),
      remove: (p) => void files.delete(p),
      exists: (p) => files.has(p),
      list: (d) => [...files.keys()].filter((p) => path.dirname(p) === d).map((p) => path.basename(p))
    },
    crypt: {
      available: () => true,
      encrypt: (s) => Buffer.from(`enc:${s}`),
      decrypt: (b) => b.toString().slice(4)
    },
    now: () => new Date(2026, 11, 5, 10).getTime(),
    timers: {
      set: (fn, ms) => {
        const id = ++nextId
        timers.push({ fn, ms, id })
        return id
      },
      clear: (id) => {
        const i = timers.findIndex((t) => t.id === id)
        if (i >= 0) timers.splice(i, 1)
      }
    },
    memory: { get: () => mem, set: (g) => (mem = g) },
    notify: (p) => void shown.push(p),
    notifyWhenFree: (p) => void shown.push(p),
    copy: vi.fn(),
    openUrl: vi.fn(),
    showItemInFolder: vi.fn(),
    downloads: () => 'D',
    tz: 'Asia/Seoul',
    onChange: vi.fn()
  }
  const svc = new GoogleService(deps)
  return {
    svc,
    deps,
    files,
    shown,
    timers,
    opened,
    mem: () => mem,
    redirect: (q: string) => handler(new URL(`http://127.0.0.1:5000/${q}`), () => {})
  }
}
const texts = (shown: Presentation[]) => shown.map((p) => (p.kind === 'bubble' ? p.text : p.kind))
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('GoogleService', () => {
  it('starts disconnected without a token, with no timers', () => {
    const s = setup()
    s.svc.start()
    expect(s.svc.state).toBe('disconnected')
    expect(s.timers).toHaveLength(0)
    expect(s.svc.aiContext()).toBeUndefined()
  })

  it('connect without the client file says so and opens nothing', async () => {
    const s = setup({ clientFile: null })
    await s.svc.connect()
    expect(texts(s.shown)).toEqual(['google-client.json이 없어요. 준비 방법은 문서를 봐 주세요'])
    expect(s.opened).toEqual([])
  })

  it.each(['google-client.json.json', 'client_secret_123-abc.apps.googleusercontent.com.json'])(
    'finds the client file named %s (hidden extensions, the name Google gives)',
    async (name) => {
      const s = setup({ clientName: name })
      const done = s.svc.connect()
      await flush()
      expect(s.opened).toHaveLength(1)
      s.svc.stop()
      void done
    }
  )

  it('a client file of the wrong kind says so', async () => {
    const s = setup({ clientFile: JSON.stringify({ web: { client_id: 'a', client_secret: 'b' } }) })
    await s.svc.connect()
    expect(texts(s.shown)).toEqual([
      "google-client.json 형식이 달라요. '데스크톱 앱' 클라이언트의 JSON인지 확인해 주세요"
    ])
    expect(s.opened).toEqual([])
  })

  it('connect: browser, code, token saved, account remembered, watchers on', async () => {
    const s = setup()
    const done = s.svc.connect()
    await flush()
    expect(s.opened).toHaveLength(1)
    const auth = new URL(s.opened[0])
    expect(auth.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5000')
    s.redirect(`?state=${auth.searchParams.get('state')}&code=c0de`)
    await done
    expect(s.svc.state).toBe('connected')
    expect(s.svc.email).toBe('me@gmail.com')
    expect(s.files.get(path.join('U', 'google-token.bin'))?.toString()).toBe('enc:rt')
    expect(s.mem()).toEqual({
      email: 'me@gmail.com',
      seenMail: null,
      mailSince: null,
      firedReminders: {},
      todoDigestDate: null
    })
    expect(texts(s.shown)).toContain('Google에 연결했어요 (me@gmail.com)')
    expect(s.timers.length).toBeGreaterThan(0)
    expect(s.svc.aiContext()).toEqual({ today: '2026-12-05 토요일' })
    expect(s.deps.onChange).toHaveBeenCalled()
  })

  it('connect again while waiting (Google showed an error page): drops the old wait, opens the browser again', async () => {
    const s = setup()
    const first = s.svc.connect()
    await flush()
    const second = s.svc.connect()
    await first
    await flush()
    expect(s.opened).toHaveLength(2)
    expect(texts(s.shown)).not.toContain('Google 연결을 취소했어요')
    const auth = new URL(s.opened[1])
    s.redirect(`?state=${auth.searchParams.get('state')}&code=c0de`)
    await second
    expect(s.svc.state).toBe('connected')
    expect(texts(s.shown)).toContain('Google에 연결했어요 (me@gmail.com)')
  })

  it('a permission left unticked: says so and keeps nothing', async () => {
    const s = setup({ scope: 'https://www.googleapis.com/auth/gmail.readonly' })
    const done = s.svc.connect()
    await flush()
    const auth = new URL(s.opened[0])
    s.redirect(`?state=${auth.searchParams.get('state')}&code=c0de`)
    await done
    expect(texts(s.shown)).toContain(
      'Gmail·캘린더 권한이 빠졌어요. 다시 연결할 때 두 항목 모두 체크해 주세요'
    )
    expect(s.svc.state).toBe('disconnected')
    expect(s.files.has(path.join('U', 'google-token.bin'))).toBe(false)
    expect(s.mem()).toBe(null)
    expect(s.timers).toHaveLength(0)
  })

  it('Tasks is optional: connected without it; granted scopes are kept (stage 3.5-4)', async () => {
    const both = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events'
    for (const scope of [both, `${both} https://www.googleapis.com/auth/tasks`]) {
      const s = setup({ scope })
      const done = s.svc.connect()
      await flush()
      const auth = new URL(s.opened[0])
      expect(auth.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/tasks')
      s.redirect(`?state=${auth.searchParams.get('state')}&code=c0de`)
      await done
      expect(s.svc.state).toBe('connected')
      expect(s.mem()?.scopes).toEqual(scope.split(' '))
    }
  })

  it('a saved token starts the watchers', () => {
    const s = setup({
      token: 'rt',
      google: { email: 'me@gmail.com', seenMail: [], mailSince: 1, firedReminders: {}, todoDigestDate: null }
    })
    s.svc.start()
    expect(s.svc.state).toBe('connected')
    expect(s.timers.map((t) => t.ms).sort()).toEqual([0, 0])
  })

  it('disconnect revokes, forgets and stops', async () => {
    const s = setup({
      token: 'rt',
      google: { email: 'me@gmail.com', seenMail: [], mailSince: 1, firedReminders: {}, todoDigestDate: null }
    })
    s.svc.start()
    await s.svc.disconnect()
    expect(s.svc.state).toBe('disconnected')
    expect(s.mem()).toBe(null)
    expect(s.files.has(path.join('U', 'google-token.bin'))).toBe(false)
    expect(s.timers).toHaveLength(0)
    expect(texts(s.shown)).toEqual(['Google 연결을 끊었어요'])
  })
})
