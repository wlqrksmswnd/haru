import { describe, expect, test } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { bundleIntent, bundlesFor } from '../../src/main/ai/toolBundles'
import { buildTools, createClaudeInterpreter, MODEL, parseResponse, systemPrompt } from '../../src/main/ai/claudeInterpreter'
import type { AiContext } from '../../src/main/ai/types'

const ctx: AiContext = { apps: ['Discord', 'Google Chrome'], projects: ['Haru'] }
const names = (tools: unknown[]): string[] => (tools as { name: string }[]).map((t) => t.name)

function msg(content: Record<string, unknown>[]): Anthropic.Message {
  return {
    id: 'm',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content,
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 }
  } as unknown as Anthropic.Message
}
const use = (name: string, input: Record<string, unknown>) => msg([{ type: 'tool_use', id: 't', name, input }])

describe('bundlesFor', () => {
  test('the words in the sentence pick the bundles, in a fixed order', () => {
    expect(bundlesFor('크롬 오른쪽으로')).toEqual(['window'])
    expect(bundlesFor('서버 켜줘')).toEqual([])
    expect(bundlesFor('레디스 컨테이너 꺼줘')).toEqual(['window', 'docker'])
    expect(bundlesFor('소리 좀 확 줄여줘')).toEqual(['media'])
    expect(bundlesFor('애플 홈페이지 열어줘')).toEqual(['web'])
    expect(bundlesFor('Docker 목록')).toEqual(['docker'])
  })
})

describe('buildTools with bundles', () => {
  test('no bundles: the same tools as before', () => {
    expect(names(buildTools(ctx))).not.toContain('arrangeWindows')
    expect(JSON.stringify(buildTools(ctx))).toBe(JSON.stringify(buildTools(ctx, MODEL, [])))
  })

  test('bundle tools come after the base tools and before web search', () => {
    const n = names(buildTools(ctx, MODEL, ['window']))
    expect(n.slice(-3)).toEqual(['arrangeWindows', 'closeApp', 'web_search'])
    const all = names(buildTools(ctx, MODEL, ['window', 'media', 'web', 'docker']))
    for (const t of ['setVolume', 'mediaKey', 'openWebsite', 'dockerList', 'dockerStart', 'dockerStop'])
      expect(all).toContain(t)
  })

  test('every property of a bundle tool is required (strict optional limit)', () => {
    type T = { name: string; input_schema: { properties: Record<string, unknown>; required: string[] } }
    const tools = buildTools(ctx, MODEL, ['window', 'media', 'web', 'docker']) as unknown as T[]
    for (const t of tools.filter((x) => ['arrangeWindows', 'closeApp', 'setVolume', 'mediaKey', 'openWebsite', 'dockerStart', 'dockerStop'].includes(x.name)))
      expect(t.input_schema.required.sort(), t.name).toEqual(Object.keys(t.input_schema.properties).sort())
  })

  test('the system prompt says when these tools are given', () => {
    expect(systemPrompt()).toContain('11) 창·앱 끄기·볼륨·미디어·사이트·도커·파일·알림·지켜보기·루틴·일정 고치기·할 일 도구는 말과 관련 있을 때만 주어진다.')
    expect(systemPrompt()).toContain('12) 알림·루틴의 시각은 메시지 첫 줄의 지금 시각을 기준으로 한다.')
  })
})

describe('toIntent for bundle tools', () => {
  const p = (name: string, input: Record<string, unknown>) => parseResponse(use(name, input), ctx, 'x')

  test('valid calls become intents', () => {
    expect(p('arrangeWindows', { placements: [{ app: '크롬', place: 'left', screen: 'current' }] })).toEqual({
      kind: 'intent',
      intent: { kind: 'arrangeWindows', placements: [{ app: '크롬', place: 'left', screen: 'current' }] }
    })
    expect(p('closeApp', { app: '슬랙' })).toEqual({ kind: 'intent', intent: { kind: 'closeApp', app: '슬랙' } })
    expect(p('setVolume', { op: 'down', level: -1 })).toEqual({ kind: 'intent', intent: { kind: 'volume', op: 'down' } })
    expect(p('setVolume', { op: 'set', level: 20 })).toEqual({ kind: 'intent', intent: { kind: 'volume', op: 'set', level: 20 } })
    expect(p('mediaKey', { op: 'next' })).toEqual({ kind: 'intent', intent: { kind: 'media', op: 'next' } })
    expect(p('openWebsite', { url: 'https://www.apple.com', label: '애플' })).toEqual({
      kind: 'intent',
      intent: { kind: 'openSite', url: 'https://www.apple.com', label: '애플' }
    })
    expect(p('dockerList', {})).toEqual({ kind: 'intent', intent: { kind: 'docker', op: 'list' } })
    expect(p('dockerStop', { name: '레디스' })).toEqual({ kind: 'intent', intent: { kind: 'docker', op: 'stop', name: '레디스' } })
  })

  test('bad calls are unknown', () => {
    expect(p('openWebsite', { url: 'file:///C:/x', label: 'x' })).toEqual({ kind: 'unknown' })
    expect(p('openWebsite', { url: 'javascript:alert(1)', label: 'x' })).toEqual({ kind: 'unknown' })
    expect(p('setVolume', { op: 'set', level: 150 })).toEqual({ kind: 'unknown' })
    expect(p('setVolume', { op: 'set', level: -1 })).toEqual({ kind: 'unknown' })
    expect(p('arrangeWindows', { placements: [] })).toEqual({ kind: 'unknown' })
    const seven = Array.from({ length: 7 }, () => ({ app: 'a', place: 'left', screen: 'current' }))
    expect(p('arrangeWindows', { placements: seven })).toEqual({ kind: 'unknown' })
    expect(p('arrangeWindows', { placements: [{ app: 'a', place: 'middle', screen: 'current' }] })).toEqual({ kind: 'unknown' })
    expect(p('closeApp', { app: ' ' })).toEqual({ kind: 'unknown' })
    expect(p('mediaKey', { op: 'stop' })).toEqual({ kind: 'unknown' })
  })
})

test('interpret sends the bundles the sentence needs', async () => {
  const bodies: Record<string, unknown>[] = []
  const client = {
    messages: {
      create: async (body: Record<string, unknown>) => {
        bodies.push(body)
        return msg([{ type: 'text', text: '모르겠음' }])
      }
    }
  } as unknown as Pick<Anthropic, 'messages'>
  const ai = createClaudeInterpreter(() => client)
  await ai.interpret('크롬 창 좀 반으로 나눠서 왼쪽에 둬', ctx)
  await ai.interpret('서버 켜줘', ctx)
  expect(names(bodies[0].tools as unknown[])).toContain('arrangeWindows')
  expect(names(bodies[1].tools as unknown[])).not.toContain('arrangeWindows')
})

describe('file bundle (stage 3.5-3)', () => {
  test('sent only for file words', () => {
    expect(bundlesFor('작년에 쓴 제주도 여행 계획 어디 있지')).toEqual([])
    expect(bundlesFor('작년에 쓴 제주도 여행 계획 파일 어디 있지')).toContain('file')
    expect(bundlesFor('다운로드 폴더 열어')).toContain('file')
    expect(bundlesFor('내려받은 거 모아 둔 데 열어줘')).toContain('file') // eval 2026-12-07: 0/3 without it
  })

  test('calls are checked again', () => {
    expect(bundleIntent('findFiles', { words: ['제주도', '여행', '계획'], kind: 'document' })).toEqual({
      kind: 'intent',
      intent: { kind: 'findFiles', query: { words: ['제주도', '여행', '계획'], kind: 'document' } }
    })
    expect(bundleIntent('findFiles', { words: 'x', kind: 'any' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('findFiles', { words: [], kind: 'any' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('findFiles', { words: ['a'], kind: 'exe' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('findFiles', { words: Array(11).fill('a'), kind: 'any' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('findFiles', { words: [], kind: 'picture' })).toMatchObject({ kind: 'intent' })
    expect(bundleIntent('openFolder', { folder: 'downloads', name: '다운로드' })).toEqual({
      kind: 'intent',
      intent: { kind: 'openFolder', folder: 'downloads', name: '다운로드' }
    })
    expect(bundleIntent('openFolder', { folder: 'other', name: 'Haru' })).toEqual({
      kind: 'intent',
      intent: { kind: 'openFolder', folder: null, name: 'Haru' }
    })
    expect(bundleIntent('openFolder', { folder: 'system32', name: 'x' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('recentFiles', {})).toEqual({ kind: 'intent', intent: { kind: 'recentFiles' } })
  })
})

describe('watch and gcal bundles (stage 3.5-4)', () => {
  const now = new Date(2026, 11, 7, 10, 0)
  const at = (h: number, m: number, d = 7) => new Date(2026, 11, d, h, m).getTime()

  test('sent only for their words; gcal only with Google', () => {
    expect(bundlesFor('세탁기 다 돌면 알려줘')).toContain('watch')
    expect(bundlesFor('크롬 켜줘')).toEqual([])
    expect(bundlesFor('치과 약속 하루 미뤄줘')).not.toContain('gcal')
    expect(bundlesFor('치과 약속 하루 미뤄줘', true)).toContain('gcal')
    expect(names(buildTools(ctx, undefined, ['watch']))).toEqual(expect.arrayContaining(['setReminder', 'watch', 'defineRoutine']))
    expect(names(buildTools(ctx, undefined, ['gcal']))).toEqual(expect.arrayContaining(['moveEvent', 'deleteEvent', 'addTask', 'showTasks']))
  })

  test('setReminder: minutes from now, or a time within a week', () => {
    expect(bundleIntent('setReminder', { minutesFromNow: 15, at: '', label: '빨래' }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'setReminder', at: at(10, 15), label: '빨래', inMs: 15 * 60_000 }
    })
    expect(bundleIntent('setReminder', { minutesFromNow: -1, at: '2026-12-07 15:00', label: '' }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'setReminder', at: at(15, 0), label: '' }
    })
    for (const bad of [
      { minutesFromNow: -1, at: '', label: '' },
      { minutesFromNow: 0, at: '', label: '' },
      { minutesFromNow: 8 * 24 * 60, at: '', label: '' },
      { minutesFromNow: -1, at: '2026-12-07 09:00', label: '' },
      { minutesFromNow: -1, at: '2026-12-20 09:00', label: '' },
      { minutesFromNow: -1, at: '내일 아침', label: '' }
    ])
      expect(bundleIntent('setReminder', bad, now)).toEqual({ kind: 'unknown' })
  })

  test('watch: a known kind; a text watch needs the text', () => {
    expect(bundleIntent('watch', { kind: 'text', text: '품절 해제' }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'watch', spec: { kind: 'text', text: '품절 해제' } }
    })
    expect(bundleIntent('watch', { kind: 'windowClosed', text: '' }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'watch', spec: { kind: 'windowClosed', reason: 'task' } }
    })
    expect(bundleIntent('watch', { kind: 'download', text: '' }, now)).toMatchObject({ intent: { spec: { kind: 'download' } } })
    expect(bundleIntent('watch', { kind: 'text', text: '' }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('watch', { kind: 'x', text: '' }, now)).toEqual({ kind: 'unknown' })
  })

  test('defineRoutine: days and time checked, the command kept as a step', () => {
    expect(bundleIntent('defineRoutine', { days: [1, 2, 3, 4, 5], time: '08:00', command: '일정 요약해줘' }, now)).toEqual({
      kind: 'routine',
      days: [1, 2, 3, 4, 5],
      time: '08:00',
      steps: ['일정 요약해줘']
    })
    for (const bad of [
      { days: [7], time: '08:00', command: 'x' },
      { days: [1, 1], time: '08:00', command: 'x' },
      { days: [], time: '08:00', command: 'x' },
      { days: [1], time: '8시', command: 'x' },
      { days: [1], time: '08:00', command: '' }
    ])
      expect(bundleIntent('defineRoutine', bad, now)).toEqual({ kind: 'unknown' })
  })

  test('gcal: words needed; a move needs a date or a time', () => {
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '2026-12-09', time: '', shiftMinutes: 0 }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'moveEvent', words: ['치과'], date: '2026-12-09', time: null }
    })
    // "하루 미뤄줘": the AI does not know when the event is, so it says how far (eval 2026-12-07, 0/3)
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '', time: '', shiftMinutes: 1440 }, now)).toEqual({
      kind: 'intent',
      intent: { kind: 'moveEvent', words: ['치과'], date: null, time: null, shiftMinutes: 1440 }
    })
    expect(bundleIntent('moveEvent', { words: [], date: '2026-12-09', time: '', shiftMinutes: 0 }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '', time: '', shiftMinutes: 0 }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '', time: '25:00', shiftMinutes: 0 }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '2026-12-09', time: '', shiftMinutes: 60 }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('moveEvent', { words: ['치과'], date: '', time: '', shiftMinutes: 60 * 24 * 40 }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('deleteEvent', { words: ['치과'] }, now)).toEqual({ kind: 'intent', intent: { kind: 'deleteEvent', words: ['치과'] } })
    expect(bundleIntent('addTask', { title: '우유 사기' }, now)).toEqual({ kind: 'intent', intent: { kind: 'addTask', title: '우유 사기' } })
    expect(bundleIntent('addTask', { title: ' ' }, now)).toEqual({ kind: 'unknown' })
    expect(bundleIntent('showTasks', {}, now)).toEqual({ kind: 'intent', intent: { kind: 'showTasks' } })
  })

  test('the message starts with the time now when the watch bundle is sent', async () => {
    const bodies: { messages: { content: string }[] }[] = []
    const client = {
      messages: {
        create: async (body: { messages: { content: string }[] }) => {
          bodies.push(body)
          return msg([{ type: 'text', text: '모르겠음' }])
        }
      }
    } as unknown as Pick<Anthropic, 'messages'>
    const ai = createClaudeInterpreter(() => client)
    await ai.interpret('세탁기 40분 걸리니까 끝날 때쯤 알려줘', { ...ctx, now: now.getTime() })
    expect(JSON.stringify(bodies[0].messages)).toContain('(지금: 2026-12-07 10:00 월요일)')
  })
})

describe('screen bundle (stage 3.5-6)', () => {
  test.each(['이 아이콘은 뭘 하는 거야', '저기 빨간 거 뭐야', '여기 어디 눌러', '저 빨간 아이콘은 뭘 하는 거야', '왼쪽 위 버튼은 뭐야'])('%s → screen', (t) => {
    expect(bundlesFor(t)).toContain('screen')
  })
  test('a plain command gets no screen tool', () => {
    expect(bundlesFor('크롬 켜줘')).not.toContain('screen')
  })
  test('askScreen → the intent, the question cut to 200', () => {
    expect(bundleIntent('askScreen', { question: '이거 뭐야', where: false })).toEqual({
      kind: 'intent',
      intent: { kind: 'askScreen', question: '이거 뭐야', where: false }
    })
    const long = bundleIntent('askScreen', { question: '가'.repeat(300), where: true })
    expect(long?.kind === 'intent' && long.intent.kind === 'askScreen' && long.intent.question.length).toBe(200)
  })
  test('askScreen without a question → null', () => {
    expect(bundleIntent('askScreen', { question: '', where: true })).toBeNull()
    expect(bundleIntent('askScreen', { question: 3 })).toBeNull()
  })
})

describe('ui bundle (stage 3.5-7)', () => {
  test.each(['스포티파이에서 셔플 좀 켜 줄래', '지금 창에 고마워요 쳐 줘', '카톡 엄마한테 곧 도착이라고 남겨줘', '디코 민수한테 보내줘', '받아 적어줘'])('%s → ui', (t) => {
    expect(bundlesFor(t)).toContain('ui')
  })
  test('a plain command gets no ui tool', () => {
    expect(bundlesFor('크롬 켜줘')).not.toContain('ui')
  })
  test('typeText and dictate', () => {
    expect(bundleIntent('typeText', { text: ' 고마워요 ' })).toEqual({ kind: 'intent', intent: { kind: 'typeText', text: '고마워요' } })
    expect(bundleIntent('typeText', { text: ' ' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('dictate', {})).toEqual({ kind: 'intent', intent: { kind: 'dictate' } })
  })
  test('pressControl → the intent, app optional', () => {
    expect(bundleIntent('pressControl', { app: '스포티파이', control: '반복', action: 'off' })).toEqual({
      kind: 'intent',
      intent: { kind: 'pressControl', app: '스포티파이', control: '반복', action: 'off' }
    })
    expect(bundleIntent('pressControl', { app: '', control: '저장', action: 'press' })).toEqual({
      kind: 'intent',
      intent: { kind: 'pressControl', app: null, control: '저장', action: 'press' }
    })
    expect(bundleIntent('pressControl', { app: '', control: '', action: 'press' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('pressControl', { app: '', control: '저장', action: 'toggle' })).toEqual({ kind: 'unknown' })
  })
  test('chatMessage → the intent; indirect by the ending; empty "to" is dropped', () => {
    expect(bundleIntent('chatMessage', { app: 'kakao', to: '엄마', message: '곧 도착이라고' })).toEqual({
      kind: 'intent',
      intent: { kind: 'chatMessage', app: 'kakao', to: '엄마', message: '곧 도착이라고', indirect: true }
    })
    expect(bundleIntent('chatMessage', { app: 'discord', to: '민수', message: '10분 늦어' })).toEqual({
      kind: 'intent',
      intent: { kind: 'chatMessage', app: 'discord', to: '민수', message: '10분 늦어', indirect: false }
    })
    expect(bundleIntent('chatMessage', { app: 'kakao', to: ' ', message: '안녕' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('chatMessage', { app: 'line', to: '엄마', message: '안녕' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('chatMessage', { app: 'kakao', to: '엄마', message: '' })).toEqual({ kind: 'unknown' })
  })
  test('through parseResponse: pressControl is an intent, an empty "to" is unknown', () => {
    const ctx: AiContext = { apps: [], projects: [] }
    expect(parseResponse(use('pressControl', { app: '스포티파이', control: '셔플', action: 'on' }), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' }
    })
    expect(parseResponse(use('chatMessage', { app: 'kakao', to: '', message: '안녕' }), ctx, 'x')).toEqual({ kind: 'unknown' })
  })
})

describe('spotify bundle (stage 3.5-8)', () => {
  test('only when Spotify is connected, for its words', () => {
    expect(bundlesFor('멜로망스 선물 좀 플레이해 줄래 스포티파이에서')).not.toContain('spotify')
    expect(bundlesFor('멜로망스 선물 좀 플레이해 줄래 스포티파이에서', false, true)).toContain('spotify')
    for (const t of ['뉴진스 플레이리스트', '이 곡 누가 불렀어', '아이유 앨범 들려줄래'])
      expect(bundlesFor(t, false, true), t).toContain('spotify')
    expect(bundlesFor('크롬 켜줘', false, true)).not.toContain('spotify')
  })
  test('interpret sends the spotify tools only with ctx.spotify', async () => {
    const bodies: Record<string, unknown>[] = []
    const client = {
      messages: {
        create: async (body: Record<string, unknown>) => {
          bodies.push(body)
          return msg([{ type: 'text', text: '모르겠음' }])
        }
      }
    } as unknown as Pick<Anthropic, 'messages'>
    const ai = createClaudeInterpreter(() => client)
    await ai.interpret('아이유 노래 좀 플레이해', ctx)
    await ai.interpret('아이유 노래 좀 플레이해', { ...ctx, spotify: true })
    expect(names(bodies[0].tools as unknown[])).not.toContain('spotifyPlay')
    expect(names(bodies[1].tools as unknown[])).toEqual(expect.arrayContaining(['spotifyPlay', 'spotifyNow', 'spotifySet']))
    expect((bodies[1].tools as { name: string; strict?: boolean }[]).filter((t) => t.name.startsWith('spotify') && t.strict)).toEqual([])
  })
  test('bundleIntent checks every value', () => {
    expect(bundleIntent('spotifyPlay', { query: ' 아이유 ', want: 'artist' })).toEqual({
      kind: 'intent',
      intent: { kind: 'spotifyPlay', query: '아이유', want: 'artist' }
    })
    expect(bundleIntent('spotifyPlay', { query: '아이유', want: 'album' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('spotifyPlay', { query: '', want: 'any' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('spotifyPlay', { query: '에어컨', want: 'any' })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('spotifyNow', {})).toEqual({ kind: 'intent', intent: { kind: 'spotifyNow' } })
    expect(bundleIntent('spotifySet', { op: 'repeat', on: false })).toEqual({
      kind: 'intent',
      intent: { kind: 'spotifySet', op: 'repeat', on: false }
    })
    expect(bundleIntent('spotifySet', { op: 'volume', on: true })).toEqual({ kind: 'unknown' })
    expect(bundleIntent('spotifySet', { op: 'shuffle', on: 'yes' })).toEqual({ kind: 'unknown' })
  })
})
