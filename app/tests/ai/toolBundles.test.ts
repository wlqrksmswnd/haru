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
    expect(systemPrompt()).toContain('11) 창·앱 끄기·볼륨·미디어·사이트·도커·파일 도구는 말과 관련 있을 때만 주어진다.')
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
