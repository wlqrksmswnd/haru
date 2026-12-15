import { describe, expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import { Orchestrator, type Deps } from '../../src/main/orchestrator'
import type { Heard } from '../../src/main/voice/heard'
import { VoiceSession } from '../../src/main/voice/session'
import { SessionRunner } from '../../src/main/voice/sessionRunner'

// The runner with the real Orchestrator and matcher: what a fake cannot show (a card that really
// runs, an early run that misses late, a notice in the middle of a command). Only tools are fake.

const AGAIN = '다시 말해 주세요'
const CANCELLED = '앞의 확인은 취소했어요'
const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const card = (title: string): Presentation => ({ kind: 'card', title, rows: [] })
const miss: ToolOutcome = { present: bubble('못 찾았어요'), miss: true }
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { wait, open }
}

function setup(tools: Partial<Deps>) {
  const clock = { t: 1_000_000 }
  const now = (): number => clock.t
  const shown: string[] = []
  const heard: (Heard | null)[] = []
  const stats: Parameters<ConstructorParameters<typeof SessionRunner>[0]['stats']>[0][] = []
  const orch = new Orchestrator({
    match: (t: string) => matchIntent(t),
    now,
    setState: () => {},
    schedule: () => {},
    present: (p: Presentation) => {
      runner.reacted() // as index.ts does
      shown.push(p.kind === 'bubble' ? p.text : p.title)
    },
    ...tools
  } as Deps)
  const session = new VoiceSession({ now, setListening: () => {}, changed: () => {} })
  let target = 0
  const used: number[] = []
  const runner = new SessionRunner({
    now,
    session,
    orch,
    match: (t) => matchIntent(t),
    learned: () => null,
    targets: { begin: () => ++target, use: (id) => used.push(id) },
    heard: (h) => heard.push(h),
    state: () => {},
    stats: (s) => stats.push(s),
    notify: () => {},
    log: () => {}
  })
  session.summon('hotkey', false)
  let seq = 0
  const start = (): number => {
    runner.onEvent({ type: 'speechStart', seq: ++seq })
    return seq
  }
  const end = (n: number, partial = ''): void =>
    runner.onEvent({ type: 'speechEnd', partial, source: 'session', seq: n })
  const read = async (n: number, text: string): Promise<void> => {
    runner.onEvent({ type: 'transcript', text, source: 'session', seq: n })
    await flush()
  }
  const say = async (text: string, partial = ''): Promise<void> => {
    const n = start()
    end(n, partial)
    await read(n, text)
  }
  const notes = (): string[] => heard.filter((h) => h?.note).map((h) => h!.text)
  const sentences = (): string[] => heard.filter((h) => h?.final && !h.note).map((h) => h!.text)
  return { clock, orch, runner, shown, heard, stats, used, start, end, read, say, notes, sentences }
}

/** killPort asks first; `runs` counts how often the card's action ran. */
function killTool(before: Promise<void> = Promise.resolve()) {
  const ran = { n: 0 }
  const killPort = async (): Promise<ToolOutcome> => {
    await before
    return {
      confirm: {
        prompt: card('종료할까요?'),
        run: async () => {
          ran.n += 1
          return bubble('종료했어요')
        }
      }
    }
  }
  return { ran, killPort }
}

describe('a no never runs the action of the card', () => {
  const rows: [string, string, 'conflict' | 'cancel' | 'command' | 'yes'][] = [
    ['하루야, 아니', '응', 'conflict'],
    ['하루야, 아니요', '응', 'conflict'],
    ['하루야, 응', '하루야 아니', 'conflict'],
    ['하루야, 응', '아니', 'conflict'],
    ['응', '하루야 아니', 'conflict'],
    ['응', '멈춰', 'conflict'],
    ['아니, 엣지', '응', 'conflict'],
    ['아니 됐어', '응', 'conflict'],
    ['하루야, 1번', '응', 'conflict'],
    ['하지 마', '응', 'conflict'],
    ['하루야, 멈춰', '응', 'cancel'],
    ['하루야, 크롬 켜 줘', '응', 'command'],
    ['응', '하루야 응', 'yes'],
    ['하루야, 응', '응', 'yes'],
    ['', '하루야 응', 'yes'],
    ['', '응', 'yes']
  ]
  test.each(rows)('Whisper %j, sherpa %j: %s', async (whisper, sherpa, want) => {
    const { ran, killPort } = killTool()
    let launched = 0
    const s = setup({
      killPort,
      launchApp: async () => {
        launched += 1
        return { present: bubble('켰어요') }
      }
    })
    await s.say('하루야, 3000 포트 꺼 줘')
    expect(s.orch.waitingCard).not.toBeNull()
    await s.say(whisper, sherpa)
    expect(ran.n).toBe(want === 'yes' ? 1 : 0)
    expect(launched).toBe(want === 'command' ? 1 : 0)
    expect(s.orch.waitingCard !== null).toBe(want === 'conflict')
    expect(s.notes()).toEqual(want === 'conflict' ? [AGAIN] : [])
  })
})

describe('a quiet command and what else shows meanwhile', () => {
  test('a notice, then a miss: the sentence never shows', async () => {
    const g = gate()
    const s = setup({ launchApp: () => g.wait.then(() => miss) })
    await s.say('비밀 바나나 켜 줘')
    s.orch.notifyWhenFree(bubble('테스트가 끝났어요'))
    g.open()
    await flush()
    expect(s.shown).toEqual(['테스트가 끝났어요'])
    expect(s.heard).toEqual([])
    expect(s.stats).toEqual([])
  })

  test('a notice, then its result: the sentence shows with the result, timed by it', async () => {
    const g = gate()
    const s = setup({ launchApp: () => g.wait.then(() => ({ present: bubble('켰어요') })) })
    await s.say('크롬 켜 줘')
    s.clock.t += 100
    s.orch.notifyWhenFree(bubble('테스트가 끝났어요'))
    expect(s.heard).toEqual([])
    s.clock.t += 400
    g.open()
    await flush()
    expect(s.sentences()).toEqual(['크롬 켜 줘'])
    expect(s.stats).toMatchObject([{ by: 'rule', firstMs: 500 }])
  })

  test('the routine list, which writes no history line, shows its sentence too', async () => {
    const s = setup({})
    await s.say('루틴 보여 줘')
    expect(s.shown).toEqual(['만든 루틴이 없어요'])
    expect(s.sentences()).toEqual(['루틴 보여 줘'])
  })
})

describe('an early run whose wake word Whisper lost', () => {
  const youtube = async (late: boolean, ok: boolean) => {
    const g = gate()
    let launches = 0
    const sites: string[] = []
    const s = setup({
      launchApp: async () => {
        launches += 1
        await g.wait
        return ok ? { present: bubble('켰어요') } : miss
      },
      openUrl: (url: string) => void sites.push(url)
    })
    const n = s.start()
    s.end(n, '하루야 유튜브 켜 줘')
    if (!late) g.open()
    await flush()
    await s.read(n, '유튜브 켜 줘')
    if (late) expect(launches).toBe(1) // waits for the early run
    g.open()
    await flush()
    return { s, launches, sites }
  }

  test.each([true, false])('a miss (late: %s): the quiet command opens the site', async (late) => {
    const { s, sites } = await youtube(late, false)
    expect(sites).toEqual(['https://www.youtube.com'])
    expect(s.stats).toHaveLength(1)
    expect(s.stats[0]).not.toHaveProperty('early')
  })

  test.each([true, false])('it ran (late: %s): not a second time', async (late) => {
    const { s, launches, sites } = await youtube(late, true)
    expect([launches, sites]).toEqual([1, []])
    expect(s.stats).toMatchObject([{ source: 'session', by: 'rule', early: 'same' }])
  })

  test('an early run of more than ten seconds is not repeated either', async () => {
    const g = gate()
    let launches = 0
    const s = setup({
      launchApp: async () => {
        launches += 1
        await g.wait
        return { present: bubble('켰어요') }
      }
    })
    const n = s.start()
    s.end(n, '하루야 크롬 켜 줘')
    await s.read(n, '크롬 켜 줘')
    s.clock.t += 11_000
    g.open()
    await flush()
    expect(launches).toBe(1)
  })

  test('another command waits until its own early run is over', async () => {
    const g = gate()
    const order: string[] = []
    const s = setup({
      launchApp: async (app: string) => {
        order.push(`${app} 시작`)
        if (app === '크롬') await g.wait
        order.push(`${app} 끝`)
        return { present: bubble('켰어요') }
      }
    })
    const n = s.start()
    s.end(n, '하루야 크롬 켜 줘')
    await s.read(n, '엣지 켜 줘')
    expect(order).toEqual(['크롬 시작'])
    g.open()
    await flush()
    expect(order).toEqual(['크롬 시작', '크롬 끝', '엣지 시작', '엣지 끝'])
  })
})

describe('what waited in line when a card came up', () => {
  test.each(['하루야, 응', '하루야, 1번', '하루야, 아니, 엣지'])('%s does not answer a card it was said before', async (text) => {
    const g = gate()
    const { ran, killPort } = killTool(g.wait)
    const s = setup({ killPort })
    await s.say('하루야, 3000 포트 꺼 줘')
    await s.say(text)
    s.clock.t += 8_000
    g.open()
    await flush()
    expect(ran.n).toBe(0)
    expect(s.orch.waitingCard).not.toBeNull()
    expect(s.notes()).toEqual([AGAIN])
    expect(s.used).toEqual([1]) // the card keeps its window
    expect(s.sentences()).toEqual(['하루야, 3000 포트 꺼 줘'])
    // asked again: now it counts
    await s.say('응')
    expect(ran.n).toBe(1)
  })

  test('a repeated yes does not answer the second card the first one opened', async () => {
    const g = gate()
    let second = 0
    const s = setup({
      killPort: async () => ({
        confirm: {
          prompt: card('첫째?'),
          run: async () => {
            await g.wait
            return {
              confirm: {
                prompt: card('둘째?'),
                run: async () => {
                  second += 1
                  return bubble('둘째 했어요')
                }
              }
            }
          }
        }
      })
    })
    await s.say('하루야, 3000 포트 꺼 줘')
    const again = s.start() // begun while the first card still waits
    await s.say('응')
    s.end(again)
    await s.read(again, '하루야, 응')
    await s.say('하루야, 응')
    g.open()
    await flush()
    expect(second).toBe(0)
    expect(s.shown).toEqual(['첫째?', '둘째?'])
    expect(s.notes()).toEqual([AGAIN, AGAIN])
    await s.say('하루야, 응')
    expect(second).toBe(1)
  })

  test('a queued command replaces it, and says so', async () => {
    const g = gate()
    const { ran, killPort } = killTool(g.wait)
    const s = setup({ killPort, launchApp: async () => ({ present: bubble('켰어요') }) })
    await s.say('하루야, 3000 포트 꺼 줘')
    await s.say('하루야, 크롬 켜 줘')
    g.open()
    await flush()
    expect(s.shown).toEqual(['종료할까요?', '켰어요'])
    expect(s.orch.waitingCard).toBeNull()
    expect(s.notes()).toEqual([CANCELLED])
    expect(ran.n).toBe(0)
  })

  test('a command said after the card came up replaces it without a word', async () => {
    const { killPort } = killTool()
    const s = setup({ killPort, launchApp: async () => ({ present: bubble('켰어요') }) })
    await s.say('하루야, 3000 포트 꺼 줘')
    await s.say('하루야, 크롬 켜 줘')
    expect(s.orch.waitingCard).toBeNull()
    expect(s.notes()).toEqual([])
  })
})
