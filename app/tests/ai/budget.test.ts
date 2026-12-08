import { expect, test } from 'vitest'
import { buildTools, systemPrompt } from '../../src/main/ai/claudeInterpreter'
import type { AiContext } from '../../src/main/ai/types'
import type { Bundle } from '../../src/main/ai/toolBundles'
import { exposeIntegration, type ExposedIntegration } from '../../src/main/integrations/toolExpose'
import type { IntegrationSpec } from '../../src/main/integrations/config'

/**
 * Prompt-size guard (Atticus's BUDGET idea): the system prompt plus every tool, for a large
 * setup, must stay under a fixed size. Raise the limit on purpose, not by accident.
 * Started at the size on 2026-12-06 (24,089) plus 20%. Most of it is the project descriptions,
 * repeated in each of the 9 project tools.
 */
const MAX_PROMPT_CHARS = 29_000
/**
 * Every tool bundle on at once (stage 3.5-2) plus two integrations filled to their caps
 * (stage 3.5-8: 10 tools, 6,000 characters each).
 */
const MAX_PROMPT_CHARS_ALL = 45_000
const ALL: Bundle[] = ['window', 'media', 'web', 'docker', 'file', 'watch', 'gcal', 'screen', 'ui', 'spotify']

/** An integration whose server reports more and bigger tools than the caps let through. */
function fullIntegration(name: string): ExposedIntegration {
  const spec = {
    name,
    label: name,
    words: [name],
    readOnlyTools: [],
    enabled: true,
    kind: 'stdio',
    command: 'node',
    args: [],
    env: {}
  } as IntegrationSpec
  const tools = Array.from({ length: 14 }, (_, i) => ({
    name: `tool-${i}-${'n'.repeat(60)}`,
    description: 'd'.repeat(400),
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'q'.repeat(1_400) } }
    }
  }))
  return exposeIntegration(spec, tools).exposed
}

function bigContext(withIntegrations = false): AiContext {
  const projects = Array.from({ length: 30 }, (_, i) => `project-${i + 1}`)
  return {
    apps: Array.from({ length: 60 }, (_, i) => `App Number ${i + 1}`),
    projects,
    descriptions: Object.fromEntries(
      projects.map((p) => [p, '친구들과 되는 시간을 칠하는 일정 조율 웹앱 같은 한 줄 설명'])
    ),
    google: { today: '2026-12-07 월요일' },
    ...(withIntegrations ? { integrations: [fullIntegration('aaa'), fullIntegration('bbb')] } : {})
  }
}

test('system prompt and tools for 30 described projects, 60 apps and Google stay small', () => {
  const size = systemPrompt().length + JSON.stringify(buildTools(bigContext())).length
  expect(size).toBeLessThanOrEqual(MAX_PROMPT_CHARS)
})

test('with every bundle and two full integrations on, the prompt stays under the larger limit', () => {
  const size = systemPrompt().length + JSON.stringify(buildTools(bigContext(true), undefined, ALL)).length
  expect(size).toBeLessThanOrEqual(MAX_PROMPT_CHARS_ALL)
})

test('strict tools stay within 24 optional parameters with every tool on', () => {
  type T = {
    strict?: boolean
    input_schema?: { properties?: Record<string, unknown>; required?: string[] }
  }
  const optional = (buildTools(bigContext(true), undefined, ALL) as T[])
    .filter((t) => t.strict)
    .reduce((n, t) => {
      const req = t.input_schema?.required ?? []
      return n + Object.keys(t.input_schema?.properties ?? {}).filter((p) => !req.includes(p)).length
    }, 0)
  expect(optional).toBeLessThanOrEqual(24)
})

// PC eval 2026-12-07: "레디스 좀 꺼 줘 도커에 있는 거" sent 21 strict tools and the API refused
// the whole request ("Too many strict tools (21). The maximum … is 20").
test('at most 20 strict tools with every tool on', () => {
  const strict = (buildTools(bigContext(true), undefined, ALL) as { strict?: boolean }[]).filter((t) => t.strict)
  expect(strict.length).toBeLessThanOrEqual(20)
})

test('integration tools are never strict, so they do not count against the strict limits', () => {
  const tools = buildTools(bigContext(true), undefined, ALL) as { name?: string; strict?: boolean }[]
  const x = tools.filter((t) => t.name?.startsWith('x_'))
  expect(x.length).toBeGreaterThan(0)
  expect(x.filter((t) => t.strict)).toEqual([])
})
