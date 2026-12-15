import {
  CONFIRM_TTL_MS,
  isActionId,
  type ActionId,
  type CardRow,
  type Presentation,
  type ProgressP,
  type Tone
} from '../commands/types'
import { BOUND, isConfirm, isSheetWorthy, isWaiting, type CardP } from './sheetModel'

/** A notice nobody asked for stays this long unless it says otherwise. */
export const NOTICE_MS = 10_000
export const MAX_CARDS = 5
/** Rows a card shows; more of them are read in the sheet. */
const CARD_ROWS = 2

export type CardAction = ActionId | `expand:${number}` | `dismiss:${number}`
export const isCardAction = (v: unknown): v is CardAction =>
  isActionId(v) || (typeof v === 'string' && /^(expand|dismiss):\d+$/.test(v))

export type StackCard = {
  n: number
  kind: 'confirm' | 'progress' | 'notice' | 'result' | 'collapsed'
  title: string
  detail?: string
  rows?: CardRow[]
  /** What the user said to get it. */
  heard?: string
  tone?: Tone
  actions: { id: CardAction; label: string }[]
  expiresAt: number | null
}
type Stored = StackCard & {
  progressId?: string
  full?: Presentation
  live: boolean
  addedAt: number
  /** When the question inside stops taking an answer (also behind a collapsed card). */
  deadline: number | null
}

const ORDER: StackCard['kind'][] = ['confirm', 'progress', 'notice', 'collapsed', 'result']
const rank = (c: StackCard): number => (c.kind === 'collapsed' ? ORDER.indexOf('notice') : ORDER.indexOf(c.kind))

/** The small cards at the top of the screen: what waits, what runs, what came in, what was done. */
export class CardStack {
  private list: Stored[] = []
  private nextN = 1
  private hoverAt: number | null = null

  constructor(
    private readonly now: () => number,
    private readonly resultMs: () => number
  ) {}

  /** A card the orchestrator waits on. Several to pick from are picked in the sheet. */
  confirm(card: CardP, leftMs: number, heard?: string): void {
    const n = this.nextN++
    const open = { id: `expand:${n}` as const, label: '보기' }
    const answers = isConfirm(card) ? (card.actions ?? []).filter((a) => !/^(pick|open|reveal):/.test(a.id)) : []
    const at = this.now() + leftMs
    this.list.push({
      ...face(card),
      n,
      kind: 'confirm',
      ...(heard ? { heard } : {}),
      actions: !isConfirm(card) || isSheetWorthy(card) ? [open, ...answers] : answers,
      expiresAt: at,
      deadline: at,
      full: card,
      live: true,
      addedAt: this.now()
    })
  }

  progress(p: ProgressP): void {
    const old = this.list.find((c) => c.progressId === p.id)
    if (p.done) {
      this.list = this.list.filter((c) => c !== old)
      return
    }
    const card: Stored = {
      n: old?.n ?? this.nextN++,
      kind: 'progress',
      title: p.title,
      ...(p.detail ? { detail: p.detail } : {}),
      actions: p.cancel ? [{ id: p.cancel, label: '취소' }] : [],
      expiresAt: null,
      deadline: null,
      live: true,
      addedAt: this.now(),
      progressId: p.id
    }
    if (old) this.list[this.list.indexOf(old)] = card
    else this.list.push(card)
  }

  notice(p: Presentation): void {
    if (p.kind === 'card' && p.keep) return void this.push(p, 'notice', null)
    const hold = p.kind === 'bubble' || p.kind === 'card' ? p.holdMs : undefined
    this.push(p, 'notice', hold ?? NOTICE_MS)
  }

  /** Returns its number. */
  result(p: Presentation, heard?: string): number {
    const pressable = (p.kind === 'card' && (p.actions?.length ?? 0) > 0) || (p.kind === 'bubble' && p.onClick !== undefined)
    return this.push(p, 'result', pressable ? Math.max(this.resultMs(), NOTICE_MS) : this.resultMs(), heard)
  }

  /** What the user said to get a card, when it comes after the card. */
  say(n: number, heard: string): void {
    const c = this.list.find((x) => x.n === n)
    if (c) c.heard = heard
  }

  /** Something long that came unasked: only its title, the rest opens in the sheet. Returns its number. */
  collapsed(title: string, full: Presentation, live = true): number {
    const n = this.nextN++
    const tone = toneOf(full)
    this.list.push({
      n,
      kind: 'collapsed',
      title,
      ...(tone ? { tone } : {}),
      actions: [{ id: `expand:${n}`, label: '보기' }],
      expiresAt: null,
      deadline: isWaiting(full) ? this.now() + CONFIRM_TTL_MS : null,
      full,
      live,
      addedAt: this.now()
    })
    return n
  }

  /** What is behind a card with "보기": how long its question still waits, and whether its buttons still mean it. */
  full(n: number): { p: Presentation; leftMs: number | null; live: boolean } | null {
    const c = this.list.find((x) => x.n === n)
    if (!c?.full) return null
    return { p: c.full, leftMs: c.deadline === null ? null : Math.max(0, c.deadline - this.now()), live: c.live }
  }

  remove(n: number): void {
    this.list = this.list.filter((c) => c.n !== n)
  }

  /** The cards that go by themselves anyway. */
  dropShort(): void {
    this.list = this.list.filter((c) => c.expiresAt === null || c.kind === 'confirm')
  }

  /** The orchestrator moved on: nothing here waits any more, and buttons of the last answer go. */
  settle(): void {
    this.list = this.list.filter((c) => c.kind !== 'confirm')
    for (const c of this.list) {
      c.live = false
      c.actions = c.actions.filter((a) => !BOUND.test(a.id))
    }
  }

  /** While the pointer is on the cards their time stands still (a waiting question's does not). */
  hover(on: boolean): void {
    if (on) {
      this.hoverAt ??= this.now()
      return
    }
    if (this.hoverAt === null) return
    const since = this.hoverAt
    this.hoverAt = null
    for (const c of this.list) {
      if (c.expiresAt === null || c.kind === 'confirm') continue
      c.expiresAt += this.now() - Math.max(since, c.addedAt)
    }
  }

  /** Takes away what has had its time; true when something went. */
  expire(): boolean {
    const before = this.list.length
    this.list = this.list.filter(
      (c) => c.expiresAt === null || c.expiresAt > this.now() || (this.hoverAt !== null && c.kind !== 'confirm')
    )
    return this.list.length !== before
  }

  view(): { cards: StackCard[]; more: number } {
    const sorted = [...this.list].sort((a, b) => rank(a) - rank(b) || a.n - b.n)
    return {
      cards: sorted
        .slice(0, MAX_CARDS)
        .map(({ full: _f, live: _l, deadline: _d, addedAt: _a, progressId: _p, ...c }) => c),
      more: Math.max(0, sorted.length - MAX_CARDS)
    }
  }

  private push(p: Presentation, kind: 'notice' | 'result', ms: number | null, heard?: string): number {
    const n = this.nextN++
    this.list.push({
      ...face(p),
      n,
      kind,
      ...(heard ? { heard } : {}),
      actions:
        p.kind === 'card'
          ? (p.actions ?? [])
          : p.kind === 'bubble' && p.onClick
            ? [{ id: p.onClick, label: '보기' }]
            : [],
      expiresAt: ms === null ? null : this.now() + ms,
      deadline: null,
      live: true,
      addedAt: this.now()
    })
    return n
  }
}

const toneOf = (p: Presentation): Tone | undefined => (p.kind === 'bubble' || p.kind === 'card' ? p.tone : undefined)

/** A card's title and rows, or a line as the title. */
function face(p: Presentation): { title: string; rows?: CardRow[]; tone?: Tone } {
  const tone = toneOf(p)
  return {
    title: p.kind === 'bubble' ? p.text : p.title,
    ...(p.kind === 'card' && p.rows.length > 0 ? { rows: p.rows.slice(0, CARD_ROWS) } : {}),
    ...(tone ? { tone } : {})
  }
}
