import { expect, test } from 'vitest'
import { VoiceClient, isSessionEvent, type ProcLike, type VoiceEvent } from '../../src/main/voice/voiceClient'

class FakeProc implements ProcLike {
  written: string[] = []
  killed = false
  lineCbs: ((l: string) => void)[] = []
  exitCbs: ((c: number | null) => void)[] = []
  write(line: string): void {
    this.written.push(line)
  }
  onLine(cb: (l: string) => void): void {
    this.lineCbs.push(cb)
  }
  onExit(cb: (c: number | null) => void): void {
    this.exitCbs.push(cb)
  }
  kill(): void {
    this.killed = true
  }
  emit(line: string): void {
    this.lineCbs.forEach((cb) => cb(line))
  }
  exit(code: number | null): void {
    this.exitCbs.forEach((cb) => cb(code))
  }
}

function setup(
  clock: { t: number } = { t: 1000 },
  wakeSettings?: () => { enabled: boolean; threshold: number }
): {
  procs: FakeProc[]
  events: VoiceEvent[]
  client: VoiceClient
  clock: { t: number }
} {
  const procs: FakeProc[] = []
  const events: VoiceEvent[] = []
  const client = new VoiceClient(
    () => {
      const p = new FakeProc()
      procs.push(p)
      return p
    },
    (e) => events.push(e),
    { now: () => clock.t, wakeSettings }
  )
  return { procs, events, client, clock }
}

test('parses JSON lines and forwards events', () => {
  const { procs, events } = setup()
  const p = procs[0]
  p.emit('{"type":"ready","device":"cuda"}')
  p.emit('{"type":"listening"}')
  p.emit('{"type":"transcript","text":"안녕 하루"}')
  p.emit('{"type":"error","message":"mic busy"}')
  expect(events).toEqual([
    { type: 'ready', device: 'cuda' },
    { type: 'listening' },
    { type: 'transcript', text: '안녕 하루', source: 'hotkey' },
    { type: 'error', message: 'mic busy' }
  ])
})

test('listen writes {"cmd":"listen"} only after ready', () => {
  const { procs, client } = setup()
  const p = procs[0]
  expect(client.isReady).toBe(false)
  client.listen()
  expect(p.written).toEqual([])
  expect(client.isReady).toBe(false)
  p.emit('{"type":"ready","device":"cpu"}')
  expect(client.isReady).toBe(true)
  client.listen()
  expect(p.written.map((l) => JSON.parse(l))).toEqual([{ cmd: 'listen' }])
  expect(p.written[0].endsWith('\n')).toBe(true)
})

test('malformed line is ignored, not thrown', () => {
  const { procs, events } = setup()
  const p = procs[0]
  expect(() => {
    p.emit('not json')
    p.emit('')
    p.emit('[1,2]')
    p.emit('{"type":"mystery"}')
    p.emit('{"type":"transcript"}')
  }).not.toThrow()
  expect(events).toEqual([])
})

test('unexpected exit emits crashed and restarts once; second crash within 60s emits gaveUp', () => {
  const { procs, events, client, clock } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  clock.t = 10_000
  procs[0].exit(1)
  expect(events.filter((e) => e.type === 'crashed')).toHaveLength(1)
  expect(procs).toHaveLength(2)
  expect(client.isReady).toBe(false)
  expect(client.hasGivenUp).toBe(false)

  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(client.isReady).toBe(true)
  clock.t = 10_000 + 59_000
  procs[1].exit(1)
  // I2: the second crash is reported as gaveUp, not as another "restarting" crash
  expect(events.filter((e) => e.type === 'crashed')).toHaveLength(1)
  expect(events.at(-1)).toEqual({ type: 'gaveUp' })
  expect(client.hasGivenUp).toBe(true)
  expect(client.isReady).toBe(false)
  expect(procs).toHaveLength(2)
})

test('retry() after giving up respawns and resets the crash window', () => {
  const { procs, events, client, clock } = setup()
  clock.t = 10_000
  procs[0].exit(1)
  procs[1].exit(1) // gave up
  expect(client.hasGivenUp).toBe(true)
  clock.t = 20_000
  client.retry()
  expect(procs).toHaveLength(3)
  expect(client.hasGivenUp).toBe(false)
  procs[2].emit('{"type":"ready","device":"cuda"}')
  expect(client.isReady).toBe(true)
  // a crash right after retry restarts again instead of giving up
  procs[2].exit(1)
  expect(events.at(-1)).toEqual({ type: 'crashed' })
  expect(procs).toHaveLength(4)
})

test('retry() while running replaces the process; the old one is ignored', () => {
  const { procs, events, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  client.retry()
  expect(procs[0].killed).toBe(true)
  expect(procs).toHaveLength(2)
  expect(client.isReady).toBe(false)
  events.length = 0
  procs[0].emit('{"type":"transcript","text":"old"}')
  procs[0].exit(1)
  expect(events).toEqual([])
  expect(procs).toHaveLength(2)
})

test('retry() after dispose does nothing', () => {
  const { procs, client } = setup()
  client.dispose()
  client.retry()
  expect(procs).toHaveLength(1)
})

function readyClient() {
  const s = setup()
  s.procs[0].emit('{"type":"ready","device":"cuda"}')
  return s
}

test('listen() returns false and writes nothing while a recording is in progress', () => {
  const { procs, client } = readyClient()
  expect(client.listen()).toBe(true)
  expect(client.listen()).toBe(false)
  expect(procs[0].written).toHaveLength(1)
})

test.each([
  ['transcript', '{"type":"transcript","text":"하이"}'],
  ['error', '{"type":"error","message":"mic"}']
])('busy clears on %s', (_, line) => {
  const { procs, client } = readyClient()
  client.listen()
  procs[0].emit(line)
  expect(client.listen()).toBe(true)
  expect(procs[0].written).toHaveLength(2)
})

test('busy clears on crash (new process) and on retry', () => {
  const { procs, client } = readyClient()
  client.listen()
  procs[0].exit(1)
  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(client.listen()).toBe(true)
  client.retry()
  procs[2].emit('{"type":"ready","device":"cuda"}')
  expect(client.listen()).toBe(true)
})

test('listen() returns false when not ready', () => {
  const { client } = setup()
  expect(client.listen()).toBe(false)
})

test('a crash more than 60s after the previous one restarts again', () => {
  const { procs, events, clock } = setup()
  clock.t = 10_000
  procs[0].exit(1)
  clock.t = 10_000 + 61_000
  procs[1].exit(null)
  expect(events.filter((e) => e.type === 'crashed')).toHaveLength(2)
  expect(procs).toHaveLength(3)
})

test('events from a replaced process are ignored', () => {
  const { procs, events } = setup()
  procs[0].exit(1)
  events.length = 0
  procs[0].emit('{"type":"ready","device":"cpu"}')
  procs[0].exit(1)
  expect(events).toEqual([])
  expect(procs).toHaveLength(2)
})

test('dispose sends shutdown, kills, and its exit is not a crash', () => {
  const { procs, events, client } = setup()
  const p = procs[0]
  p.emit('{"type":"ready","device":"cpu"}')
  client.dispose()
  expect(p.written.map((l) => JSON.parse(l))).toEqual([{ cmd: 'shutdown' }])
  expect(p.killed).toBe(true)
  expect(client.isReady).toBe(false)
  p.exit(0)
  expect(events.filter((e) => e.type === 'crashed')).toEqual([])
  expect(procs).toHaveLength(1)
  client.listen()
  expect(p.written).toHaveLength(1)
})

const WAKE_ON = '{"cmd":"wake","enabled":true,"threshold":0.5}\n'
const wakeOpts = (): { enabled: boolean; threshold: number } => ({ enabled: true, threshold: 0.5 })

test('ready sends wake settings from opts', () => {
  const { procs } = setup({ t: 1000 }, wakeOpts)
  procs[0].emit('{"type":"ready","device":"cuda"}')
  expect(procs[0].written).toEqual([WAKE_ON])
})

test('wake settings are re-sent after a crash restart', () => {
  const { procs } = setup({ t: 1000 }, wakeOpts)
  procs[0].emit('{"type":"ready","device":"cuda"}')
  procs[0].exit(1)
  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(procs[1].written).toEqual([WAKE_ON])
})

test('setWake before ready is not written; after ready it is', () => {
  const { procs, client } = setup({ t: 1000 }, wakeOpts)
  client.setWake({ enabled: false, threshold: 0.3 })
  expect(procs[0].written).toEqual([])
  procs[0].emit('{"type":"ready","device":"cuda"}')
  procs[0].written.length = 0
  client.setWake({ enabled: false, threshold: 0.3 })
  expect(procs[0].written).toEqual(['{"cmd":"wake","enabled":false,"threshold":0.3}\n'])
})

test('wake event parsed and marks busy: listen() returns false until transcript', () => {
  const { procs, events, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  procs[0].emit('{"type":"wake","score":0.9}')
  expect(events).toContainEqual({ type: 'wake', score: 0.9 })
  expect(client.listen()).toBe(false)
  procs[0].emit('{"type":"transcript","text":"hi","source":"wake"}')
  expect(client.listen()).toBe(true)
})

test('listening event marks busy', () => {
  const { procs, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  procs[0].emit('{"type":"listening"}')
  expect(client.listen()).toBe(false)
})

test('malformed wake is ignored', () => {
  const { procs, events, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  procs[0].emit('{"type":"wake","score":"high"}')
  expect(events).toEqual([{ type: 'ready', device: 'cuda' }])
  expect(client.listen()).toBe(true)
})

test('transcript without source defaults to hotkey; source wake kept', () => {
  const { procs, events } = setup()
  procs[0].emit('{"type":"transcript","text":"a"}')
  procs[0].emit('{"type":"transcript","text":"b","source":"wake"}')
  procs[0].emit('{"type":"transcript","text":"c","source":"bogus"}')
  expect(events).toEqual([
    { type: 'transcript', text: 'a', source: 'hotkey' },
    { type: 'transcript', text: 'b', source: 'wake' },
    { type: 'transcript', text: 'c', source: 'hotkey' }
  ])
})

test('wakeStatus updates wakeState; malformed state ignored; resets on restart', () => {
  const { procs, events, client } = setup()
  expect(client.wakeState).toBe('off')
  procs[0].emit('{"type":"wakeStatus","state":"on"}')
  expect(client.wakeState).toBe('on')
  procs[0].emit('{"type":"wakeStatus","state":"bogus"}')
  expect(client.wakeState).toBe('on')
  procs[0].emit('{"type":"wakeStatus","state":"unavailable","reason":"no model"}')
  expect(client.wakeState).toBe('unavailable')
  expect(events.at(-1)).toEqual({ type: 'wakeStatus', state: 'unavailable', reason: 'no model' })
  procs[0].exit(1)
  expect(client.wakeState).toBe('off')
})

const hintLines = (p: FakeProc): string[] => p.written.filter((l) => l.includes('"hints"'))

test('setHints before ready is sent on ready', () => {
  const { procs, client } = setup()
  client.setHints(['하루야', '크롬'])
  expect(hintLines(procs[0])).toEqual([])
  procs[0].emit('{"type":"ready","device":"cuda"}')
  expect(hintLines(procs[0])).toEqual(['{"cmd":"hints","words":["하루야","크롬"]}\n'])
})

test('same hints are not resent', () => {
  const { procs, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  expect(client.setHints(['크롬'])).toBe(true)
  expect(client.setHints(['크롬'])).toBe(false)
  client.setHints(['크롬', '디코'])
  expect(hintLines(procs[0])).toHaveLength(2)
})

test('hints are resent after a restart', () => {
  const { procs, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  client.setHints(['크롬'])
  procs[0].exit(1)
  expect(procs).toHaveLength(2)
  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(hintLines(procs[1])).toEqual(['{"cmd":"hints","words":["크롬"]}\n'])
})

// --- 후속 듣기 ---

test('followUp() writes listen with followup and is refused while recording', () => {
  const { procs, client } = readyClient()
  expect(client.followUp()).toBe(true)
  expect(client.followUp()).toBe(false)
  expect(client.isFollowingUp).toBe(true)
  expect(procs[0].written.map((l) => JSON.parse(l))).toEqual([{ cmd: 'listen', followup: true }])
})

test('followup transcript keeps its source', () => {
  const { procs, client, events } = readyClient()
  client.followUp()
  procs[0].emit('{"type":"transcript","text":"응","source":"followup"}')
  expect(events.at(-1)).toEqual({ type: 'transcript', text: '응', source: 'followup' })
  expect(client.isFollowingUp).toBe(false)
})

test('hotkey during a follow-up takes it over: the transcript counts as hotkey', () => {
  const { procs, client, events } = readyClient()
  client.followUp()
  expect(client.listen()).toBe(true)
  expect(procs[0].written).toHaveLength(1) // the recording under way is reused
  procs[0].emit('{"type":"transcript","text":"서버 켜줘","source":"followup"}')
  expect(events.at(-1)).toEqual({ type: 'transcript', text: '서버 켜줘', source: 'hotkey' })
})

test('hotkey during a wake recording is still refused', () => {
  const { procs, client } = readyClient()
  procs[0].emit('{"type":"wake","score":0.9}')
  expect(client.listen()).toBe(false)
  expect(client.isFollowingUp).toBe(false)
})

test('pause shuts the process down (no restart, no crash event); resume starts a fresh one', () => {
  const { procs, events, client } = setup(undefined, () => ({ enabled: true, threshold: 0.5 }))
  procs[0].emit('{"type":"ready","device":"cuda"}')
  client.setHints(['Haru'])
  client.pause()
  expect(client.isPaused).toBe(true)
  expect(procs[0].written).toContain('{"cmd":"shutdown"}\n')
  expect(procs[0].killed).toBe(true)
  expect(client.isReady).toBe(false)
  expect(client.listen()).toBe(false)
  procs[0].exit(0)
  expect(procs).toHaveLength(1)
  expect(events.some((e) => e.type === 'crashed' || e.type === 'gaveUp')).toBe(false)
  client.pause() // twice is harmless
  client.resume()
  expect(client.isPaused).toBe(false)
  expect(procs).toHaveLength(2)
  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(procs[1].written).toEqual([
    '{"cmd":"wake","enabled":true,"threshold":0.5}\n',
    '{"cmd":"hints","words":["Haru"]}\n'
  ])
  client.resume() // already running: no second process
  expect(procs).toHaveLength(2)
})

test('resume after giving up starts again like retry', () => {
  const { procs, client, clock } = setup()
  procs[0].exit(1)
  clock.t += 1000
  procs[1].exit(1)
  expect(client.hasGivenUp).toBe(true)
  client.pause()
  client.resume()
  expect(client.hasGivenUp).toBe(false)
  expect(procs).toHaveLength(3)
})

test('retry while paused does nothing (game mode keeps the model unloaded)', () => {
  const { procs, client } = setup()
  client.pause()
  client.retry()
  expect(procs).toHaveLength(1)
})

test('partial lines become partial events; a non-string text is ignored', () => {
  const { procs, events } = setup()
  const p = procs[0]
  p.emit('{"type":"partial","text":"하루"}')
  p.emit('{"type":"partial","text":3}')
  p.emit('{"type":"partial"}')
  expect(events).toEqual([{ type: 'partial', text: '하루' }])
})

test('partial does not change busy: listen() still works after a stray partial', () => {
  const { procs, client } = setup()
  const p = procs[0]
  p.emit('{"type":"ready","device":"cpu"}')
  p.emit('{"type":"partial","text":"하루"}')
  expect(client.listen()).toBe(true)
  p.emit('{"type":"partial","text":"하루 서버"}')
  expect(client.listen()).toBe(false)
  p.emit('{"type":"transcript","text":"하루 서버 켜줘"}')
  expect(client.listen()).toBe(true)
})

// --- 받아쓰기 ---

test('dictate() writes listen with dictation, is refused while recording, and passes the source on', () => {
  const { procs, client, events } = readyClient()
  expect(client.dictate()).toBe(true)
  expect(client.dictate()).toBe(false)
  expect(client.listen()).toBe(false)
  expect(procs[0].written.map((l) => JSON.parse(l))).toEqual([{ cmd: 'listen', dictation: true }])
  procs[0].emit('{"type":"transcript","text":"음 내일 봐요","source":"dictation"}')
  expect(events.at(-1)).toEqual({ type: 'transcript', text: '음 내일 봐요', source: 'dictation' })
  expect(client.dictate()).toBe(true)
})

test('speechEnd and the empty reason are parsed; an unknown reason is dropped', () => {
  const { procs, events } = setup()
  procs[0].emit('{"type":"speechEnd","partial":"크롬 켜줘","source":"wake"}')
  procs[0].emit('{"type":"speechEnd"}')
  procs[0].emit('{"type":"transcript","text":"","source":"hotkey","empty":"hallucination"}')
  procs[0].emit('{"type":"transcript","text":"","source":"hotkey","empty":"bogus"}')
  expect(events).toEqual([
    { type: 'speechEnd', partial: '크롬 켜줘', source: 'wake' },
    { type: 'transcript', text: '', source: 'hotkey', empty: 'hallucination' },
    { type: 'transcript', text: '', source: 'hotkey' }
  ])
})

test('a speechEnd of a follow-up taken over by the hotkey counts as hotkey', () => {
  const { procs, events, client } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  expect(client.followUp()).toBe(true)
  expect(client.listen()).toBe(true)
  procs[0].emit('{"type":"speechEnd","partial":"서버 켜줘","source":"followup"}')
  expect(events.at(-1)).toEqual({ type: 'speechEnd', partial: '서버 켜줘', source: 'hotkey' })
})

// --- 계속 듣기 (세션) ---

const READY = '{"type":"ready","device":"cuda"}'
const sessionLines = (p: FakeProc): string[] => p.written.filter((l) => l.includes('"session"'))

test('session events carry seq and do not make the client busy', () => {
  const { procs, events, client } = readyClient()
  const p = procs[0]
  p.emit('{"type":"speechStart","source":"session","seq":1}')
  p.emit('{"type":"partial","text":"크롬","source":"session","seq":1}')
  p.emit('{"type":"speechEnd","partial":"크롬 켜줘","source":"session","seq":1}')
  p.emit('{"type":"transcript","text":"크롬 켜줘","source":"session","seq":1}')
  p.emit('{"type":"transcript","text":"","source":"session","seq":2,"empty":"dropped"}')
  expect(events.slice(1)).toEqual([
    { type: 'speechStart', seq: 1 },
    { type: 'partial', text: '크롬', seq: 1 },
    { type: 'speechEnd', partial: '크롬 켜줘', source: 'session', seq: 1 },
    { type: 'transcript', text: '크롬 켜줘', source: 'session', seq: 1 },
    { type: 'transcript', text: '', source: 'session', seq: 2, empty: 'dropped' }
  ])
  expect(client.dictate()).toBe(true)
})

test('a session transcript does not end a recording under way, nor take a follow-up over', () => {
  const { procs, events, client } = readyClient()
  const p = procs[0]
  expect(client.followUp()).toBe(true)
  expect(client.listen()).toBe(true) // takes the follow-up over
  p.emit('{"type":"transcript","text":"영상","source":"session","seq":1}')
  expect(client.listen()).toBe(false) // the taken-over recording is still under way
  expect(p.written).toHaveLength(1)
  expect(events.at(-1)).toEqual({ type: 'transcript', text: '영상', source: 'session', seq: 1 })
  p.emit('{"type":"transcript","text":"서버 켜줘","source":"followup"}')
  expect(events.at(-1)).toEqual({ type: 'transcript', text: '서버 켜줘', source: 'hotkey' })
})

test('setSession sends the command once ready', () => {
  const { procs, client } = setup()
  client.setSession(true, true)
  expect(procs[0].written).toEqual([])
  procs[0].emit(READY)
  expect(sessionLines(procs[0])).toEqual(['{"cmd":"session","on":true,"carry":true}\n'])
  client.setSession(false)
  expect(sessionLines(procs[0]).map((l) => JSON.parse(l)).at(-1)).toEqual({ cmd: 'session', on: false })
})

test('setSession on a ready client sends at once', () => {
  const { procs, client } = readyClient()
  client.setSession(true)
  expect(sessionLines(procs[0]).map((l) => JSON.parse(l))).toEqual([{ cmd: 'session', on: true, carry: false }])
})

test('the same wish is not sent twice', () => {
  const { procs, client } = readyClient()
  client.setSession(true)
  client.setSession(true, true)
  expect(sessionLines(procs[0])).toHaveLength(1)
  client.setSession(false)
  client.setSession(false)
  expect(sessionLines(procs[0])).toHaveLength(2)
  const fresh = readyClient()
  fresh.client.setSession(false) // a fresh process is already off
  expect(sessionLines(fresh.procs[0])).toEqual([])
})

test('a restarted process gets the session again, without carry', () => {
  const { procs, client } = setup()
  client.setSession(true, true)
  procs[0].emit(READY)
  procs[0].exit(1)
  procs[1].emit(READY)
  expect(sessionLines(procs[1]).map((l) => JSON.parse(l))).toEqual([{ cmd: 'session', on: true, carry: false }])
})

test('retry keeps the session; pause and gaveUp forget it', () => {
  const { procs, client, clock } = setup()
  client.setSession(true)
  procs[0].emit(READY)
  client.retry()
  procs[1].emit(READY)
  expect(sessionLines(procs[1]).map((l) => JSON.parse(l))).toEqual([{ cmd: 'session', on: true, carry: false }])
  client.pause()
  client.resume()
  procs[2].emit(READY)
  expect(sessionLines(procs[2])).toEqual([])
  client.setSession(true)
  clock.t += 1000
  procs[2].exit(1)
  procs[3].exit(1) // gave up
  expect(client.hasGivenUp).toBe(true)
  client.retry()
  procs[4].emit(READY)
  expect(sessionLines(procs[4])).toEqual([])
})

test('dispose sends no session command', () => {
  const { procs, client } = setup()
  procs[0].emit(READY)
  client.setSession(true)
  client.dispose()
  expect(sessionLines(procs[0])).toHaveLength(1) // only the one sent before
  client.setSession(false)
  expect(sessionLines(procs[0])).toHaveLength(1)
  expect(procs[0].written.at(-1)).toBe('{"cmd":"shutdown"}\n')
})

test('sessionStatus off with a reason clears the wish so that setSession(true) sends again', () => {
  for (const reason of ['mic', 'error', 'unavailable']) {
    const { procs, events, client } = readyClient()
    client.setSession(true)
    procs[0].emit(`{"type":"sessionStatus","on":false,"reason":"${reason}"}`)
    expect(events.at(-1)).toEqual({ type: 'sessionStatus', on: false, reason })
    client.setSession(true)
    expect(sessionLines(procs[0])).toHaveLength(2)
  }
})

test('a reason-less off is the reply to our own off and keeps a later wish to be on', () => {
  const { procs, events, client } = readyClient()
  client.setSession(true)
  procs[0].emit('{"type":"sessionStatus","on":true}')
  client.setSession(false)
  client.setSession(true)
  procs[0].emit('{"type":"sessionStatus","on":false}') // reply to the off, arriving late
  expect(events.at(-1)).toEqual({ type: 'sessionStatus', on: false })
  expect(sessionLines(procs[0])).toHaveLength(3)
  client.setSession(true) // still on: nothing more to send
  expect(sessionLines(procs[0])).toHaveLength(3)
  // and a restart still brings the session back
  procs[0].exit(1)
  procs[1].emit(READY)
  expect(sessionLines(procs[1])).toHaveLength(1)
})

test('speechStart before sessionStatus on is passed on as it is', () => {
  const { procs, events } = readyClient()
  procs[0].emit('{"type":"speechStart","source":"session","seq":1}')
  procs[0].emit('{"type":"sessionStatus","on":true}')
  expect(events.slice(1)).toEqual([
    { type: 'speechStart', seq: 1 },
    { type: 'sessionStatus', on: true }
  ])
})

test('a session event without a valid seq is dropped; other sources ignore seq', () => {
  const { procs, events } = setup()
  const p = procs[0]
  for (const seq of ['', ',"seq":0', ',"seq":-1', ',"seq":1.5', ',"seq":"1"', ',"seq":null']) {
    p.emit(`{"type":"speechStart","source":"session"${seq}}`)
    p.emit(`{"type":"partial","text":"a","source":"session"${seq}}`)
    p.emit(`{"type":"speechEnd","partial":"a","source":"session"${seq}}`)
    p.emit(`{"type":"transcript","text":"a","source":"session"${seq}}`)
  }
  p.emit('{"type":"speechStart","seq":1}') // speechStart is only for the session
  p.emit('{"type":"sessionStatus","on":"yes"}')
  expect(events).toEqual([])
  p.emit('{"type":"transcript","text":"b","source":"wake","seq":7}')
  p.emit('{"type":"partial","text":"c","seq":7}')
  expect(events).toEqual([
    { type: 'transcript', text: 'b', source: 'wake' },
    { type: 'partial', text: 'c' }
  ])
})

test('isSessionEvent tells session partials and transcripts from the old ones', () => {
  expect(isSessionEvent({ type: 'speechStart', seq: 1 })).toBe(true)
  expect(isSessionEvent({ type: 'sessionStatus', on: true })).toBe(true)
  expect(isSessionEvent({ type: 'partial', text: 'a', seq: 1 })).toBe(true)
  expect(isSessionEvent({ type: 'transcript', text: 'a', source: 'session', seq: 2 })).toBe(true)
  expect(isSessionEvent({ type: 'speechEnd', partial: 'a', source: 'session', seq: 2 })).toBe(true)
  expect(isSessionEvent({ type: 'partial', text: 'a' })).toBe(false)
  expect(isSessionEvent({ type: 'transcript', text: 'a', source: 'wake' })).toBe(false)
  expect(isSessionEvent({ type: 'listening' })).toBe(false)
})
