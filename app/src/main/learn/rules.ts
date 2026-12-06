import { matchIntent } from '../commands/matcher'
import { normalizePhrase, stripParticles } from './phrases'
import type { JsonStore, Memory } from '../store/jsonStore'

/**
 * "기억해: 블로그는 bookdam이야": things the user tells Haru to keep in mind, sent to the AI with
 * each sentence it reads (Atticus's remember_rule / relevant_rules). The user's own words, so they
 * may go to the AI; never paths or mail. Kept in memory.json (`rules`), newest last.
 */
export type RuleEntry = { text: string; at: number }

export const MAX_RULES = 100
/** While all rules together are shorter than this, every one is sent. */
export const RULES_ALL_UNDER = 4_000
/** Otherwise only this many, those sharing the most words with the sentence. */
export const MAX_RELEVANT = 15
/** Fewer letters than this (spaces aside) is too little to be a rule. */
const MIN_LETTERS = 5
/** Talking to oneself: "…겠다", "…네", "…구나". */
const MONOLOGUE = /(겠다|겠네|네|구나|군)$/

const clean = (text: string): string =>
  text
    .trim()
    .replace(/[.!?~]+$/, '')
    .trim()
    .replace(/\s+/g, ' ')

/** Why this is not kept, or null when it is fine to remember. */
export function ruleProblem(text: string): 'short' | 'command' | 'monologue' | null {
  const t = clean(text)
  if (matchIntent(t)) return 'command'
  if (t.replace(/\s/g, '').length < MIN_LETTERS) return 'short'
  if (MONOLOGUE.test(t)) return 'monologue'
  return null
}

/** Words for overlap: particles and endings dropped, one-letter words left out. */
function words(text: string): Set<string> {
  return new Set(
    stripParticles(normalizePhrase(text).toLowerCase())
      .split(' ')
      .filter((w) => w.length >= 2)
  )
}

/** The rules worth sending with `text`: all while short, else up to 15 sharing its words. */
export function relevantRules(text: string, rules: readonly string[]): string[] {
  if (rules.join('\n').length < RULES_ALL_UNDER) return [...rules]
  const said = words(text)
  return rules
    .map((r, i) => ({ r, i, n: [...words(r)].filter((w) => said.has(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, MAX_RELEVANT)
    .map((x) => x.r)
}

export class RuleBook {
  constructor(
    private readonly memory: JsonStore<Memory>,
    private readonly now: () => number = Date.now
  ) {}

  /** Newest first, as shown on the card ("1번" is the newest). */
  list(): string[] {
    return [...(this.memory.get().rules ?? [])].reverse().map((r) => r.text)
  }

  /** Saves the rule (moved to the front if already there); null when it is not kept. */
  add(text: string): string | null {
    const t = clean(text)
    if (ruleProblem(t)) return null
    const at = this.now()
    this.memory.update((m) => {
      const rules = (m.rules ?? []).filter((r) => r.text !== t)
      rules.push({ text: t, at })
      m.rules = rules.slice(-MAX_RULES)
    })
    return t
  }

  /** Forgets the index-th rule as listed (0 = newest); the text, or null if there is none. */
  removeAt(index: number): string | null {
    const text = this.list()[index]
    if (text === undefined) return null
    this.drop(text)
    return text
  }

  /** Forgets the newest rule containing these words; the text, or null if none does. */
  removeText(part: string): string | null {
    const p = clean(part).toLowerCase()
    if (p === '') return null
    const text = this.list().find((r) => r.toLowerCase().includes(p))
    if (text === undefined) return null
    this.drop(text)
    return text
  }

  private drop(text: string): void {
    this.memory.update((m) => {
      m.rules = (m.rules ?? []).filter((r) => r.text !== text)
    })
  }
}
