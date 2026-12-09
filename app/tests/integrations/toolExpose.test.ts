import { describe, expect, it } from 'vitest'
import {
  MAX_DESC,
  MAX_INTEGRATION_CHARS,
  MAX_TOOLS,
  apiToolName,
  exposeIntegration,
  integrationsFor,
  type ExposedIntegration
} from '../../src/main/integrations/toolExpose'
import type { CachedTools, IntegrationSpec } from '../../src/main/integrations/config'

type Tool = CachedTools['tools'][number]

function spec(name: string, label: string, words: string[], extra: Partial<IntegrationSpec> = {}): IntegrationSpec {
  return {
    name,
    label,
    words,
    readOnlyTools: [],
    enabled: true,
    kind: 'stdio',
    command: 'node',
    args: [],
    env: {},
    ...extra
  } as IntegrationSpec
}

const small = (name: string): Tool => ({
  name,
  description: `${name} 도구`,
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
})

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

describe('apiToolName', () => {
  it('prefixes x_<name>_ and replaces characters the API refuses', () => {
    expect(apiToolName('notion', 'API-post-search')).toBe('x_notion_API-post-search')
    expect(apiToolName('notion', 'pages.get/one')).toBe('x_notion_pages_get_one')
  })

  it('cuts names over 64 characters to 55 + _ + an 8-character hash', () => {
    const long = 'a'.repeat(80)
    const name = apiToolName('notion', long)
    expect(name).toHaveLength(64)
    expect(name).toMatch(NAME_RE)
    expect(name.slice(0, 55)).toBe(`x_notion_${long}`.slice(0, 55))
    expect(name[55]).toBe('_')
    expect(name.slice(56)).toMatch(/^[0-9a-f]{8}$/)
    // stable, and different for a different long name
    expect(apiToolName('notion', long)).toBe(name)
    expect(apiToolName('notion', `${'a'.repeat(79)}b`)).not.toBe(name)
  })

  it('keeps a name of exactly 64 characters as it is', () => {
    const tool = 'b'.repeat(64 - 'x_notion_'.length)
    expect(apiToolName('notion', tool)).toBe(`x_notion_${tool}`)
  })
})

describe('exposeIntegration', () => {
  const notion = spec('notion', '노션', ['노션'])

  it('keeps the first 10 of 12 tools', () => {
    const tools = Array.from({ length: 12 }, (_, i) => small(`tool${i}`))
    const { exposed, dropped } = exposeIntegration(notion, tools)
    expect(exposed.tools).toHaveLength(MAX_TOOLS)
    expect(exposed.tools.map((t) => t.name)).toEqual(
      Array.from({ length: 10 }, (_, i) => `x_notion_tool${i}`)
    )
    expect(dropped.map((d) => d.tool)).toEqual(['tool10', 'tool11'])
  })

  it('drops a tool whose schema JSON is over 1,500 characters', () => {
    const big: Tool = {
      name: 'big',
      description: 'big',
      inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'x'.repeat(2000) } } }
    }
    const { exposed, dropped } = exposeIntegration(notion, [small('search'), big])
    expect(exposed.tools.map((t) => t.name)).toEqual(['x_notion_search'])
    expect(dropped).toEqual([{ tool: 'big', reason: expect.any(String) }])
  })

  it('drops a tool whose schema is not an object at the top', () => {
    const arr: Tool = { name: 'list', description: '', inputSchema: { type: 'array', items: {} } }
    const { exposed, dropped } = exposeIntegration(notion, [arr, small('search')])
    expect(exposed.tools.map((t) => t.name)).toEqual(['x_notion_search'])
    expect(dropped.map((d) => d.tool)).toEqual(['list'])
  })

  it('removes $schema, prefixes the label, cuts the description, is not strict', () => {
    const t: Tool = {
      name: 'API-post-search',
      description: 'd'.repeat(500),
      inputSchema: { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: {} }
    }
    const { exposed } = exposeIntegration(notion, [t])
    const out = exposed.tools[0]
    expect(out.name).toBe('x_notion_API-post-search')
    expect(out.description).toBe(`[노션] ${'d'.repeat(MAX_DESC)}`)
    expect(out.input_schema).toEqual({ type: 'object', properties: {} })
    expect('strict' in out).toBe(false)
    expect(exposed.names).toEqual({ 'x_notion_API-post-search': 'API-post-search' })
    expect(exposed).toMatchObject({ name: 'notion', label: '노션' })
  })

  it('takes only the tools on the allow list', () => {
    const s = spec('notion', '노션', ['노션'], { tools: ['fetch', 'search'] })
    const { exposed } = exposeIntegration(s, [small('create'), small('search'), small('fetch')])
    expect(Object.values(exposed.names).sort()).toEqual(['fetch', 'search'])
  })

  it('drops later tools once the integration is over 6,000 characters', () => {
    const fat = (name: string): Tool => ({
      name,
      description: 'd'.repeat(300),
      inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'x'.repeat(1300) } } }
    })
    const tools = Array.from({ length: 8 }, (_, i) => fat(`t${i}`))
    const { exposed, dropped } = exposeIntegration(notion, tools)
    const size = exposed.tools.reduce((n, t) => n + JSON.stringify(t).length, 0)
    expect(size).toBeLessThanOrEqual(MAX_INTEGRATION_CHARS)
    expect(exposed.tools.length).toBeGreaterThan(0)
    expect(exposed.tools.length + dropped.length).toBe(8)
    expect(dropped[0].tool).toBe(`t${exposed.tools.length}`)
  })

  it('drops a second tool that would get the same API name', () => {
    const { exposed, dropped } = exposeIntegration(notion, [small('a.b'), small('a_b')])
    expect(exposed.names).toEqual({ x_notion_a_b: 'a.b' })
    expect(dropped.map((d) => d.tool)).toEqual(['a_b'])
  })
})

describe('integrationsFor', () => {
  const specs = [
    spec('notion', '노션', ['노션', '회의록']),
    spec('linear', '리니어', ['리니어', '이슈']),
    spec('github', 'GitHub', ['깃허브'])
  ]
  const all: ExposedIntegration[] = specs.map((s) => exposeIntegration(s, [small('search')]).exposed)

  it('offers only the integration the sentence names', () => {
    expect(integrationsFor('노션에서 회의록 찾아줘', all, specs).map((i) => i.name)).toEqual(['notion'])
  })

  it('offers nothing for a sentence without their words', () => {
    expect(integrationsFor('크롬 켜줘', all, specs)).toEqual([])
  })

  it('matches the label too, case aside', () => {
    expect(integrationsFor('github에서 이것 좀', all, specs).map((i) => i.name)).toEqual(['github'])
  })

  it('takes at most two, in config order', () => {
    const r = integrationsFor('깃허브 이슈를 노션에 적어줘', all, specs)
    expect(r.map((i) => i.name)).toEqual(['notion', 'linear'])
  })

  it('skips integrations that have no cached tools', () => {
    expect(integrationsFor('노션 열어줘', all.slice(1), specs)).toEqual([])
  })
})
