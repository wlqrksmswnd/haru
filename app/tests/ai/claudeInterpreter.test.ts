import { describe, expect, it } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import {
  buildTools,
  createClaudeInterpreter,
  parseResponse,
  systemPrompt
} from '../../src/main/ai/claudeInterpreter'
import type { AiContext } from '../../src/main/ai/types'
import { SONNET } from '../../src/main/ai/models'
import { bundleTools, type Bundle } from '../../src/main/ai/toolBundles'
import { exposeIntegration } from '../../src/main/integrations/toolExpose'
import type { IntegrationSpec } from '../../src/main/integrations/config'

const ctx: AiContext = { apps: ['Discord', 'Google Chrome'], projects: ['Haru', 'playlist-maker'] }

type Block = Record<string, unknown>
function msg(content: Block[], stop_reason = 'end_turn'): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 }
  } as unknown as Anthropic.Message
}
const toolUse = (name: string, input: Record<string, unknown>): Block => ({
  type: 'tool_use',
  id: 'tu_1',
  name,
  input
})
const text = (t: string): Block => ({ type: 'text', text: t })
const searchResult = (urls: string[]): Block => ({
  type: 'web_search_tool_result',
  tool_use_id: 'srv_1',
  content: urls.map((url) => ({
    type: 'web_search_result',
    url,
    title: url,
    encrypted_content: '',
    page_age: null
  }))
})

/** A fake client whose create returns the queued replies (or throws them). */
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

type AnyTool = {
  name: string
  input_schema?: { properties?: Record<string, Record<string, unknown>> }
}
const toolNamed = (tools: unknown[], name: string) =>
  (tools as AnyTool[]).find((t) => t.name === name)

describe('buildTools', () => {
  it('buildTools puts app and project names in enums and adds web search with max_uses 2', () => {
    const tools = buildTools(ctx)
    expect(toolNamed(tools, 'launchApp')?.input_schema?.properties?.app.enum).toEqual(ctx.apps)
    for (const n of ['openProject', 'startServer', 'stopServer', 'restartServer', 'showLogs']) {
      expect(toolNamed(tools, n)?.input_schema?.properties?.project.enum).toEqual(ctx.projects)
    }
    expect(toolNamed(tools, 'killPort')).toBeDefined()
    expect(toolNamed(tools, 'checkPort')).toBeDefined()
    const search = tools.find((t) => 'type' in t && t.type?.startsWith('web_search'))
    expect(search).toMatchObject({ name: 'web_search', max_uses: 2 })
    for (const t of tools as Record<string, unknown>[]) {
      // delegate is a base tool but not strict (stage 3.5-5: 16 strict base tools already)
      if (t.input_schema && t.name !== 'delegate') {
        expect(t.strict).toBe(true)
        expect((t.input_schema as Record<string, unknown>).additionalProperties).toBe(false)
      }
    }
  })

  it('buildTools uses no schema keywords strict mode rejects, and dedupes names', () => {
    const tools = buildTools({ apps: ['Discord', 'Discord'], projects: ['Haru', 'Haru'] })
    expect(JSON.stringify(tools)).not.toMatch(/minimum|maximum|minLength|maxLength|multipleOf/)
    expect(toolNamed(tools, 'launchApp')?.input_schema?.properties?.app.enum).toEqual(['Discord'])
    expect(toolNamed(tools, 'showLogs')?.input_schema?.properties?.project.enum).toEqual(['Haru'])
  })

  it('buildTools has test and claude tools', () => {
    const tools = buildTools(ctx)
    for (const name of ['runTests', 'runBuild', 'showTestLogs', 'stopTests', 'showClaude']) {
      expect(toolNamed(tools, name), name).toBeDefined()
    }
    expect(toolNamed(tools, 'runTests')?.input_schema?.properties?.project?.enum).toEqual(
      ctx.projects
    )
    expect(toolNamed(tools, 'showClaude')?.input_schema?.properties).toEqual({})
  })

  it('buildTools is byte-identical for the same names (a changed prefix breaks the prompt cache)', () => {
    expect(JSON.stringify(buildTools(ctx))).toBe(JSON.stringify(buildTools({ ...ctx })))
  })

  it('buildTools drops enum tools when lists are empty', () => {
    const tools = buildTools({ apps: [], projects: [] })
    expect(toolNamed(tools, 'launchApp')).toBeUndefined()
    const open = toolNamed(tools, 'openProject')
    expect(open).toBeDefined()
    expect(open?.input_schema?.properties?.project).toBeUndefined()
  })
})

describe('parseResponse', () => {
  it('tool_use killPort 8081 → intent killPort', () => {
    const r = parseResponse(
      msg([toolUse('killPort', { port: 8081 })], 'tool_use'),
      ctx,
      '8081에 있는 거 꺼줘'
    )
    expect(r).toEqual({ kind: 'intent', intent: { kind: 'killPort', port: 8081 } })
  })

  it('tool_use launchApp Discord with spokenName 디코 → intent + spokenName', () => {
    const r = parseResponse(
      msg([toolUse('launchApp', { app: 'Discord', spokenName: '디코' })], 'tool_use'),
      ctx,
      '디코 켜줘'
    )
    expect(r).toEqual({
      kind: 'intent',
      intent: { kind: 'launchApp', app: 'Discord' },
      spokenName: '디코'
    })
  })

  it('tool_use runTests with project → intent', () => {
    expect(
      parseResponse(msg([toolUse('runTests', { project: 'Haru', spokenName: '하루' })]), ctx, 'x')
    ).toEqual({ kind: 'intent', intent: { kind: 'runTests', project: 'Haru' }, spokenName: '하루' })
    expect(parseResponse(msg([toolUse('stopTests', {})]), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'stopTests' }
    })
  })

  it('tool_use showClaude → intent', () => {
    expect(parseResponse(msg([toolUse('showClaude', {})]), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'showClaude' }
    })
  })

  it('project tool with and without project', () => {
    expect(
      parseResponse(
        msg([toolUse('startServer', { project: 'Haru', spokenName: '하루' })]),
        ctx,
        'x'
      )
    ).toEqual({
      kind: 'intent',
      intent: { kind: 'startServer', project: 'Haru' },
      spokenName: '하루'
    })
    expect(parseResponse(msg([toolUse('showLogs', {})]), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'showLogs' }
    })
  })

  it('cut-off or refused tool call is never run', () => {
    expect(parseResponse(msg([toolUse('stopServer', {})], 'max_tokens'), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
    expect(parseResponse(msg([toolUse('killPort', { port: 3000 })], 'refusal'), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
    expect(parseResponse(msg([text('말할 수 없어요')], 'refusal'), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
  })

  it('rejects tool input outside lists', () => {
    expect(
      parseResponse(msg([toolUse('launchApp', { app: 'Notepad', spokenName: '메모장' })]), ctx, 'x')
    ).toEqual({ kind: 'unknown' })
    expect(parseResponse(msg([toolUse('killPort', { port: 70000 })]), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
    expect(parseResponse(msg([toolUse('checkPort', { port: '80' })]), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
    expect(parseResponse(msg([toolUse('openProject', { project: 'Other' })]), ctx, 'x')).toEqual({
      kind: 'unknown'
    })
    expect(parseResponse(msg([toolUse('rmrf', {})]), ctx, 'x')).toEqual({ kind: 'unknown' })
  })

  it('text 모르겠음 → unknown', () => {
    expect(parseResponse(msg([text('모르겠음')]), ctx, 'x')).toEqual({ kind: 'unknown' })
    expect(parseResponse(msg([text(' 모르겠음. ')]), ctx, 'x')).toEqual({ kind: 'unknown' })
  })

  it('text answer with web search results → answer with up to 3 unique hosts', () => {
    const r = parseResponse(
      msg([
        { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'vite port' } },
        searchResult([
          'https://vite.dev/config/server-options',
          'https://vite.dev/guide/',
          'javascript:alert(1)',
          'file:///C:/x',
          'https://stackoverflow.com/q/1',
          'http://example.com/a',
          'https://fourth.example.org/'
        ]),
        text('기본 포트는 5173이에요.')
      ]),
      ctx,
      'vite 기본 포트 뭐야?'
    )
    expect(r).toEqual({
      kind: 'answer',
      title: 'vite 기본 포트 뭐야?',
      text: '기본 포트는 5173이에요.',
      copyText: '기본 포트는 5173이에요.',
      command: false,
      sources: [
        { host: 'vite.dev', url: 'https://vite.dev/config/server-options' },
        { host: 'stackoverflow.com', url: 'https://stackoverflow.com/q/1' },
        { host: 'example.com', url: 'http://example.com/a' }
      ]
    })
  })

  it('search error object is ignored', () => {
    const r = parseResponse(
      msg([
        {
          type: 'web_search_tool_result',
          tool_use_id: 's',
          content: { type: 'web_search_tool_result_error', error_code: 'unavailable' }
        },
        text('검색이 안 됐어요.')
      ]),
      ctx,
      'q'
    )
    expect(r).toMatchObject({ kind: 'answer', sources: [] })
  })

  it('copyText is the first backtick span', () => {
    const r = parseResponse(
      msg([text('`npm cache clean --force`로 지워요. 확인은 `npm cache verify`.')]),
      ctx,
      'q'
    )
    expect(r).toMatchObject({ kind: 'answer', copyText: 'npm cache clean --force', command: true })
  })

  it('copyText handles a fenced block', () => {
    const r = parseResponse(
      msg([text('이렇게 하세요:\n```powershell\nnpm cache clean --force\n```')]),
      ctx,
      'q'
    )
    expect(r).toMatchObject({ copyText: 'npm cache clean --force', command: true })
  })

  it('a backticked single word (a port, a setting name) is not a command', () => {
    const r = parseResponse(msg([text('기본 포트는 `5173`이에요.')]), ctx, 'q')
    expect(r).toMatchObject({ copyText: '기본 포트는 `5173`이에요.', command: false })
  })

  it('copyText falls back to whole answer', () => {
    const r = parseResponse(msg([text('그냥 다시 켜 보세요.')]), ctx, 'q')
    expect(r).toMatchObject({ kind: 'answer', copyText: '그냥 다시 켜 보세요.', command: false })
  })

  it('joins multiple text blocks', () => {
    const r = parseResponse(msg([text('첫 줄. '), text('둘째 줄.')]), ctx, 'q')
    expect(r).toMatchObject({ kind: 'answer', text: '첫 줄. 둘째 줄.' })
  })
})

describe('createClaudeInterpreter', () => {
  it('pause_turn is continued once', async () => {
    const paused = msg(
      [{ type: 'server_tool_use', id: 's', name: 'web_search', input: {} }],
      'pause_turn'
    )
    const { client, calls } = fakeClient(paused, msg([text('답이에요.')]))
    const r = await createClaudeInterpreter(() => client).interpret('질문', ctx)
    expect(r).toMatchObject({ kind: 'answer', text: '답이에요.' })
    expect(calls).toHaveLength(2)
    const second = calls[1].body.messages as { role: string }[]
    expect(second.map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('force delegate sets tool_choice; without it there is none', async () => {
    const task = { task: '보고서 만들기', folders: ['하루시험'] }
    const { client, calls } = fakeClient(msg([toolUse('delegate', task)]), msg([toolUse('delegate', task)]))
    const ai = createClaudeInterpreter(() => client)
    const r = await ai.interpret('이거 맡아줘. 보고서 만들어줘', ctx, { force: 'delegate' })
    expect(r).toMatchObject({ kind: 'intent', intent: { kind: 'delegate', task: '보고서 만들기' } })
    expect(calls[0].body.tool_choice).toEqual({ type: 'tool', name: 'delegate' })
    // same sentence ("이거" brings the screen bundle in both): only tool_choice differs
    await ai.interpret('이거 맡아줘. 보고서 만들어줘', ctx)
    expect(calls[1].body.tool_choice).toBeUndefined()
    // the tools and system stay the same: the cached prefix holds
    expect(JSON.stringify(calls[0].body.tools)).toBe(JSON.stringify(calls[1].body.tools))
  })

  it('pause_turn twice → failed', async () => {
    const paused = msg([], 'pause_turn')
    const { client } = fakeClient(paused, paused)
    const r = await createClaudeInterpreter(() => client).interpret('질문', ctx)
    expect(r).toMatchObject({ kind: 'error', reason: 'failed' })
  })

  it('make throws → noKey', async () => {
    const r = await createClaudeInterpreter(() => {
      throw new Error('no key')
    }).interpret('x', ctx)
    expect(r).toEqual({ kind: 'error', reason: 'noKey' })
  })

  it('AuthenticationError → noKey', async () => {
    const err = new Anthropic.AuthenticationError(401, {}, 'bad key', new Headers())
    const { client } = fakeClient(err)
    expect(await createClaudeInterpreter(() => client).interpret('x', ctx)).toEqual({
      kind: 'error',
      reason: 'noKey'
    })
  })

  it('CredentialsError (no key anywhere, thrown at request time) → noKey', async () => {
    const { client } = fakeClient(
      new Anthropic.CredentialsError('Could not resolve authentication method')
    )
    expect(await createClaudeInterpreter(() => client).interpret('x', ctx)).toEqual({
      kind: 'error',
      reason: 'noKey'
    })
  })

  it('other error → failed', async () => {
    const { client } = fakeClient(new Error('network down'))
    expect(await createClaudeInterpreter(() => client).interpret('x', ctx)).toMatchObject({
      kind: 'error',
      reason: 'failed',
      detail: 'network down'
    })
  })

  it('sends only text and names', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]))
    await createClaudeInterpreter(() => client).interpret('8081에 있는 거 꺼줘', ctx)
    const { body, opts } = calls[0]
    expect(Object.keys(body).sort()).toEqual(
      ['max_tokens', 'messages', 'model', 'output_config', 'system', 'tools'].sort()
    )
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.max_tokens).toBe(1024)
    expect(body.output_config).toEqual({ effort: 'low' })
    expect(body.messages).toEqual([{ role: 'user', content: '8081에 있는 거 꺼줘' }])
    // Thinking stays on (Haiku 5.5 default, adaptive): with it off, PC check showed a spoken
    // command answered by web search instead of a tool call.
    expect(body.thinking).toBeUndefined()
    // The system block carries the cache breakpoint, so tools + system (~7k tokens) are cached for an hour.
    expect(body.system).toEqual([
      { type: 'text', text: systemPrompt(), cache_control: { type: 'ephemeral', ttl: '1h' } }
    ])
    expect(opts).toMatchObject({ timeout: 15_000, maxRetries: 0 })
  })
})

describe('project descriptions and sure', () => {
  const dctx: AiContext = {
    apps: [],
    projects: ['Path Mix', 'blog'],
    descriptions: { 'Path Mix': '유튜브 플레이리스트 섞는 웹앱' }
  }
  const projectProp = (c: AiContext, name = 'openProject') =>
    toolNamed(buildTools(c), name)?.input_schema?.properties?.project

  it('adds the descriptions to the project description; the enum stays names', () => {
    const p = projectProp(dctx)
    expect(p?.enum).toEqual(['Path Mix', 'blog'])
    expect(p?.description).toContain('Path Mix: 유튜브 플레이리스트 섞는 웹앱')
    expect(p?.description).not.toContain('blog:')
  })

  it('without descriptions the project description is unchanged', () => {
    const plain = projectProp({ apps: [], projects: ['Path Mix', 'blog'] })
    const empty = projectProp({ apps: [], projects: ['Path Mix', 'blog'], descriptions: {} })
    expect(plain?.description).toBe(
      '말한 프로젝트. 말하지 않았으면 빼면 지금 작업 중인 프로젝트가 된다.'
    )
    expect(empty?.description).toBe(plain?.description)
  })

  it('every project tool has a boolean sure', () => {
    for (const n of [
      'openProject',
      'startServer',
      'stopServer',
      'restartServer',
      'showLogs',
      'runTests',
      'runBuild',
      'showTestLogs',
      'stopTests'
    ]) {
      expect(toolNamed(buildTools(dctx), n)?.input_schema?.properties?.sure?.type).toBe('boolean')
    }
  })

  it('sure: false → unsure', () => {
    const r = parseResponse(
      msg([
        toolUse('openProject', {
          project: 'Path Mix',
          sure: false,
          spokenName: '플레이리스트 만드는 거'
        })
      ]),
      dctx,
      '플레이리스트 만드는 거 열어줘'
    )
    expect(r).toEqual({
      kind: 'intent',
      intent: { kind: 'openProject', project: 'Path Mix' },
      spokenName: '플레이리스트 만드는 거',
      unsure: true
    })
  })

  it('sure: true or no sure → no unsure', () => {
    for (const input of [{ project: 'Path Mix', sure: true }, { project: 'Path Mix' }]) {
      const r = parseResponse(msg([toolUse('openProject', input)]), dctx, 'x')
      expect(r).toEqual({ kind: 'intent', intent: { kind: 'openProject', project: 'Path Mix' } })
    }
  })

  it('the system prompt says to set sure false when picking by description', () => {
    expect(systemPrompt()).toMatch(/설명.*sure/)
  })
})

describe('API schema limits', () => {
  it('strict tools stay within 24 optional parameters in all (API limit)', () => {
    const many: AiContext = {
      apps: ['Discord'],
      projects: ['a', 'b'],
      descriptions: { a: '설명' }
    }
    type T = {
      strict?: boolean
      input_schema?: { properties?: Record<string, unknown>; required?: string[] }
    }
    const optional = (buildTools(many) as T[])
      .filter((t) => t.strict)
      .reduce((n, t) => {
        const props = Object.keys(t.input_schema?.properties ?? {})
        const req = t.input_schema?.required ?? []
        return n + props.filter((p) => !req.includes(p)).length
      }, 0)
    expect(optional).toBeLessThanOrEqual(24)
  })

  it('project tools require sure; a missing project still means the current one', () => {
    const tool = toolNamed(buildTools(ctx), 'openProject') as unknown as {
      input_schema: { required: string[] }
    }
    expect(tool.input_schema.required).toEqual(['sure'])
    expect(parseResponse(msg([toolUse('openProject', { sure: true })]), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'openProject' }
    })
  })
})

describe('Google tools (2026-12-05)', () => {
  const g: AiContext = { ...ctx, google: { today: '2026-12-05 토요일' } }
  type T = {
    name?: string
    strict?: boolean
    input_schema?: { properties?: Record<string, unknown>; required?: string[] }
  }
  const names = (c: AiContext) => (buildTools(c) as T[]).map((t) => t.name)

  it('only when Google is connected, before web search', () => {
    expect(names(ctx)).not.toContain('addEvent')
    const n = names(g)
    // delegate (stage 3.5-5) is the last base tool
    expect(n.slice(-5)).toEqual(['addEvent', 'showSchedule', 'showMail', 'delegate', 'web_search'])
  })

  it('adds no optional parameter: still 18 across all tools', () => {
    const many: AiContext = { apps: ['Discord'], projects: ['a', 'b'], descriptions: { a: '설명' }, google: g.google }
    const optional = (buildTools(many) as T[])
      .filter((t) => t.strict)
      .reduce((n, t) => {
        const props = Object.keys(t.input_schema?.properties ?? {})
        const req = t.input_schema?.required ?? []
        return n + props.filter((p) => !req.includes(p)).length
      }, 0)
    expect(optional).toBe(18)
  })

  const parse = (input: Record<string, unknown>, name = 'addEvent') =>
    parseResponse(msg([toolUse(name, input)], 'tool_use'), g, '말')

  it('addEvent with a checked date and time', () => {
    expect(parse({ title: '치과', date: '2026-12-18', time: '14:00' })).toEqual({
      kind: 'intent',
      intent: { kind: 'addEvent', event: { title: '치과', date: '2026-12-18', time: '14:00' } }
    })
    expect(parse({ title: ' 보고서 마감 ', date: '2026-12-10', time: '' })).toEqual({
      kind: 'intent',
      intent: { kind: 'addEvent', event: { title: '보고서 마감', date: '2026-12-10', time: '' } }
    })
  })

  it.each([
    [{ title: '치과', date: '2026-02-30', time: '' }],
    [{ title: '치과', date: '2026-12-18', time: '25:00' }],
    [{ title: '', date: '2026-12-18', time: '' }],
    [{ title: '치과', date: '2028-01-01', time: '' }],
    [{ title: '치과', date: '2025-12-01', time: '' }],
    [{ title: '치과', date: '12/18', time: '' }]
  ])('a bad addEvent is never run: %j', (input) => {
    expect(parse(input)).toEqual({ kind: 'unknown' })
  })

  it('addEvent without Google in the context is unknown', () => {
    const r = parseResponse(
      msg([toolUse('addEvent', { title: '치과', date: '2026-12-18', time: '' })], 'tool_use'),
      ctx,
      '말'
    )
    expect(r).toEqual({ kind: 'unknown' })
  })

  it('showSchedule and showMail', () => {
    expect(parse({ day: 'tomorrow' }, 'showSchedule')).toEqual({
      kind: 'intent',
      intent: { kind: 'showSchedule', day: 'tomorrow' }
    })
    expect(parse({ day: 'yesterday' }, 'showSchedule')).toEqual({ kind: 'unknown' })
    expect(parse({}, 'showMail')).toEqual({ kind: 'intent', intent: { kind: 'showMail' } })
  })

  it('tells the model today’s date in the user message', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]))
    await createClaudeInterpreter(() => client).interpret('금요일 치과 잡아줘', g)
    const messages = calls[0].body.messages as { content: string }[]
    expect(messages[0].content).toBe('(오늘: 2026-12-05 토요일)\n금요일 치과 잡아줘')
    const { client: c2, calls: calls2 } = fakeClient(msg([text('모르겠음')]))
    await createClaudeInterpreter(() => c2).interpret('크롬 켜줘', ctx)
    expect((calls2[0].body.messages as { content: string }[])[0].content).toBe('크롬 켜줘')
  })
})

describe('usage (Task B)', () => {
  it('reports model, time, cost and tokens of the call', async () => {
    const reply = msg([toolUse('launchApp', { app: 'Discord', spokenName: '디코' })], 'tool_use')
    ;(reply as unknown as { usage: Record<string, unknown> }).usage = {
      input_tokens: 1000,
      output_tokens: 100,
      cache_read_input_tokens: 5000,
      cache_creation_input_tokens: 0
    }
    const { client } = fakeClient(reply)
    const r = await createClaudeInterpreter(() => client).interpret('디코 켜줘', ctx)
    expect(r.kind).toBe('intent')
    expect(r.usage).toMatchObject({
      model: 'claude-haiku-5-5',
      inputTokens: 1000,
      outputTokens: 100,
      cacheRead: 5000
    })
    expect(r.usage!.usd).toBeCloseTo((1000 * 0.1 + 100 * 0.5 + 5000 * 0.01) / 1e6, 12)
    expect(r.usage!.ms).toBeGreaterThanOrEqual(0)
  })

  it('adds up a paused search and its resumption', async () => {
    const { client } = fakeClient(msg([text('...')], 'pause_turn'), msg([text('답이에요')]))
    const r = await createClaudeInterpreter(() => client).interpret('질문', ctx)
    expect(r.usage).toMatchObject({ inputTokens: 20, outputTokens: 10 })
  })

  it('a failed call still reports how long it took, at no cost', async () => {
    const { client } = fakeClient(new Error('network down'))
    const r = await createClaudeInterpreter(() => client).interpret('디코 켜줘', ctx)
    expect(r.kind).toBe('error')
    expect(r.usage).toMatchObject({ model: 'claude-haiku-5-5', usd: 0 })
  })
})

describe('model choice (Task C)', () => {
  it('Haiku by default with the basic web search; Sonnet when asked, with the newer one', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]), msg([text('모르겠음')]))
    const interp = createClaudeInterpreter(() => client)
    await interp.interpret('x', ctx)
    const r = await interp.interpret('x', ctx, { model: 'claude-sonnet-5-5' })
    const search = (i: number) =>
      (calls[i].body.tools as { name?: string; type?: string }[]).find((t) => t.name === 'web_search')
    expect(calls[0].body.model).toBe('claude-haiku-5-5')
    expect(search(0)?.type).toBe('web_search_20250305')
    expect(calls[1].body.model).toBe('claude-sonnet-5-5')
    expect(search(1)?.type).toBe('web_search_20260209')
    expect(r.usage?.model).toBe('claude-sonnet-5-5')
    // Sonnet is slower: a longer timeout and room for its (adaptive) thinking
    expect((calls[1].opts as { timeout: number }).timeout).toBeGreaterThan(
      (calls[0].opts as { timeout: number }).timeout
    )
    expect(calls[1].body.max_tokens as number).toBeGreaterThan(calls[0].body.max_tokens as number)
  })
})

describe('cache TTL per model (Task C)', () => {
  it('Haiku caches for 1 hour, Sonnet for 5 minutes', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]), msg([text('모르겠음')]))
    const interp = createClaudeInterpreter(() => client)
    await interp.interpret('x', ctx)
    await interp.interpret('x', ctx, { model: 'claude-sonnet-5-5' })
    const ttl = (i: number) => (calls[i].body.system as { cache_control: { ttl: string } }[])[0].cache_control.ttl
    expect([ttl(0), ttl(1)]).toEqual(['1h', '5m'])
  })
})

describe('remembered rules (Task E)', () => {
  it('go before the sentence in the user turn, never in the cached system prompt', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]))
    const rules = ['블로그는 bookdam이야', '노트 앱은 옵시디언이야']
    await createClaudeInterpreter(() => client).interpret('블로그 서버 켜줘', {
      ...ctx,
      rules,
      google: { today: '2026-12-07 월요일' }
    })
    const content = (calls[0].body.messages as { content: string }[])[0].content
    expect(content).toBe(
      '(사용자가 기억해 달라고 한 것)\n- 블로그는 bookdam이야\n- 노트 앱은 옵시디언이야\n\n(오늘: 2026-12-07 월요일)\n블로그 서버 켜줘'
    )
    expect(JSON.stringify(calls[0].body.system)).not.toContain('bookdam')
  })

  it('no rules, no block', async () => {
    const { client, calls } = fakeClient(msg([text('모르겠음')]))
    await createClaudeInterpreter(() => client).interpret('x', { ...ctx, rules: [] })
    expect((calls[0].body.messages as { content: string }[])[0].content).toBe('x')
  })

  it('the system prompt says to follow them', () => {
    expect(systemPrompt()).toContain('(사용자가 기억해 달라고 한 것)')
  })
})

describe('Hangul names', () => {
  it('the system prompt says 하루 and Hangul-read names can be project names', () => {
    const line = systemPrompt().split('\n').find((l) => l.startsWith('10)'))
    expect(line).toBeDefined()
    expect(line).toContain('하루')
    expect(line).toContain('한글로')
  })
})

describe('delegate (stage 3.5-5)', () => {
  it('is a base tool, not strict, with task and optional folders', () => {
    const t = toolNamed(buildTools(ctx), 'delegate') as AnyTool & { strict?: boolean; input_schema: { required: string[] } }
    expect(t).toBeDefined()
    expect(t.strict).toBeUndefined()
    expect(t.input_schema.required).toEqual(['task'])
    expect(Object.keys(t.input_schema.properties ?? {})).toEqual(['task', 'folders'])
  })
  it('tool_use delegate → intent; bad input → unknown', () => {
    expect(parseResponse(msg([toolUse('delegate', { task: ' 사진들 PDF로 묶어줘 ', folders: ['하루시험', 3, ''] })]), ctx, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'delegate', task: '사진들 PDF로 묶어줘', folders: ['하루시험'] }
    })
    expect(parseResponse(msg([toolUse('delegate', { task: '다운로드 정리' })]), ctx, 'x')).toMatchObject({
      intent: { kind: 'delegate', task: '다운로드 정리', folders: [] }
    })
    expect(parseResponse(msg([toolUse('delegate', { task: '  ' })]), ctx, 'x')).toEqual({ kind: 'unknown' })
    expect(parseResponse(msg([toolUse('delegate', {})]), ctx, 'x')).toEqual({ kind: 'unknown' })
    const long = parseResponse(msg([toolUse('delegate', { task: 'x'.repeat(900), folders: Array(9).fill('a') })]), ctx, 'x')
    expect(long.kind === 'intent' && long.intent.kind === 'delegate' && [long.intent.task.length, long.intent.folders.length]).toEqual([500, 5])
  })
})

describe('integration tools (stage 3.5-8)', () => {
  const ALL_BUNDLES: Bundle[] = ['window', 'media', 'web', 'docker', 'file', 'watch', 'gcal', 'screen', 'ui']
  const spec = (name: string, label: string): IntegrationSpec =>
    ({ name, label, words: [label], readOnlyTools: [], enabled: true, kind: 'stdio', command: 'node', args: [], env: {} }) as IntegrationSpec
  const searchTool = {
    name: 'search',
    description: '페이지 찾기',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
  }
  const notion = exposeIntegration(spec('notion', '노션'), [searchTool]).exposed
  const linear = exposeIntegration(spec('linear', '리니어'), [searchTool]).exposed
  const withInt: AiContext = { ...ctx, integrations: [notion] }
  const isX = (t: { name?: string }) => typeof t.name === 'string' && t.name.startsWith('x_')

  it('integration tools sit after the bundle tools and before web search', () => {
    for (const model of [undefined, SONNET]) {
      const tools = buildTools({ ...ctx, integrations: [notion, linear] }, model, ALL_BUNDLES) as { name: string }[]
      const names = tools.map((t) => t.name)
      const firstX = names.indexOf('x_notion_search')
      expect(names.slice(firstX)).toEqual(['x_notion_search', 'x_linear_search', 'web_search'])
      const bundleNames = bundleTools(ALL_BUNDLES).map((t) => t.name)
      expect(names.slice(firstX - bundleNames.length, firstX)).toEqual(bundleNames)
    }
  })

  it('without integrations the tools are exactly what they were (cached prefix kept)', () => {
    for (const model of [undefined, SONNET]) {
      const plain = JSON.stringify(buildTools(ctx, model, ALL_BUNDLES))
      expect(JSON.stringify(buildTools({ ...ctx, integrations: [] }, model, ALL_BUNDLES))).toBe(plain)
      const carried = buildTools({ ...ctx, integrations: [notion, linear] }, model, ALL_BUNDLES)
      expect(JSON.stringify(carried.filter((t) => !isX(t)))).toBe(plain)
    }
  })

  it('the system prompt tells when to use integration tools', () => {
    expect(systemPrompt().split('\n')).toContain(
      '14) [이름]으로 시작하는 연동 도구는 사용자가 그 서비스를 말했을 때만 쓴다. 같은 일을 하는 연동 도구가 있으면 웹 검색보다 먼저 쓴다.'
    )
  })

  it('tool_use x_notion_search → integrationCall with the original tool name', () => {
    expect(parseResponse(msg([toolUse('x_notion_search', { query: '회의록' })]), withInt, 'x')).toEqual({
      kind: 'intent',
      intent: { kind: 'integrationCall', integration: 'notion', tool: 'search', args: { query: '회의록' } }
    })
  })

  it('an x_ name not offered, or input that is not an object, → unknown', () => {
    expect(parseResponse(msg([toolUse('x_linear_search', { query: 'a' })]), withInt, 'x')).toEqual({ kind: 'unknown' })
    expect(parseResponse(msg([toolUse('x_notion_search', { query: 'a' })]), ctx, 'x')).toEqual({ kind: 'unknown' })
    const arr = { type: 'tool_use', id: 't', name: 'x_notion_search', input: ['a'] }
    expect(parseResponse(msg([arr]), withInt, 'x')).toEqual({ kind: 'unknown' })
  })

  const bad = () => new Anthropic.BadRequestError(400, {}, 'tools.30.input_schema: bad', new Headers())

  it('a 400 with integration tools → sent again without them, rejectedIntegrations on success', async () => {
    const { client, calls } = fakeClient(bad(), msg([text('답이에요.')]))
    const r = await createClaudeInterpreter(() => client).interpret('노션 찾아줘', withInt)
    expect(r).toMatchObject({ kind: 'answer', rejectedIntegrations: ['notion'] })
    expect(calls).toHaveLength(2)
    expect((calls[0].body.tools as { name?: string }[]).some(isX)).toBe(true)
    expect((calls[1].body.tools as { name?: string }[]).some(isX)).toBe(false)
  })

  it('names both integrations when two were carried', async () => {
    const { client } = fakeClient(bad(), msg([text('답이에요.')]))
    const r = await createClaudeInterpreter(() => client).interpret('노션 리니어', { ...ctx, integrations: [notion, linear] })
    expect(r.rejectedIntegrations).toEqual(['notion', 'linear'])
  })

  it('a second 400 → the error, no rejectedIntegrations', async () => {
    const { client, calls } = fakeClient(bad(), bad())
    const r = await createClaudeInterpreter(() => client).interpret('노션 찾아줘', withInt)
    expect(r).toMatchObject({ kind: 'error', reason: 'failed' })
    expect(r.rejectedIntegrations).toBeUndefined()
    expect(calls).toHaveLength(2)
  })

  it('a 400 without integration tools is not retried', async () => {
    const { client, calls } = fakeClient(bad())
    const r = await createClaudeInterpreter(() => client).interpret('x', ctx)
    expect(r).toMatchObject({ kind: 'error', reason: 'failed' })
    expect(calls).toHaveLength(1)
  })

  it('other errors with integration tools are not retried', async () => {
    const { client, calls } = fakeClient(new Error('network down'))
    const r = await createClaudeInterpreter(() => client).interpret('노션', withInt)
    expect(r).toMatchObject({ kind: 'error', reason: 'failed' })
    expect(calls).toHaveLength(1)
  })
})
