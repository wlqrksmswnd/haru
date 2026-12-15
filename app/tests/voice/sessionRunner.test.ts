import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import type { Intent } from '../../src/main/commands/types'
import type { LearnedMatch } from '../../src/main/learn/phrases'
import type { Heard } from '../../src/main/voice/heard'
import { FRESH_MS, VoiceSession, type DismissWhy } from '../../src/main/voice/session'
import {
  CARD_ANSWER_MS,
  HINT_GAP_MS,
  MAX_WAITING,
  MAX_WORK_MS,
  SessionRunner
} from '../../src/main/voice/sessionRunner'

type Deps = ConstructorParameters<typeof SessionRunner>[0]
type Stat = Parameters<Deps['stats']>[0]
type Logged = Deps['orch']['lastLogged']
type Early = Deps['orch']['lastEarly']

const BUSY = '앞의 일을 하고 있어요'
const AGAIN = '다시 말해 주세요'
const NEED_WAKE = "'하루야'를 붙여 말해 주세요"
const CARD_NEEDS_WAKE = "'하루야, 응'이라고 말해 주세요"
const MIC_LOST = '마이크가 끊겨서 듣기를 멈췄어요. 다시 불러 주세요'

const note = (text: string): Heard => ({ text, final: true, note: true })
const said = (text: string): Heard => ({ text, final: true })
const live = (text: string): Heard => ({ text, final: false })
const wake = { ai: true, source: 'wake' }
const followup = { ai: false, source: 'followup' }

/** A promise settled by hand. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { wait, open }
}
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Like the real one where it matters: an answer or a new command takes the card away at once. */
class FakeOrch {
  card: object | null = null
  logged: Logged = null
  earlyResult: Early = null
  hasEarly = false
  calls: unknown[][] = []
  onHandle: (text: string) => Promise<void> | void = () => {}
  onEarly: () => Promise<void | 'miss'> | void | 'miss' = () => {}
  /** `show`: runQuiet's onShow, called right before the result shows. */
  onQuiet: (text: string, show: () => void) => Promise<'done' | 'miss'> | 'done' | 'miss' = (_, show) => {
    show()
    return 'done'
  }

  get waitingCard(): object | null {
    return this.card
  }
  get lastLogged(): Logged {
    return this.logged
  }
  get lastEarly(): Early {
    const r = this.earlyResult
    this.earlyResult = null
    return r
  }
  async runEarly(intent: Intent, source: string, text?: string): Promise<'done' | 'miss'> {
    this.calls.push(['runEarly', intent, source, text])
    this.earlyResult = null
    this.hasEarly = true
    if ((await this.onEarly()) !== 'miss') return 'done'
    this.hasEarly = false
    return 'miss'
  }
  dropEarly(): boolean {
    this.calls.push(['dropEarly'])
    if (!this.hasEarly) return false
    this.hasEarly = false
    this.earlyResult = 'ignored'
    return true
  }
  async handleTranscript(text: string, opts?: object): Promise<void> {
    this.calls.push(['handle', text, opts])
    if (this.hasEarly) {
      this.hasEarly = false
      this.earlyResult = 'same'
    }
    this.card = null
    await this.onHandle(text)
  }
  async runQuiet(
    intent: Intent,
    text: string,
    learned?: LearnedMatch,
    onShow?: () => void
  ): Promise<'done' | 'miss'> {
    this.calls.push(['quiet', intent, text, learned])
    if (this.card !== null) return 'miss'
    return this.onQuiet(text, onShow ?? (() => {}))
  }
  async cancelCard(): Promise<boolean> {
    this.calls.push(['cancelCard'])
    const had = this.card !== null
    this.card = null
    return had
  }
  closePanel(): void {
    this.calls.push(['closePanel'])
  }

  named(name: string): unknown[][] {
    return this.calls.filter((c) => c[0] === name)
  }
  /** The sentences given to handleTranscript, in order. */
  get handled(): unknown[] {
    return this.named('handle').map((c) => c[1])
  }
}

function setup(opts: { bare?: boolean; learned?: LearnedMatch } = {}) {
  const clock = { t: 1_000_000 }
  const now = (): number => clock.t
  const orch = new FakeOrch()
  const used: number[] = []
  /** Why Haru was sent back, each time. */
  const whys: DismissWhy[] = []
  /** Every argument of every sink, for the privacy tests. */
  const sinks: [string, unknown][] = []
  const of = <T>(name: string): T[] => sinks.filter((s) => s[0] === name).map((s) => s[1] as T)
  const session = new VoiceSession({
    now,
    setListening: () => {},
    // as index.ts does: sent back for any reason → the runner forgets what was open
    changed: (beside, why) => {
      if (why !== null) whys.push(why)
      if (!beside) runner.clear()
    }
  })
  let lastTarget = 100
  const runner = new SessionRunner({
    now,
    session,
    orch,
    match: (t) => matchIntent(t),
    learned: () => opts.learned ?? null,
    targets: { begin: () => ++lastTarget, use: (id) => used.push(id) },
    heard: (h) => sinks.push(['heard', h]),
    state: (s) => sinks.push(['state', s]),
    stats: (s) => sinks.push(['stats', s]),
    notify: (t) => sinks.push(['notify', t]),
    log: (l) => sinks.push(['log', l])
  })
  session.summon('hotkey', opts.bare ?? false)

  let seq = 0
  const start = (n = ++seq): number => {
    seq = n
    runner.onEvent({ type: 'speechStart', seq: n })
    return n
  }
  const partial = (n: number, text: string): void =>
    runner.onEvent({ type: 'partial', text, seq: n })
  const end = (n: number, text = ''): void =>
    runner.onEvent({ type: 'speechEnd', partial: text, source: 'session', seq: n })
  const read = (n: number, text: string): void =>
    runner.onEvent({ type: 'transcript', text, source: 'session', seq: n })
  const empty = (n: number, why: 'dropped' | 'whisper_empty'): void =>
    runner.onEvent({ type: 'transcript', text: '', source: 'session', seq: n, empty: why })
  /** One whole utterance, then everything it started gets a turn. */
  const say = async (text: string, ear = ''): Promise<void> => {
    const n = start()
    end(n, ear)
    read(n, text)
    await flush()
  }
  return {
    clock, orch, used, whys, sinks, session, runner, start, partial, end, read, empty, say,
    heard: () => of<Heard | null>('heard'),
    states: () => of<string>('state'),
    stats: () => of<Stat>('stats'),
    notified: () => of<string>('notify'),
    logs: () => of<string>('log')
  }
}

/** A voice command that leaves a card waiting. */
async function withCard(s: ReturnType<typeof setup>): Promise<object> {
  const card = { card: 1 }
  s.orch.onHandle = () => void (s.orch.card = card)
  await s.say('하루야, 8080 포트 꺼 줘')
  s.orch.onHandle = () => {}
  return card
}

test('the agreed values', () => {
  expect([CARD_ANSWER_MS, HINT_GAP_MS, MAX_WAITING]).toEqual([6_000, 60_000, 3])
})

describe('the line', () => {
  test('commands run one at a time in spoken order', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t.startsWith('크롬') ? first.wait : undefined)
    await s.say('하루야, 크롬 켜 줘')
    await s.say('하루야, 왼쪽에 둬')
    await s.say('소리 줄여 줘') // without the wake word: the same line
    await s.say('하루야, 내일 일정 뭐야?')
    expect(s.orch.calls.map((c) => c[0])).toEqual(['handle'])
    first.open()
    await flush()
    expect(s.orch.calls.map((c) => (c[0] === 'quiet' ? c[2] : c[1]))).toEqual([
      '크롬 켜 줘',
      '왼쪽에 둬',
      '소리 줄여 줘',
      '내일 일정 뭐야?'
    ])
  })

  test('a fourth waiting command is refused with a heard line', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t === '하나' ? first.wait : undefined)
    for (const t of ['하나', '둘', '셋', '넷']) await s.say(`하루야, ${t}`)
    expect(s.heard()).not.toContainEqual(note(BUSY)) // one running and three waiting
    await s.say('하루야, 다섯')
    expect(s.heard().at(-1)).toEqual(note(BUSY))
    first.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘', '셋', '넷'])
    // room again
    await s.say('하루야, 여섯')
    expect(s.orch.handled.at(-1)).toBe('여섯')
  })

  test('a fourth waiting command without the wake word is dropped silently and counted', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = () => first.wait
    for (const t of ['하나', '둘', '셋', '넷']) await s.say(`하루야, ${t}`)
    const before = s.heard().length
    await s.say('소리 줄여 줘')
    expect(s.heard()).toHaveLength(before)
    s.runner.clear()
    expect(s.stats()).toEqual([{ source: 'session', ignored: 1 }])
    first.open()
    await flush()
    expect(s.orch.named('quiet')).toEqual([])
  })

  test('stop words and card answers do not wait in line', async () => {
    const s = setup()
    await withCard(s)
    const slow = gate()
    s.orch.onHandle = () => slow.wait
    await s.say('응') // the answer runs at once, and is slow
    await s.say('하루야, 크롬 켜 줘') // waits behind it
    expect(s.orch.handled).toEqual(['8080 포트 꺼 줘', '응'])
    s.orch.card = {} // a notice of its own brought a card
    await s.say('그만')
    expect(s.orch.named('cancelCard')).toHaveLength(1)
    await s.say('됐어')
    expect(s.orch.named('closePanel')).toHaveLength(1)
    expect(s.orch.handled).toHaveLength(2)
    slow.open()
    await flush()
    expect(s.orch.handled.at(-1)).toBe('크롬 켜 줘')
  })

  test('each command uses the window in front when it was spoken', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t === '하나' ? first.wait : undefined)
    await s.say('하루야, 하나') // window 101
    await s.say('하루야, 둘') // 102
    await s.say('어쩌고 저쩌고') // 103, passed over
    await s.say('소리 줄여 줘') // 104
    expect(s.used).toEqual([101]) // only once it runs
    first.open()
    await flush()
    expect(s.used).toEqual([101, 102, 104])
  })

  test('a failing command does not stop the line', async () => {
    const s = setup()
    s.orch.onHandle = (t) => {
      if (t === '하나') throw new TypeError('하나 실패')
    }
    s.orch.onQuiet = () => Promise.reject(new Error('소리'))
    await s.say('하루야, 하나')
    await s.say('소리 줄여 줘')
    await s.say('하루야, 둘')
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.logs()).toContain('session command failed: TypeError')
    expect(s.logs()).toContain('session quiet failed: Error')
  })

  test('a sink that throws does not stop the line', async () => {
    const s = setup()
    s.sinks.push = (...x) => {
      if (x[0][0] === 'stats') throw new Error('disk full')
      return Array.prototype.push.apply(s.sinks, x)
    }
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.logs()).toContain('session command not recorded: Error')
  })

  test('dismissed while a command runs: the command still finishes', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t === '하나' ? first.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    await s.say('이제 가 봐')
    expect(s.session.beside).toBe(false)
    first.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.stats().map((x) => x.source)).toEqual(['session', 'session'])
  })

  test('queued work keeps its own words and window when seq starts over', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t === '하나' ? first.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘') // seq 2, window 102
    s.session.dismiss('hotkey')
    s.session.summon('hotkey', false)
    s.start(1)
    s.start(2) // window 104
    first.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.used).toEqual([101, 102])
  })
})

describe('who the words are for', () => {
  test('addressed speech goes to the orchestrator as wake with AI', async () => {
    const s = setup()
    await s.say('하루야, 내일 일정 뭐야?')
    expect(s.orch.calls).toEqual([['handle', '내일 일정 뭐야?', wake]])
  })

  test('a harmless command without the wake word runs quietly, a learned one with its phrase', async () => {
    const s = setup()
    await s.say('크롬 켜 줘')
    expect(s.orch.calls).toEqual([
      ['quiet', { kind: 'launchApp', app: '크롬' }, '크롬 켜 줘', undefined]
    ])
    const learned: LearnedMatch = { key: 'k', intent: { kind: 'launchApp', app: 'chrome' } }
    const l = setup({ learned })
    await l.say('인터넷 좀 띄워 봐')
    expect(l.orch.calls).toEqual([['quiet', learned.intent, '인터넷 좀 띄워 봐', learned]])
  })

  test('the first words after F8 count as addressed, the next do not', async () => {
    const s = setup({ bare: true })
    await s.say('내일 일정 뭐야?')
    await s.say('모레는 뭐야?')
    expect(s.orch.calls).toEqual([['handle', '내일 일정 뭐야?', wake]])
  })

  test('freshness is judged when the words are read: two begun in the window, only one is fresh', async () => {
    const s = setup({ bare: true })
    const a = s.start()
    s.end(a)
    const b = s.start()
    s.end(b)
    s.read(a, '내일 일정 뭐야?')
    s.read(b, '모레는 뭐야?')
    await flush()
    expect(s.orch.handled).toEqual(['내일 일정 뭐야?'])
  })

  test('fillers do not use up the first words', async () => {
    const s = setup({ bare: true })
    await s.say('음…')
    await s.say('')
    const n = s.start()
    s.empty(n, 'dropped')
    await s.say('내일 일정 뭐야?')
    expect(s.orch.handled).toEqual(['내일 일정 뭐야?'])
  })

  test('a stop word with nothing to stop uses up the first words', async () => {
    const s = setup({ bare: true })
    await s.say('취소')
    await s.say('내일 일정 뭐야?') // harmless, so it still runs, but not as said to Haru
    expect(s.orch.calls.map((c) => c[0])).toEqual(['quiet'])
  })

  test('"하루야" alone opens the window from the end of that utterance', async () => {
    const s = setup()
    const a = s.start()
    s.clock.t += 500
    s.end(a, '하루야') // the window opens here
    s.clock.t += 300
    const b = s.start() // begun while "하루야" is still being read
    s.clock.t += 2_000
    s.read(a, '하루야')
    s.end(b)
    s.read(b, '내일 일정 뭐야?')
    await flush()
    expect(s.orch.handled).toEqual(['내일 일정 뭐야?'])
    // one window, one sentence
    await s.say('모레는 뭐야?')
    expect(s.orch.handled).toHaveLength(1)
  })

  test('"하루야" alone as the first words opens a new window, not none', async () => {
    const s = setup({ bare: true })
    s.clock.t += FRESH_MS
    await s.say('하루야')
    s.clock.t += FRESH_MS
    await s.say('내일 일정 뭐야?')
    expect(s.orch.handled).toEqual(['내일 일정 뭐야?'])
  })

  test('only the strict wake word counts', async () => {
    const s = setup()
    const n = s.start()
    s.partial(n, '별로야 크롬 켜 줘')
    s.end(n, '별로야 크롬 켜 줘')
    s.read(n, '별로야 크롬 꺼 줘')
    await flush()
    expect(s.orch.calls).toEqual([])
    expect(s.heard()).toEqual([note(NEED_WAKE)]) // no live text, and told to add the wake word
  })
})

describe('cards', () => {
  test('yes within 6 s answers a card from addressed speech', async () => {
    const s = setup()
    await withCard(s)
    s.clock.t += CARD_ANSWER_MS
    const n = s.start() // begun in time, read later
    s.clock.t += 3_000
    s.end(n)
    s.read(n, '응')
    await flush()
    expect(s.orch.calls.at(-1)).toEqual(['handle', '응', followup])
    expect(s.used).toEqual([101]) // the card keeps its command's window
    expect(s.heard().at(-1)).toEqual(said('응'))
  })

  test('words begun before the card came up do not answer it', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onHandle = () => slow.wait
    await s.say('하루야, 8080 포트 꺼 줘')
    const n = s.start()
    s.clock.t += 1_000
    s.orch.card = {}
    slow.open()
    await flush()
    s.end(n)
    s.read(n, '응')
    await flush()
    expect(s.orch.handled).toHaveLength(1)
    expect(s.heard().at(-1)).toEqual(note(CARD_NEEDS_WAKE))
  })

  test('yes after 6 s, or to a card wake-free speech opened, needs the wake word', async () => {
    const s = setup()
    await withCard(s)
    s.clock.t += CARD_ANSWER_MS + 1
    await s.say('응')
    expect(s.orch.handled).toHaveLength(1)
    await s.say('하루야, 응')
    expect(s.orch.calls.at(-1)).toEqual(['handle', '응', wake])

    const q = setup()
    q.orch.onQuiet = () => {
      q.orch.card = {}
      return 'done'
    }
    await q.say('크롬 켜 줘')
    await q.say('응')
    expect(q.orch.handled).toEqual([])
    expect(q.orch.card).not.toBeNull()
  })

  test('a card that replaced the voice one (a notice) needs the wake word', async () => {
    const s = setup()
    await withCard(s)
    s.orch.card = { notice: true }
    await s.say('응')
    expect(s.orch.handled).toHaveLength(1)
  })

  test('a card that waited already is not taken as opened by the command', async () => {
    const s = setup()
    const old = { old: true }
    s.orch.card = old
    s.orch.onHandle = () => void (s.orch.card = old)
    await s.say('하루야, 얼마나 빨라?')
    await s.say('응')
    expect(s.orch.handled).toHaveLength(1)
  })

  test('cardOpened: by voice it can be answered, otherwise not', async () => {
    const s = setup()
    s.orch.card = {}
    s.runner.cardOpened(true)
    await s.say('응')
    expect(s.orch.handled).toEqual(['응'])
    s.orch.card = {}
    s.runner.cardOpened(true)
    s.runner.cardOpened(false)
    await s.say('응')
    expect(s.orch.handled).toEqual(['응'])
  })

  test('a card opened by the answer itself can be answered again', async () => {
    const s = setup()
    await withCard(s)
    s.orch.onHandle = (t) => void (s.orch.card = t === '응' ? { second: true } : null)
    s.clock.t += 5_000
    await s.say('응')
    s.clock.t += 5_000 // 10 s after the first card, 5 s after the second
    await s.say('1번')
    expect(s.orch.handled.slice(1)).toEqual(['응', '1번'])
  })

  test('a second answer while the first runs is an ordinary sentence', async () => {
    const s = setup()
    await withCard(s)
    const slow = gate()
    s.orch.onHandle = () => slow.wait
    await s.say('응')
    await s.say('응')
    expect(s.orch.handled).toEqual(['8080 포트 꺼 줘', '응'])
    slow.open()
    await flush()
    expect(s.orch.handled).toHaveLength(2)
  })

  test('two ears disagreeing keeps the card and asks again', async () => {
    const s = setup()
    const card = await withCard(s)
    s.clock.t += 5_000
    const n = s.start()
    s.end(n, '아니')
    s.clock.t += 700
    s.read(n, '응')
    await flush()
    expect(s.orch.handled).toHaveLength(1)
    expect(s.orch.card).toBe(card)
    expect(s.heard().at(-1)).toEqual(note(AGAIN))
    expect(s.stats().at(-1)).toEqual({ source: 'session', asrMs: 700, doneMs: 700, ear: 'conflict' })
    // 6 seconds more from now
    s.clock.t += CARD_ANSWER_MS
    await s.say('응', '응')
    expect(s.orch.handled.at(-1)).toBe('응')
  })

  test('a stop word from Whisper wins over a yes from sherpa', async () => {
    for (const t of ['멈춰', '그만', '취소', '됐어', '하루야, 멈춰']) {
      const s = setup()
      await withCard(s)
      await s.say(t, '응')
      expect(s.orch.named('cancelCard'), t).toHaveLength(1)
      expect(s.orch.handled, t).toEqual(['8080 포트 꺼 줘'])
      expect(s.heard(), t).not.toContainEqual(note(AGAIN))
    }
    const s = setup()
    await withCard(s)
    await s.say('이제 가 봐', '네')
    expect(s.whys).toEqual(['said'])
    expect(s.orch.handled).toHaveLength(1)
  })

  test('"아니" against a yes is still a disagreement, alone it cancels', async () => {
    const s = setup()
    const card = await withCard(s)
    await s.say('아니', '네')
    expect(s.orch.card).toBe(card)
    expect(s.orch.named('cancelCard')).toEqual([])
    expect(s.heard().at(-1)).toEqual(note(AGAIN))
    await s.say('아니', '아니')
    expect(s.orch.named('cancelCard')).toHaveLength(1)
  })

  test('a disagreement uses up the first words', async () => {
    const s = setup({ bare: true })
    s.orch.card = {}
    s.runner.cardOpened(true)
    await s.say('응', '아니')
    s.clock.t += CARD_ANSWER_MS + 1 // still inside the first words' 10 seconds
    await s.say('크롬 꺼 줘')
    expect(s.orch.calls).toEqual([])
  })

  test("sherpa's answer is taken when Whisper read nothing or something else", async () => {
    const s = setup()
    await withCard(s)
    const n = s.start()
    s.partial(n, '응')
    s.end(n, '응')
    s.empty(n, 'whisper_empty')
    await flush()
    expect(s.orch.calls.at(-1)).toEqual(['handle', '응', followup])
    expect(s.stats().at(-1)).toMatchObject({ ear: 'sherpa', empty: 'whisper_empty' })
  })

  test('an utterance thrown away unread answers nothing', async () => {
    const s = setup()
    await withCard(s)
    const n = s.start()
    s.partial(n, '응')
    s.empty(n, 'dropped')
    await flush()
    expect(s.orch.handled).toHaveLength(1)
  })

  test('the second ear is not asked about a card that needs the wake word', async () => {
    const s = setup()
    s.orch.card = {}
    await s.say('그래서 말인데', '응')
    expect(s.orch.handled).toEqual([])
  })

  test('a queued wake-free command that meets a card keeps the window of that card', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onHandle = () => slow.wait
    await s.say('하루야, 8080 포트 꺼 줘') // window 101
    await s.say('소리 줄여 줘')
    s.orch.card = {}
    slow.open()
    await flush()
    expect(s.orch.named('quiet')).toEqual([])
    expect(s.used).toEqual([101])
    await s.say('응')
    expect(s.orch.handled.at(-1)).toBe('응')
  })
})

describe('the heard line', () => {
  test('live text shows only for wake-word or fresh speech', async () => {
    const s = setup()
    const a = s.start()
    s.partial(a, '크롬')
    s.partial(a, '크롬 켜 줘')
    expect(s.heard()).toEqual([])
    const b = s.start()
    s.partial(b, '하루야')
    s.partial(b, '하루야 내일')
    expect(s.heard()).toEqual([live('하루야'), live('하루야 내일')])
    const f = setup({ bare: true })
    const c = f.start()
    f.partial(c, '내일')
    expect(f.heard()).toEqual([live('내일')])
  })

  test("a command's sentence shows before it runs", async () => {
    const s = setup()
    let at = -1
    s.orch.onHandle = () => void (at = s.heard().length)
    await s.say('하루야, 내일 일정 뭐야?')
    expect(s.heard()).toEqual([said('하루야, 내일 일정 뭐야?')])
    expect(at).toBe(1)
  })

  test('a queued sentence shows when its turn comes, above its own result', async () => {
    const s = setup()
    const first = gate()
    s.orch.onHandle = (t) => (t === '하나' ? first.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    expect(s.heard()).toEqual([said('하루야, 하나')])
    first.open()
    await flush()
    expect(s.heard().at(-1)).toEqual(said('하루야, 둘'))
  })

  test('live text is taken away when the sentence is passed over or nothing was read', async () => {
    const s = setup({ bare: true })
    const a = s.start()
    s.partial(a, '으음')
    s.end(a, '으음')
    s.read(a, '음…')
    expect(s.heard()).toEqual([live('으음'), null])
    const b = s.start()
    s.partial(b, '하루야 그')
    s.empty(b, 'dropped')
    expect(s.heard().slice(2)).toEqual([live('하루야 그'), null])
  })

  test("another utterance's live text is left alone", () => {
    const s = setup()
    const a = s.start()
    s.partial(a, '하루야')
    s.end(a, '하루야')
    const b = s.start()
    s.partial(b, '하루야 내일')
    s.empty(a, 'whisper_empty')
    expect(s.heard()).toEqual([live('하루야'), live('하루야 내일')])
  })

  test('a wake-free command shows its sentence only with its result, once', async () => {
    const s = setup()
    s.orch.onQuiet = (_, show) => {
      s.runner.reacted() // a notice
      expect(s.heard()).toEqual([])
      show()
      s.runner.reacted()
      return 'done'
    }
    await s.say('크롬 켜 줘')
    expect(s.heard()).toEqual([said('크롬 켜 줘')])
    s.runner.reacted() // a later notice
    expect(s.heard()).toHaveLength(1)
  })

  test('a wake-free miss shows nothing', async () => {
    const s = setup()
    s.orch.onQuiet = () => 'miss'
    await s.say('문 열어 줘')
    await s.say('불 켜 줘')
    expect(s.heard()).toEqual([])
    expect(s.notified()).toEqual([])
    s.runner.clear()
    expect(s.stats()).toEqual([{ source: 'session', ignored: 2 }])
  })

  test('the wake word hint shows at most once a minute', async () => {
    const s = setup()
    await s.say('크롬 꺼 줘')
    expect(s.heard()).toEqual([note(NEED_WAKE)])
    s.clock.t += HINT_GAP_MS - 1
    await s.say('크롬 꺼 줘')
    expect(s.heard()).toHaveLength(1)
    s.clock.t += 1
    await s.say('크롬 꺼 줘')
    expect(s.heard()).toHaveLength(2)
    expect(s.orch.calls).toEqual([])
  })

  test('a late yes is told how to answer', async () => {
    const s = setup()
    await s.say('크롬 꺼 줘') // the other hint's minute is its own
    await withCard(s)
    s.clock.t += CARD_ANSWER_MS + 1
    await s.say('응')
    expect(s.heard().at(-1)).toEqual(note(CARD_NEEDS_WAKE))
    const n = s.heard().length
    await s.say('응')
    expect(s.heard()).toHaveLength(n)
  })
})

describe('early runs', () => {
  const launch = { kind: 'launchApp', app: '크롬' }

  test('early run needs the wake word and nobody waiting before it', async () => {
    const s = setup()
    const a = s.start()
    s.end(a, '하루야 크롬 켜 줘')
    expect(s.orch.calls).toEqual([['runEarly', launch, 'wake', '크롬 켜 줘']])
    expect(s.used).toEqual([101])
    s.read(a, '하루야, 크롬 켜 줘')
    await flush()
    expect(s.orch.calls.slice(1)).toEqual([['handle', '크롬 켜 줘', wake]])
    expect(s.stats()).toMatchObject([{ source: 'session', early: 'same' }])

    const none = setup({ bare: true })
    none.end(none.start(), '크롬 켜 줘') // even fresh words: no wake word
    expect(none.orch.calls).toEqual([])

    const busy = setup()
    const slow = gate()
    busy.orch.onHandle = () => slow.wait
    await busy.say('하루야, 하나')
    busy.end(busy.start(), '하루야 크롬 켜 줘')
    expect(busy.orch.named('runEarly')).toEqual([])

    const carded = setup()
    carded.orch.card = {}
    carded.end(carded.start(), '하루야 크롬 켜 줘')
    expect(carded.orch.named('runEarly')).toEqual([])

    // an earlier sentence is still being read: it comes first
    const queued = setup()
    queued.end(queued.start(), '어쩌고')
    queued.end(queued.start(), '하루야 크롬 켜 줘')
    expect(queued.orch.named('runEarly')).toEqual([])
  })

  test('no early run while an answer is at work', async () => {
    const s = setup()
    await withCard(s)
    const slow = gate()
    s.orch.onHandle = () => slow.wait
    await s.say('응')
    s.end(s.start(), '하루야 크롬 켜 줘')
    expect(s.orch.named('runEarly')).toEqual([])
    expect(s.used).toEqual([101])
  })

  test('its own sentence does not wait for a slow early run, the next command does', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onEarly = () => slow.wait
    const a = s.start()
    s.end(a, '하루야 크롬 켜 줘')
    s.read(a, '하루야, 크롬 켜 줘')
    await s.say('하루야, 둘')
    expect(s.orch.handled).toEqual(['크롬 켜 줘'])
    slow.open()
    await flush()
    expect(s.orch.handled).toEqual(['크롬 켜 줘', '둘'])
  })

  test('a sentence that turns out not to be a command drops it, and the next line says nothing of it', async () => {
    for (const t of ['하루야', '크롬 켜져 있네', '']) {
      const s = setup()
      const a = s.start()
      s.end(a, '하루야 크롬 켜 줘')
      s.read(a, t)
      await flush()
      expect(s.orch.named('dropEarly')).toHaveLength(1)
      expect(s.orch.earlyResult).toBeNull() // read, so no later stats line (a one-shot's) takes it
      await s.say('하루야, 둘')
      expect(s.stats().at(-1)).not.toHaveProperty('early')
    }
  })

  test('Whisper losing the wake word does not run the same command twice', async () => {
    const s = setup()
    const a = s.start()
    s.end(a, '하루야 소리 줄여 줘')
    s.read(a, '소리 줄여 줘')
    await flush()
    expect(s.orch.calls.map((c) => c[0])).toEqual(['runEarly', 'dropEarly'])
    expect(s.stats()).toMatchObject([{ source: 'session', early: 'same' }])
    // another command is run, and so is the same one when nothing had run early (a miss)
    const b = s.start()
    s.end(b, '하루야 소리 줄여 줘')
    s.read(b, '소리 키워 줘')
    await flush()
    expect(s.orch.named('quiet')).toHaveLength(1)
    s.orch.onEarly = () => 'miss'
    const c = s.start()
    s.end(c, '하루야 유튜브 켜 줘')
    s.read(c, '유튜브 켜 줘')
    await flush()
    expect(s.orch.named('quiet')).toHaveLength(2)
  })

  test('a wake word only sherpa heard, and the early run misses later: the quiet command runs then', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onEarly = () => slow.wait.then(() => 'miss' as const)
    const a = s.start()
    s.end(a, '하루야 유튜브 켜 줘')
    s.read(a, '유튜브 켜 줘')
    expect(s.orch.calls.map((c) => c[0])).toEqual(['runEarly'])
    slow.open()
    await flush()
    expect(s.orch.calls.map((c) => c[0])).toEqual(['runEarly', 'dropEarly', 'quiet'])
  })

  test('sent back before the sentence was read: dropped too', () => {
    const s = setup()
    s.end(s.start(), '하루야 크롬 켜 줘')
    s.session.dismiss('menu')
    expect(s.orch.named('dropEarly')).toHaveLength(1)
  })

  test('work of another sentence in between never takes the early result', async () => {
    const s = setup()
    const a = s.start()
    s.end(a, '하루야 크롬 켜 줘')
    await s.say('하루야, 둘') // closed out of order
    expect(s.orch.calls.map((c) => c[0])).toEqual(['runEarly', 'dropEarly', 'handle'])
    expect(s.stats().at(-1)).not.toHaveProperty('early')
  })

  test('a failing early run is logged by class name only', async () => {
    const s = setup()
    s.orch.onEarly = () => Promise.reject(new RangeError('크롬 켜 줘'))
    s.end(s.start(), '하루야 크롬 켜 줘')
    await flush()
    expect(s.logs()).toContain('session early failed: RangeError')
  })
})

describe('work outside the session', () => {
  test('the line waits for it, and goes on in spoken order', async () => {
    const s = setup()
    const first = gate()
    s.runner.during(first.wait)
    await s.say('하루야, 하나')
    await s.say('소리 줄여 줘')
    expect(s.orch.calls).toEqual([])
    first.open()
    await flush()
    expect(s.orch.calls.map((c) => c[0])).toEqual(['handle', 'quiet'])
  })

  test('work that fails does not stop the line', async () => {
    const s = setup()
    const first = gate()
    s.runner.during(first.wait.then(() => Promise.reject(new Error('x'))))
    await s.say('하루야, 하나')
    first.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나'])
  })

  test('every one of them is waited for', async () => {
    const s = setup()
    const [a, b] = [gate(), gate()]
    s.runner.during(a.wait)
    s.runner.during(b.wait)
    await s.say('하루야, 하나')
    a.open()
    await flush()
    expect(s.orch.handled).toEqual([])
    b.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나'])
  })

  test('nothing runs early meanwhile', async () => {
    const s = setup()
    const first = gate()
    s.runner.during(first.wait)
    s.end(s.start(), '하루야 크롬 켜 줘')
    expect(s.orch.named('runEarly')).toEqual([])
    first.open()
    await flush()
    const t = setup()
    t.runner.during(Promise.resolve())
    await flush()
    t.end(t.start(), '하루야 크롬 켜 줘')
    expect(t.orch.named('runEarly')).toHaveLength(1)
  })

  test('its card can be answered by voice, told before the line goes on', async () => {
    const s = setup()
    const first = gate()
    const card = { card: 1 }
    s.runner.during(
      first.wait.finally(() => {
        s.orch.card = card
        s.runner.cardOpened(true)
      })
    )
    await s.say('하루야, 응') // said before that card came up: it must not answer it
    first.open()
    await flush()
    expect(s.orch.handled).toEqual([])
    expect(s.orch.card).toBe(card)
    expect(s.heard().at(-1)).toEqual(note(AGAIN))
    await s.say('응')
    expect(s.orch.calls.at(-1)).toEqual(['handle', '응', followup])
  })

  test('a stop word still acts at once', async () => {
    const s = setup()
    s.runner.during(gate().wait)
    s.orch.card = {}
    await s.say('취소')
    expect(s.orch.named('cancelCard')).toHaveLength(1)
  })

  test('what follows it is told once, before the line goes on, and its failure stops nothing', async () => {
    const s = setup()
    const told: unknown[] = []
    s.runner.during(Promise.reject(new Error('x')), (inTime) => {
      told.push([inTime, s.orch.handled.length])
      throw new RangeError('하나')
    })
    await s.say('하루야, 하나')
    expect(told).toEqual([[true, 0]])
    expect(s.orch.handled).toEqual(['하나'])
    expect(s.logs()).toContain('session outside work: RangeError')
  })
})

describe('work that never ends', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())

  test('two minutes', () => expect(MAX_WORK_MS).toBe(120_000))

  test('outside work lets the line go on after the limit, and once only', async () => {
    const s = setup()
    const hung = gate()
    const second = gate()
    const told: boolean[] = []
    s.runner.during(hung.wait, (inTime) => told.push(inTime))
    await s.say('하루야, 하나')
    vi.advanceTimersByTime(MAX_WORK_MS - 1)
    await flush()
    expect(s.orch.handled).toEqual([])
    vi.advanceTimersByTime(1)
    await flush()
    expect(s.orch.handled).toEqual(['하나'])
    expect(told).toEqual([])
    expect(s.logs()).toContain('session outside work not over in time: the line goes on')
    // other outside work is under way when it ends at last: still waited for
    s.runner.during(second.wait)
    await s.say('하루야, 둘')
    hung.open()
    await flush()
    expect(told).toEqual([false])
    expect(s.orch.handled).toEqual(['하나'])
    second.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
  })

  test('a command of the session lets the line go on after the limit', async () => {
    const s = setup()
    const hung = gate()
    const next = gate()
    s.orch.onHandle = (t) => (t === '하나' ? hung.wait : t === '둘' ? next.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    vi.advanceTimersByTime(MAX_WORK_MS)
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.logs()).toContain('session command not over in time: the line goes on')
    expect(s.logs().join()).not.toContain('하나')
    // it ends while the next one is at work, and after a card of that one came up
    await s.say('하루야, 셋')
    const stats = s.stats().length
    s.orch.card = { card: 2 }
    hung.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.stats()).toHaveLength(stats)
    await s.say('응') // not answerable: its command is not over, and the late one may not say so
    expect(s.orch.handled).toEqual(['하나', '둘'])
    expect(s.heard().at(-1)).toEqual(note(CARD_NEEDS_WAKE))
    s.orch.card = null
    next.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘', '셋'])
  })

  test('something shown after the limit is not its reaction', async () => {
    const s = setup()
    const hung = gate()
    s.orch.onHandle = () => hung.wait
    await s.say('하루야, 하나')
    vi.advanceTimersByTime(MAX_WORK_MS)
    s.runner.reacted()
    hung.open()
    await flush()
    expect(s.stats()).toEqual([])
    s.orch.onHandle = () => {}
    await s.say('하루야, 둘')
    expect(s.stats()).toHaveLength(1)
    expect(s.stats()[0]).not.toHaveProperty('firstMs')
  })

  test('an early run that hangs is not run again by its own sentence', async () => {
    const s = setup()
    s.orch.onEarly = () => gate().wait
    const a = s.start()
    s.end(a, '하루야 소리 줄여 줘')
    s.read(a, '소리 줄여 줘') // Whisper lost the wake word: waits for the early run
    vi.advanceTimersByTime(MAX_WORK_MS)
    await flush()
    expect(s.orch.named('runEarly')).toHaveLength(1)
    expect(s.orch.named('quiet')).toEqual([])
    await s.say('하루야, 둘')
    expect(s.orch.handled).toEqual(['둘'])
  })

  test('a quiet command that misses late is not counted as passed over', async () => {
    const s = setup()
    const hung = gate()
    s.orch.onQuiet = () => hung.wait.then(() => 'miss' as const)
    await s.say('크롬 켜 줘')
    vi.advanceTimersByTime(MAX_WORK_MS)
    hung.open()
    await flush()
    s.runner.clear()
    expect(s.stats()).toEqual([])
  })

  test('work that ends in time leaves no timer behind', async () => {
    const s = setup()
    s.runner.during(Promise.resolve())
    s.runner.during(Promise.reject(new Error('x')))
    await flush()
    await s.say('하루야, 하나')
    await s.say('소리 줄여 줘')
    s.orch.onHandle = () => Promise.reject(new Error('x'))
    await s.say('하루야, 둘')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('listening state and the end of a session', () => {
  test('listening while any utterance is open, told only on a change', () => {
    const s = setup()
    const a = s.start()
    s.end(a)
    const b = s.start()
    expect(s.states()).toEqual(['listening'])
    s.read(a, '어쩌고')
    expect(s.states()).toEqual(['listening'])
    s.end(b)
    s.read(b, '저쩌고')
    expect(s.states()).toEqual(['listening', 'idle'])
  })

  test('a dropped utterance closes its listening state', () => {
    const s = setup()
    const a = s.start()
    s.partial(a, '어쩌고')
    s.empty(a, 'dropped') // with no speechEnd (a dictation began)
    expect(s.states()).toEqual(['listening', 'idle'])
    s.runner.clear()
    expect(s.stats()).toEqual([{ source: 'session', ignored: 1 }])
  })

  test('mic loss dismisses and tells', () => {
    for (const reason of ['mic', 'error', 'unavailable']) {
      const s = setup()
      s.start()
      s.runner.onEvent({ type: 'sessionStatus', on: false, reason })
      expect(s.session.beside).toBe(false)
      expect(s.whys).toEqual(['voice'])
      expect(s.notified()).toEqual([MIC_LOST])
      expect(s.states()).toEqual(['listening', 'idle'])
      // already sent back: not told again
      s.runner.onEvent({ type: 'sessionStatus', on: false, reason })
      expect(s.notified()).toHaveLength(1)
    }
  })

  test('a crash clears open utterances but stays beside', async () => {
    const s = setup()
    const a = s.start()
    s.partial(a, '하루야 크롬')
    s.runner.clear()
    expect(s.states()).toEqual(['listening', 'idle'])
    expect(s.heard().at(-1)).toBeNull()
    expect(s.session.beside).toBe(true)
    expect(s.stats()).toEqual([])
    s.read(a, '하루야, 크롬 켜 줘') // a line of the dead process
    await flush()
    expect(s.orch.calls).toEqual([])
    // the new process numbers from 1 again
    s.start(1)
    s.end(1)
    s.read(1, '하루야, 하나')
    await flush()
    expect(s.orch.handled).toEqual(['하나'])
  })

  test('our own off forgets open utterances, not the work under way', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onHandle = (t) => (t === '하나' ? slow.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    const old = s.start()
    s.runner.onEvent({ type: 'sessionStatus', on: false })
    expect(s.session.beside).toBe(true)
    expect(s.notified()).toEqual([])
    expect(s.states().at(-1)).toBe('idle')
    s.read(old, '하루야, 셋')
    slow.open()
    await flush()
    expect(s.orch.handled).toEqual(['하나', '둘'])
  })

  test('words carried in before the session says it is on are kept', async () => {
    const s = setup()
    const a = s.start()
    s.runner.onEvent({ type: 'sessionStatus', on: true })
    s.end(a)
    s.read(a, '하루야, 하나')
    await flush()
    expect(s.orch.handled).toEqual(['하나'])
  })

  test('events after Haru was sent back, and unknown seqs, do nothing', async () => {
    const s = setup()
    s.partial(7, '하루야 크롬')
    s.end(7, '하루야 크롬 켜 줘')
    s.read(7, '하루야, 크롬 켜 줘')
    const a = s.start()
    s.session.dismiss('lock')
    const before = s.sinks.length
    s.partial(a, '하루야')
    s.end(a, '하루야 크롬 켜 줘')
    s.read(a, '하루야, 크롬 켜 줘')
    s.start()
    await flush()
    expect(s.orch.calls).toEqual([])
    expect(s.sinks).toHaveLength(before)
  })

  test('"이제 가 봐" sends Haru back as said', async () => {
    const s = setup()
    await s.say('이제 가 봐')
    expect(s.whys).toEqual(['said'])
    expect(s.session.beside).toBe(false)
  })
})

describe('stats', () => {
  test('one line per command, timed from the end of its speech', async () => {
    const s = setup()
    s.orch.onHandle = () => {
      s.clock.t += 400
      s.runner.reacted()
      s.clock.t += 100
      s.runner.reacted()
      s.orch.logged = { by: 'ai', at: s.clock.t }
    }
    const n = s.start()
    s.clock.t += 2_000
    s.end(n)
    s.clock.t += 600
    s.read(n, '하루야, 하나')
    await flush()
    expect(s.stats()).toEqual([
      { source: 'session', by: 'ai', asrMs: 600, firstMs: 1_000, doneMs: 1_100 }
    ])
  })

  test('who handled it is not taken from a command before it, even in the same millisecond', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onHandle = (t) => {
      if (t !== '하나') return
      return slow.wait.then(() => void (s.orch.logged = { by: 'rule', at: s.clock.t }))
    }
    await s.say('하루야, 하나')
    await s.say('하루야, 둘') // logs nothing itself
    s.clock.t += 1_000
    slow.open()
    await flush()
    expect(s.stats()[0]).toMatchObject({ by: 'rule' })
    expect(s.stats()[1]).not.toHaveProperty('by')
  })

  test('something shown counts for the running command only', async () => {
    const s = setup()
    const slow = gate()
    s.orch.onHandle = (t) => (t === '하나' ? slow.wait : undefined)
    await s.say('하루야, 하나')
    await s.say('하루야, 둘')
    s.clock.t += 50
    s.runner.reacted()
    slow.open()
    await flush()
    expect(s.stats()[0]).toMatchObject({ firstMs: 50 })
    expect(s.stats()[1]).not.toHaveProperty('firstMs')
  })

  test('an early run gives the first reaction and who handled it', async () => {
    const s = setup()
    s.orch.onEarly = () => {
      s.clock.t += 200
      s.orch.logged = { by: 'rule', at: s.clock.t }
      s.runner.reacted()
    }
    const n = s.start()
    s.end(n, '하루야 크롬 켜 줘')
    await flush()
    s.clock.t += 500
    s.read(n, '하루야, 크롬 켜 줘')
    await flush()
    expect(s.stats()).toEqual([
      { source: 'session', by: 'rule', asrMs: 700, firstMs: 200, doneMs: 700, early: 'same' }
    ])
  })

  test('speech passed over is only counted, in one line when the session ends', async () => {
    const s = setup()
    await s.say('어쩌고 저쩌고')
    await s.say('')
    await s.say('음')
    await s.say('크롬 꺼 줘') // a hint is not a command done
    s.empty(s.start(), 'dropped')
    expect(s.stats()).toEqual([])
    await s.say('들어가')
    expect(s.stats()).toEqual([{ source: 'session', ignored: 5 }])
    s.runner.clear()
    expect(s.stats()).toHaveLength(1)
  })
})

describe('privacy', () => {
  const SECRET = '비밀번호는 바나나'
  const clean = (s: ReturnType<typeof setup>): void => {
    s.runner.clear()
    for (const [sink, arg] of s.sinks) expect(`${sink} ${JSON.stringify(arg)}`).not.toMatch(/비밀|바나나/)
  }

  test('ignored speech leaves no text in log, stats or heard line', async () => {
    const s = setup()
    const n = s.start()
    s.partial(n, SECRET)
    s.end(n, SECRET)
    s.read(n, SECRET)
    await flush()
    expect(s.logs()).toContain('session ignored: not for haru')
    clean(s)
  })

  test('nor does a hint, a dropped sentence or a quiet miss', async () => {
    const s = setup()
    s.orch.onQuiet = () => 'miss'
    await s.say('비밀 바나나 꺼 줘', '비밀 바나나 꺼 줘') // needs the wake word
    const n = s.start()
    s.partial(n, SECRET)
    s.empty(n, 'dropped')
    await s.say('비밀 바나나 켜 줘', '비밀 바나나 켜 줘')
    expect(s.heard()).toEqual([note(NEED_WAKE)])
    expect(s.orch.named('quiet')).toHaveLength(1)
    clean(s)
  })

  test('nor does an error, thrown or rejected, whose message holds the sentence', async () => {
    const s = setup()
    s.orch.onQuiet = (t) => Promise.reject(new Error(`cannot run ${t}`))
    await s.say('비밀 바나나 켜 줘')
    s.orch.card = {}
    s.orch.cancelCard = () => Promise.reject(new Error(SECRET))
    await s.say('그만')
    s.orch.card = null
    s.orch.closePanel = () => {
      throw new Error(SECRET)
    }
    await s.say('됐어')
    expect(s.logs().filter((l) => l.includes('failed'))).toHaveLength(3)
    clean(s)

    // an addressed sentence is shown on the heard line, but the error still says nothing
    const a = setup()
    a.orch.onHandle = (t) => Promise.reject(new Error(t))
    await a.say(`하루야, ${SECRET}`)
    expect(a.logs()).toContain('session command failed: Error')
    expect(JSON.stringify([a.logs(), a.stats(), a.notified()])).not.toMatch(/비밀|바나나/)
  })
})
