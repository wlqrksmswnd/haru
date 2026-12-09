import { describe, expect, it } from 'vitest'
import { parseIntegrations, usesKey, withKey } from '../../src/main/integrations/config'

const notion = {
  name: 'notion',
  label: '노션',
  words: ['노션', 'notion'],
  command: 'npx',
  args: ['-y', '@notionhq/notion-mcp-server'],
  env: { NOTION_TOKEN: '{key}' },
  readOnlyTools: ['search', 'fetch']
}
const linear = {
  name: 'linear',
  label: '리니어',
  words: ['리니어', '이슈'],
  url: 'https://mcp.linear.app/mcp',
  headers: { Authorization: 'Bearer {key}' }
}

describe('parseIntegrations', () => {
  it('reads the notion and linear examples', () => {
    const { specs, problems } = parseIntegrations([notion, linear])
    expect(problems).toEqual([])
    expect(specs).toHaveLength(2)
    expect(specs[0]).toMatchObject({ kind: 'stdio', name: 'notion', command: 'npx', enabled: true })
    expect(specs[1]).toMatchObject({ kind: 'http', name: 'linear', url: 'https://mcp.linear.app/mcp' })
  })

  it('defaults label, args, env, readOnlyTools and enabled', () => {
    const { specs } = parseIntegrations([{ name: 'a', words: ['x'], command: 'c' }])
    expect(specs[0]).toEqual({
      name: 'a',
      label: 'a',
      words: ['x'],
      readOnlyTools: [],
      enabled: true,
      kind: 'stdio',
      command: 'c',
      args: [],
      env: {}
    })
  })

  it('drops bad entries with a reason', () => {
    const { specs, problems } = parseIntegrations([
      { ...notion, name: 'Notion!' },
      { ...notion, name: 'nowords', words: [] },
      { ...notion, name: 'both', url: 'https://x' },
      { name: 'neither', words: ['x'] },
      { ...notion, name: 'inargs', args: ['--token', '{key}'] },
      { ...linear, name: 'inurl', url: 'https://x/?k={key}' },
      notion,
      notion,
      { words: ['x'], command: 'c' },
      'junk'
    ])
    expect(specs.map((s) => s.name)).toEqual(['notion'])
    expect(problems.map((p) => p.name)).toEqual([
      'Notion!',
      'nowords',
      'both',
      'neither',
      'inargs',
      'inurl',
      'notion',
      '(이름 없음)',
      '(이름 없음)'
    ])
    expect(problems[4]!.reason).toBe('키는 env나 headers에만 적어 주세요')
    expect(problems.every((p) => p.reason !== '')).toBe(true)
  })

  it('returns nothing for a non-array', () => {
    expect(parseIntegrations(undefined)).toEqual({ specs: [], problems: [] })
  })
})

describe('withKey', () => {
  const [n, l] = parseIntegrations([notion, linear]).specs as [
    ReturnType<typeof parseIntegrations>['specs'][number],
    ReturnType<typeof parseIntegrations>['specs'][number]
  ]

  it('fills {key} in env and headers only', () => {
    const a = withKey(n, 'sk-test-SECRET')
    expect(a && a.kind === 'stdio' && a.env.NOTION_TOKEN).toBe('sk-test-SECRET')
    const b = withKey(l, 'sk-test-SECRET')
    expect(b && b.kind === 'http' && b.headers.Authorization).toBe('Bearer sk-test-SECRET')
  })

  it('is null when a key is needed but missing', () => {
    expect(usesKey(n)).toBe(true)
    expect(withKey(n, null)).toBeNull()
  })

  it('leaves keyless integrations alone', () => {
    const k = parseIntegrations([{ name: 'k', words: ['k'], command: 'c' }]).specs[0]!
    expect(usesKey(k)).toBe(false)
    expect(withKey(k, null)).toBe(k)
  })
})
