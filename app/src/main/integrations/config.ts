/** A tool a server reported, cached in memory.json so the AI request can carry it before the server is up. */
export type CachedTools = {
  fetchedAt: number
  tools: {
    name: string
    description: string
    inputSchema: Record<string, unknown>
    readOnlyHint?: boolean
    destructiveHint?: boolean
  }[]
}

export type IntegrationSpec = {
  name: string
  label: string
  words: string[]
  tools?: string[]
  readOnlyTools: string[]
  enabled: boolean
} & (
  | { kind: 'stdio'; command: string; args: string[]; env: Record<string, string>; cwd?: string }
  | { kind: 'http'; url: string; headers: Record<string, string> }
)

export type IntegrationProblem = { name: string; reason: string }

const NAME_RE = /^[a-z0-9-]{1,20}$/
const KEY_TOKEN = '{key}'
const NO_NAME = '(이름 없음)'
export const KEY_IN_ARGS = '키는 env나 headers에만 적어 주세요'

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const strList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null

const strMap = (v: unknown): Record<string, string> | null => {
  if (!isObj(v)) return null
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string') return null
    out[k] = val
  }
  return out
}

/** Reads config.json's `integrations`: bad entries are left out with the reason (shown in the tray). */
export function parseIntegrations(raw: unknown): {
  specs: IntegrationSpec[]
  problems: IntegrationProblem[]
} {
  const specs: IntegrationSpec[] = []
  const problems: IntegrationProblem[] = []
  if (!Array.isArray(raw)) return { specs, problems }
  const seen = new Set<string>()

  for (const item of raw) {
    const bad = (name: string, reason: string): void => {
      problems.push({ name, reason })
    }
    if (!isObj(item)) {
      bad(NO_NAME, '연동 항목이 객체가 아니에요')
      continue
    }
    const name = typeof item.name === 'string' && item.name !== '' ? item.name : NO_NAME
    if (typeof item.name !== 'string' || !NAME_RE.test(item.name)) {
      bad(name, '이름은 영문 소문자·숫자·-로 1~20자여야 해요')
      continue
    }
    if (seen.has(name)) {
      bad(name, '같은 이름이 이미 있어요')
      continue
    }
    const words = strList(item.words)?.filter((w) => w.trim() !== '') ?? []
    if (words.length === 0) {
      bad(name, '부르는 낱말(words)이 하나 이상 있어야 해요')
      continue
    }
    const hasCommand = item.command !== undefined && item.command !== ''
    const hasUrl = item.url !== undefined && item.url !== ''
    if (hasCommand === hasUrl) {
      bad(name, hasCommand ? 'command와 url을 같이 적을 수 없어요' : 'command나 url 중 하나가 필요해요')
      continue
    }
    const args = item.args === undefined ? [] : strList(item.args)
    const env = item.env === undefined ? {} : strMap(item.env)
    const headers = item.headers === undefined ? {} : strMap(item.headers)
    const readOnlyTools = item.readOnlyTools === undefined ? [] : strList(item.readOnlyTools)
    const tools = item.tools === undefined ? undefined : strList(item.tools)
    if (!args || !env || !headers || !readOnlyTools || tools === null) {
      bad(name, 'args·env·headers·tools·readOnlyTools 모양이 맞지 않아요')
      continue
    }
    if (hasCommand && typeof item.command !== 'string') {
      bad(name, 'command는 글이어야 해요')
      continue
    }
    if (hasUrl && typeof item.url !== 'string') {
      bad(name, 'url은 글이어야 해요')
      continue
    }
    if (args.some((a) => a.includes(KEY_TOKEN)) || (hasUrl && (item.url as string).includes(KEY_TOKEN))) {
      bad(name, KEY_IN_ARGS)
      continue
    }

    const base = {
      name,
      label: typeof item.label === 'string' && item.label !== '' ? item.label : name,
      words,
      ...(tools ? { tools } : {}),
      readOnlyTools,
      enabled: item.enabled !== false
    }
    if (hasCommand) {
      const cwd = typeof item.cwd === 'string' && item.cwd !== '' ? item.cwd : undefined
      specs.push({
        ...base,
        kind: 'stdio',
        command: item.command as string,
        args,
        env,
        ...(cwd ? { cwd } : {})
      })
    } else {
      specs.push({ ...base, kind: 'http', url: item.url as string, headers })
    }
    seen.add(name)
  }
  return { specs, problems }
}

const values = (spec: IntegrationSpec): string[] =>
  Object.values(spec.kind === 'stdio' ? spec.env : spec.headers)

/** Whether the integration needs a key (`{key}` in an env or header value). */
export const usesKey = (spec: IntegrationSpec): boolean => values(spec).some((v) => v.includes(KEY_TOKEN))

/** A copy with `{key}` replaced in env/headers values only; null when a key is needed but missing. */
export function withKey(spec: IntegrationSpec, key: string | null): IntegrationSpec | null {
  if (!usesKey(spec)) return spec
  if (key === null || key === '') return null
  const fill = (m: Record<string, string>): Record<string, string> =>
    Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.split(KEY_TOKEN).join(key)]))
  return spec.kind === 'stdio'
    ? { ...spec, env: fill(spec.env) }
    : { ...spec, headers: fill(spec.headers) }
}
