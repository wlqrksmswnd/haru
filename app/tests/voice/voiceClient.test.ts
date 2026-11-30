import { expect, test } from 'vitest'
import { VoiceClient, type ProcLike, type VoiceEvent } from '../../src/main/voice/voiceClient'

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

function setup(clock: { t: number } = { t: 1000 }): {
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
    { now: () => clock.t }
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
    { type: 'transcript', text: '안녕 하루' },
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

test('unexpected exit emits crashed and restarts once; second crash within 60s does not restart', () => {
  const { procs, events, client, clock } = setup()
  procs[0].emit('{"type":"ready","device":"cuda"}')
  clock.t = 10_000
  procs[0].exit(1)
  expect(events.filter((e) => e.type === 'crashed')).toHaveLength(1)
  expect(procs).toHaveLength(2)
  expect(client.isReady).toBe(false)

  procs[1].emit('{"type":"ready","device":"cuda"}')
  expect(client.isReady).toBe(true)
  clock.t = 10_000 + 59_000
  procs[1].exit(1)
  expect(events.filter((e) => e.type === 'crashed')).toHaveLength(2)
  expect(procs).toHaveLength(2)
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
