import { describe, expect, it } from 'vitest'
import { judgeTool, splitWords } from '../../src/main/integrations/toolPolicy'
import type { CachedTools, IntegrationSpec } from '../../src/main/integrations/config'

type Tool = CachedTools['tools'][number]

const spec = (readOnlyTools: string[] = []): IntegrationSpec => ({
  name: 'notes',
  label: '노트',
  words: ['노트'],
  readOnlyTools,
  enabled: true,
  kind: 'stdio',
  command: 'node',
  args: [],
  env: {}
})

const tool = (name: string, hints: Partial<Pick<Tool, 'readOnlyHint' | 'destructiveHint'>> = {}): Tool => ({
  name,
  description: '',
  inputSchema: { type: 'object' },
  ...hints
})

describe('splitWords', () => {
  it('splits on _ and -, camelCase and acronyms, lower case', () => {
    expect(splitWords('API-post-search')).toEqual(['api', 'post', 'search'])
    expect(splitWords('getMessages')).toEqual(['get', 'messages'])
    expect(splitWords('send_message')).toEqual(['send', 'message'])
    expect(splitWords('listHTTPRoutes')).toEqual(['list', 'http', 'routes'])
  })

  it('splits on any other separator too (a dot or a slash)', () => {
    expect(splitWords('mail.send')).toEqual(['mail', 'send'])
    expect(splitWords('pages/create')).toEqual(['pages', 'create'])
  })
})

describe('judgeTool', () => {
  it('a block word wins over readOnlyHint', () => {
    expect(judgeTool(tool('send_message', { readOnlyHint: true }), spec())).toBe('block')
  })

  it('send, pay, purchase, buy, checkout, transfer, payment are never lifted by readOnlyTools', () => {
    expect(judgeTool(tool('send_message'), spec(['send_message']))).toBe('block')
    for (const n of ['pay_invoice', 'purchaseItem', 'buy-ticket', 'checkout', 'transferFunds', 'list_payments'])
      expect(judgeTool(tool(n, { readOnlyHint: true }), spec([n]))).toBe('block')
  })

  it('message, post, email… block unless readOnlyTools names the tool (plural s ignored)', () => {
    expect(judgeTool(tool('get_messages'), spec())).toBe('block')
    expect(judgeTool(tool('get_messages'), spec(['get_messages']))).toBe('read')
    expect(judgeTool(tool('API-post-search'), spec())).toBe('block')
    expect(judgeTool(tool('listEmails', { readOnlyHint: true }), spec())).toBe('block')
    expect(judgeTool(tool('list_orders'), spec(['list_orders']))).toBe('read')
  })

  it('words that only contain a block word are not block words', () => {
    expect(judgeTool(tool('get_postal_code', { readOnlyHint: true }), spec())).toBe('read')
    expect(judgeTool(tool('sender_info', { readOnlyHint: true }), spec())).toBe('read')
  })

  it('readOnlyHint without destructiveHint → read; readOnlyTools → read', () => {
    expect(judgeTool(tool('get_weather', { readOnlyHint: true }), spec())).toBe('read')
    expect(judgeTool(tool('search'), spec(['search']))).toBe('read')
  })

  it('anything else asks; delete words ask as a delete', () => {
    expect(judgeTool(tool('create_note'), spec())).toBe('ask')
    expect(judgeTool(tool('delete_page'), spec())).toBe('askDelete')
    expect(judgeTool(tool('archiveIssue'), spec())).toBe('askDelete')
    expect(judgeTool(tool('remove-label'), spec())).toBe('askDelete')
    expect(judgeTool(tool('get_weather', { readOnlyHint: true, destructiveHint: true }), spec())).toBe('ask')
    expect(judgeTool(tool('get_weather', { readOnlyHint: false }), spec())).toBe('ask')
  })

  it('tolerates a cached tool without a description or hints', () => {
    const bare = { name: 'create_note', inputSchema: { type: 'object' } } as unknown as Tool
    expect(judgeTool(bare, spec())).toBe('ask')
  })
})
