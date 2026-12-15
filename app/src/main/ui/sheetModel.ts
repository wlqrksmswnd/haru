import { CONFIRM_TTL_MS, type ActionId, type Presentation, type Tone } from '../commands/types'

/** A conversation ends ten minutes after its last word (the same as a brain session, stage 3.6). */
export const SESSION_MS = 600_000
/** About two lines on a card; anything longer is read in the sheet. */
export const SHORT_MAX = 44

export type CardP = Extract<Presentation, { kind: 'card' }>
export type LogP = Extract<Presentation, { kind: 'log' }>
export type SheetItem = { id: number } & (
  | { type: 'me'; text: string }
  /** A short result: one line. `action`: what a click on its button sends. */
  | { type: 'line'; text: string; tone?: Tone; action?: ActionId }
  | { type: 'answer'; text: string; tone?: Tone; action?: ActionId }
  /** waitingUntil: when its question stops taking an answer; null when it waits for none. */
  | { type: 'card'; card: CardP; waitingUntil: number | null }
  | { type: 'log'; log: LogP }
)
type Stored = SheetItem & { live: boolean }

const length = (s: string): number => Array.from(s).length
const has = (p: CardP, re: RegExp): boolean => (p.actions ?? []).some((a) => re.test(a.id))

/** A card that asks: yes/no. */
export function isConfirm(p: Presentation): boolean {
  return p.kind === 'card' && has(p, /^yes$/)
}
/** A card the orchestrator waits on: yes/no or one of several. */
export function isWaiting(p: Presentation): p is CardP {
  return p.kind === 'card' && has(p, /^(yes$|pick:)/)
}

/** More than two lines to read, or something to pick: the sheet. The rest fits on a small card. */
export function isSheetWorthy(p: Presentation): boolean {
  switch (p.kind) {
    case 'log':
      return true
    case 'progress':
      return false
    case 'bubble':
      return p.text.includes('\n') || length(p.text) > SHORT_MAX
    case 'card':
      return (
        has(p, /^(pick|open|reveal):/) ||
        p.rows.length >= 3 ||
        p.rows.some((r) => r.value.includes('\n') || length(r.value) > SHORT_MAX)
      )
  }
}

/**
 * Buttons that act on whatever the orchestrator holds right now (its pending card, its last
 * answer). On an older card they would act on something newer: a stale "예" must never confirm it.
 */
export const BOUND = /^(yes|no|forget|copy)$|^(pick|open|reveal):/

/** What the sheet holds: this conversation, oldest first. In memory only, never written anywhere. */
export class SheetModel {
  private list: Stored[] = []
  private nextId = 1
  private lastAt = 0

  constructor(private readonly now: () => number) {}

  /** `before`: it led to what was added last (a command that ran before its sentence was ready). */
  me(text: string, opts: { before?: boolean } = {}): void {
    this.push({ type: 'me', text })
    if (opts.before && this.list.length > 1) this.list.splice(-2, 0, this.list.pop() as Stored)
  }

  /**
   * For a card that stood elsewhere before: `leftMs`, how long its question still takes an answer;
   * `live: false`, its buttons belong to an answer that is gone.
   */
  add(p: Presentation, opts: { leftMs?: number; live?: boolean } = {}): void {
    switch (p.kind) {
      case 'progress':
        return
      case 'bubble':
        return this.push({
          type: isSheetWorthy(p) ? 'answer' : 'line',
          text: p.text,
          ...(p.tone ? { tone: p.tone } : {}),
          ...(p.onClick ? { action: p.onClick } : {})
        })
      case 'log':
        this.list = this.list.filter((i) => i.type !== 'log' || i.log.title !== p.title)
        return this.push({ type: 'log', log: p })
      case 'card': {
        const left = isWaiting(p) ? (opts.leftMs ?? CONFIRM_TTL_MS) : null
        const over = opts.live === false || (left !== null && left <= 0)
        return this.push({ type: 'card', card: p, waitingUntil: left === null || over ? null : this.now() + left }, !over)
      }
    }
  }

  items(): readonly SheetItem[] {
    return this.list.map(({ live, ...i }) => {
      if (live || i.type !== 'card' || !i.card.actions) return i
      return { ...i, card: { ...i.card, actions: i.card.actions.filter((a) => !BOUND.test(a.id)) } }
    })
  }

  clear(): void {
    this.list = []
  }

  /** Starts over when the conversation is long over; true when it did. */
  clearIfStale(): boolean {
    if (this.list.length === 0 || this.now() - this.lastAt < SESSION_MS) return false
    this.clear()
    return true
  }

  /** Something else is shown, or a button was pressed: no card here waits any more. */
  resolveWaiting(): void {
    for (const i of this.list) this.settle(i)
  }

  /** The time of a question is up; true when something changed. */
  expire(): boolean {
    const over = this.list.filter((i) => i.type === 'card' && i.waitingUntil !== null && i.waitingUntil <= this.now())
    over.forEach((i) => this.settle(i))
    return over.length > 0
  }

  /** The cards still waiting, for the card stack when the sheet closes. They no longer wait here. */
  takeWaiting(): { card: CardP; leftMs: number }[] {
    const out: { card: CardP; leftMs: number }[] = []
    for (const i of this.list) {
      if (i.type !== 'card' || i.waitingUntil === null) continue
      const leftMs = i.waitingUntil - this.now()
      if (leftMs > 0) out.push({ card: i.card, leftMs })
      this.settle(i)
    }
    return out
  }

  /** The newest answer, or the newest code block in one; null when there is none. */
  copyText(which: 'answer' | 'code'): string | null {
    const answers = this.list.map(answerText).filter((t): t is string => t !== null)
    if (which === 'answer') return answers.at(-1) ?? null
    for (const text of answers.reverse()) {
      const block = [...text.matchAll(/```[^\n]*\n([\s\S]*?)(?:\n```|$)/g)].at(-1)
      if (block) return block[1]
    }
    return null
  }

  private settle(i: Stored): void {
    i.live = false
    if (i.type === 'card') i.waitingUntil = null
  }

  private push(i: DistributiveOmit<SheetItem, 'id'>, live = true): void {
    this.list.push({ ...i, id: this.nextId++, live } as Stored)
    this.lastAt = this.now()
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** What "복사해줘" takes of an item: an answer's text or an answer card's rows. */
function answerText(i: SheetItem): string | null {
  if (i.type === 'answer') return i.text
  if (i.type !== 'card' || isConfirm(i.card)) return null
  return i.card.rows.map((r) => [r.label, r.value].filter(Boolean).join(' ')).join('\n')
}
