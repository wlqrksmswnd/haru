import type { CachedTools, IntegrationSpec } from './config'

/**
 * What Haru does with an integration's tool (design 3.4): run it (`read`), ask first (`ask`,
 * `askDelete` for a delete), or never run it (`block`: sending and paying stay with the user).
 */
export type ToolVerdict = 'read' | 'ask' | 'askDelete' | 'block'

/** Never run, whatever the config or the server says. */
const ALWAYS_BLOCKED = ['send', 'pay', 'purchase', 'buy', 'checkout', 'transfer', 'payment']
/** Never run unless `readOnlyTools` names the tool (`get_messages` only reads). */
const BLOCKED = ['post', 'publish', 'reply', 'message', 'email', 'mail', 'order']
const DELETE = ['delete', 'remove', 'archive', 'trash', 'destroy']

/**
 * A tool name's words, lower case: split at every non-alphanumeric character and at camelCase
 * and acronym boundaries (`API-post-search` → api post search, `getMessages` → get messages).
 */
export function splitWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase())
}

/** The word, or the word with a plural s. */
const has = (words: string[], list: string[]): boolean =>
  words.some((w) => list.some((b) => w === b || w === `${b}s`))

export function judgeTool(tool: CachedTools['tools'][number], spec: IntegrationSpec): ToolVerdict {
  const words = splitWords(tool.name ?? '')
  const listed = (spec.readOnlyTools ?? []).includes(tool.name)
  if (has(words, ALWAYS_BLOCKED)) return 'block'
  if (has(words, BLOCKED) && !listed) return 'block'
  if (listed) return 'read'
  if (tool.readOnlyHint === true && tool.destructiveHint !== true) return 'read'
  return has(words, DELETE) ? 'askDelete' : 'ask'
}
