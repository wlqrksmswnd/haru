import { describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { AI_TIMEOUT_MS, MODEL } from '../../src/main/ai/claudeInterpreter'
import {
  createAskText,
  describeProject,
  firstLine,
  summarizeFailure
} from '../../src/main/ai/oneShot'

function reply(text: string, stop_reason = 'end_turn'): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content: [{ type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 }
  } as unknown as Anthropic.Message
}

function fakeClient(...replies: (Anthropic.Message | Error)[]) {
  const calls: { body: Record<string, unknown>; opts: unknown }[] = []
  const client = {
    messages: {
      create: async (body: Record<string, unknown>, opts: unknown) => {
        calls.push({ body: structuredClone(body), opts })
        const r = replies.shift()
        if (!r) throw new Error('no reply queued')
        if (r instanceof Error) throw r
        return r
      }
    }
  }
  return { client: client as unknown as Pick<Anthropic, 'messages'>, calls }
}

describe('firstLine', () => {
  it('takes the first non-empty line without quotes', () => {
    expect(firstLine('\n  "유튜브 플레이리스트 웹앱"\n둘째 줄', 60)).toBe(
      '유튜브 플레이리스트 웹앱'
    )
    expect(firstLine('“섞는 웹앱”', 60)).toBe('섞는 웹앱')
    expect(firstLine("'앱'", 60)).toBe('앱')
  })
  it('cuts at max and returns null for blank text', () => {
    expect(firstLine('가'.repeat(100), 60)).toHaveLength(60)
    expect(firstLine('  \n', 60)).toBeNull()
    expect(firstLine('""', 60)).toBeNull()
  })
})

describe('createAskText', () => {
  it('returns the text and calls the model with the fixed options', async () => {
    const { client, calls } = fakeClient(reply('답'))
    const ask = createAskText(() => client)
    expect(await ask('시스템', '사용자', 150)).toBe('답')
    expect(calls[0].body.model).toBe(MODEL)
    expect(calls[0].body.max_tokens).toBe(150)
    expect(calls[0].body.system).toBe('시스템')
    expect(calls[0].body.messages).toEqual([{ role: 'user', content: '사용자' }])
    expect(calls[0].opts).toEqual({ timeout: AI_TIMEOUT_MS, maxRetries: 0 })
  })

  it('a client that cannot be made → null and onNoKey once', async () => {
    const onNoKey = vi.fn()
    const ask = createAskText(() => {
      throw new Error('no key')
    }, onNoKey)
    expect(await ask('s', 'u', 10)).toBeNull()
    expect(onNoKey).toHaveBeenCalledTimes(1)
  })

  it('AuthenticationError and CredentialsError → null and onNoKey', async () => {
    const onNoKey = vi.fn()
    const { client } = fakeClient(
      new Anthropic.AuthenticationError(401, {}, 'bad key', new Headers()),
      new Anthropic.CredentialsError('none')
    )
    const ask = createAskText(() => client, onNoKey)
    expect(await ask('s', 'u', 10)).toBeNull()
    expect(await ask('s', 'u', 10)).toBeNull()
    expect(onNoKey).toHaveBeenCalledTimes(2)
  })

  it('other errors → null without onNoKey', async () => {
    const onNoKey = vi.fn()
    const { client } = fakeClient(new Error('network down'))
    const ask = createAskText(() => client, onNoKey)
    expect(await ask('s', 'u', 10)).toBeNull()
    expect(onNoKey).not.toHaveBeenCalled()
  })

  it('a refusal or an empty answer → null', async () => {
    const { client } = fakeClient(reply('싫어요', 'refusal'), reply('  '))
    const ask = createAskText(() => client)
    expect(await ask('s', 'u', 10)).toBeNull()
    expect(await ask('s', 'u', 10)).toBeNull()
  })
})

describe('summarizeFailure', () => {
  it('sends at most 40 lines and keeps the first line of the answer', async () => {
    const seen: string[] = []
    const ask = async (_s: string, user: string): Promise<string | null> => {
      seen.push(user)
      return '타입 오류: foo가 없음\n자세히…'
    }
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i}`)
    expect(await summarizeFailure(ask, lines)).toBe('타입 오류: foo가 없음')
    expect(seen[0].split('\n').filter((l) => l.startsWith('line '))).toHaveLength(40)
  })

  it('keeps the text within 3,000 characters', async () => {
    let sent = ''
    const ask = async (_s: string, user: string): Promise<string | null> => {
      sent = user
      return '요약'
    }
    await summarizeFailure(ask, ['x'.repeat(5000)])
    expect(sent.length).toBeLessThanOrEqual(3000)
  })

  it('null answer → null', async () => {
    expect(await summarizeFailure(async () => null, ['e'])).toBeNull()
  })
})

describe('describeProject', () => {
  it('no README text → package description without asking', async () => {
    const ask = vi.fn(async () => 'x')
    expect(await describeProject(ask, { readme: [], description: '섞기', mtime: 1 })).toBe('섞기')
    expect(await describeProject(ask, { readme: [], mtime: 1 })).toBeNull()
    expect(ask).not.toHaveBeenCalled()
  })

  it('README text → asks with README lines, name and description, and no path', async () => {
    let sent = ''
    const ask = async (_s: string, user: string): Promise<string | null> => {
      sent = user
      return '"유튜브 플레이리스트 섞는 웹앱"\n설명'
    }
    const src = {
      readme: ['Path Mix', '플레이리스트를 섞는다'],
      name: 'path-mix',
      description: '섞기',
      mtime: 1
    }
    expect(await describeProject(ask, src)).toBe('유튜브 플레이리스트 섞는 웹앱')
    expect(sent).toContain('Path Mix')
    expect(sent).toContain('플레이리스트를 섞는다')
    expect(sent).toContain('path-mix')
    expect(sent).toContain('섞기')
    expect(sent).not.toMatch(/[A-Za-z]:\\/)
  })

  it('a failed AI call → undefined (try again next start), not null', async () => {
    const src = { readme: ['Path Mix'], mtime: 1 }
    expect(await describeProject(async () => null, src)).toBeUndefined()
  })
})
