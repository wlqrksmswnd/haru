import { createHash } from 'node:crypto'
import type Anthropic from '@anthropic-ai/sdk'
import type { CachedTools, IntegrationSpec } from './config'

/** Size caps per integration (design 3.3): they are what makes the budget test meaningful. */
export const MAX_TOOLS = 10
export const MAX_DESC = 300
export const MAX_SCHEMA = 1_500
export const MAX_INTEGRATION_CHARS = 6_000
export const MAX_INTEGRATIONS_PER_REQUEST = 2

const API_NAME_MAX = 64
const HASH_CHARS = 8

/** One integration's tools as the AI request carries them. `names`: API name → the server's tool name. */
export type ExposedIntegration = {
  name: string
  label: string
  tools: Anthropic.Messages.Tool[]
  names: Record<string, string>
}

/** `x_<name>_<tool>` within the API's `^[a-zA-Z0-9_-]{1,64}$`; a long one ends in a hash of the tool name. */
export function apiToolName(integration: string, tool: string): string {
  const full = `x_${integration}_${tool.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  if (full.length <= API_NAME_MAX) return full
  const hash = createHash('sha1').update(tool).digest('hex').slice(0, HASH_CHARS)
  return `${full.slice(0, API_NAME_MAX - HASH_CHARS - 1)}_${hash}`
}

/**
 * The cached tools cut to the caps: the allow list (`spec.tools`), the first MAX_TOOLS, each
 * description cut and labelled, `$schema` removed, and tools whose schema the API would not take
 * (not an object at the top, or too big) or that do not fit the integration's total left out.
 * Not strict: the strict tool slots are taken by Haru's own tools.
 */
export function exposeIntegration(
  spec: IntegrationSpec,
  tools: CachedTools['tools']
): { exposed: ExposedIntegration; dropped: { tool: string; reason: string }[] } {
  const dropped: { tool: string; reason: string }[] = []
  const allowed = spec.tools ? tools.filter((t) => spec.tools!.includes(t.name)) : tools
  for (const t of allowed.slice(MAX_TOOLS)) dropped.push({ tool: t.name, reason: `도구는 ${MAX_TOOLS}개까지만 실어요` })

  const exposed: ExposedIntegration = { name: spec.name, label: spec.label, tools: [], names: {} }
  let total = 0
  for (const t of allowed.slice(0, MAX_TOOLS)) {
    const { $schema: _ignored, ...schema } = t.inputSchema
    if (schema.type !== 'object') {
      dropped.push({ tool: t.name, reason: '입력 모양이 object가 아니에요' })
      continue
    }
    if (JSON.stringify(schema).length > MAX_SCHEMA) {
      dropped.push({ tool: t.name, reason: `입력 모양이 ${MAX_SCHEMA}자를 넘어요` })
      continue
    }
    const name = apiToolName(spec.name, t.name)
    if (name in exposed.names) {
      dropped.push({ tool: t.name, reason: `${exposed.names[name]}와(과) 이름이 겹쳐요` })
      continue
    }
    const tool: Anthropic.Messages.Tool = {
      name,
      description: `[${spec.label}] ${(t.description ?? '').slice(0, MAX_DESC)}`,
      input_schema: schema as Anthropic.Messages.Tool.InputSchema
    }
    const size = JSON.stringify(tool).length
    if (total + size > MAX_INTEGRATION_CHARS) {
      dropped.push({ tool: t.name, reason: `도구 합이 ${MAX_INTEGRATION_CHARS}자를 넘어요` })
      continue
    }
    total += size
    exposed.tools.push(tool)
    exposed.names[name] = t.name
  }
  return { exposed, dropped }
}

/**
 * The integrations a sentence is about (one of its words or its label in it), in config order,
 * at most MAX_INTEGRATIONS_PER_REQUEST. Like `bundlesFor`: no words, no tools in the request.
 */
export function integrationsFor(
  text: string,
  all: ExposedIntegration[],
  specs: IntegrationSpec[]
): ExposedIntegration[] {
  const said = text.toLowerCase()
  const out: ExposedIntegration[] = []
  for (const spec of specs) {
    if (out.length >= MAX_INTEGRATIONS_PER_REQUEST) break
    const named = [...spec.words, spec.label].some((w) => w.trim() !== '' && said.includes(w.toLowerCase()))
    if (!named) continue
    const exposed = all.find((e) => e.name === spec.name)
    if (exposed && exposed.tools.length > 0) out.push(exposed)
  }
  return out
}
