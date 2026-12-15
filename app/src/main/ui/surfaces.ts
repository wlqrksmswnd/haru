import { CONFIRM_TTL_MS, type ActionId, type Presentation, type PresentMeta } from '../commands/types'
import type { HaruState } from '../orchestrator'
import type { Point, Rect } from '../overlay'
import type { Heard } from '../voice/heard'
import { CardStack, type CardAction, type StackCard } from './cardStack'
import { cardsRect, edgeFor, SHEET_MIN_H, sheetRect, type Edge } from './layout'
import { isConfirm, isSheetWorthy, isWaiting, SheetModel, SHORT_MAX, type SheetItem } from './sheetModel'

/** After Haru's work ends, windows it opened may still come to the front this long. */
const AFTER_WORK_MS = 3_000
/** A command may run on the live text: its sentence comes this soon after the result (stage 3.6 ①). */
const LATE_SENTENCE_MS = 2_500
/** Notices held back behind a full-screen program; the oldest go first. */
const HELD_MAX = 20

export type SurfaceWindow = {
  show(): void
  hide(): void
  send(channel: string, payload: unknown): void
  setBounds(r: Rect): void
}
export type SheetView = {
  items: readonly SheetItem[]
  pinned: boolean
  working: boolean
  /** Whether what runs now can be stopped from the sheet (stage 3.6 ②-2). */
  canStop: boolean
  listening: boolean
  fontPx: number
  edge: Edge
  /** Haru in the corner of the sheet; 'hidden': the user hid the character. */
  character: 'in' | 'out' | 'hidden'
  /** Goes up when the sheet starts over at its smallest: a height measured before that is void. */
  round: number
}
export type CardsView = { cards: StackCard[]; more: number }
export type Front = { hwnd: number; own: boolean }

export type SurfacesDeps = {
  sheet: SurfaceWindow
  cards: SurfaceWindow
  character: {
    show(): void
    hide(): void
    /** At its own place, or (false) not: it is in the sheet then, small, at the bottom right. */
    atHome(on: boolean): void
    /** Its own place, also while it is in the sheet. */
    pos(): Point
    size(): number
  }
  /** The work area of the screen the character is on. */
  work: () => Rect
  now: () => number
  fontPx: () => number
  resultMs: () => number
  /** The sheet has just opened or closed (the window in front is watched only while it is open). */
  onOpen?: (open: boolean) => void
}

/**
 * Decides what is shown where (UI design 5.2-5.5): the sheet for what is read, small cards for the
 * rest. Every presentation comes from the orchestrator; the windows only draw what they are sent.
 */
export class Surfaces {
  private readonly model: SheetModel
  private readonly stack: CardStack
  private open = false
  private pinned = false
  private dragging = false
  private hidden = false
  private full = false
  private held: Presentation[] = []
  private working = false
  private recording = false
  private stays = false
  private workEndedAt = Number.NEGATIVE_INFINITY
  private height = SHEET_MIN_H
  private round = 0
  /** What the user said, until the reply to it is shown. */
  private said: string | null = null
  /** What the user said stands in the open sheet already; its reply is yet to come. */
  private told = false
  /** The last reply shown before its sentence came: 'sheet', or the number of its card. */
  private unsaid: { at: number; where: 'sheet' | number } | null = null
  /** The window in front that does not close the sheet; null until it is first seen. */
  private base: number | null = null

  constructor(private readonly d: SurfacesDeps) {
    this.model = new SheetModel(d.now)
    this.stack = new CardStack(d.now, d.resultMs)
  }

  present(p: Presentation, meta: PresentMeta): void {
    if (p.kind === 'progress') {
      this.stack.progress(p)
      return this.refresh()
    }
    // The orchestrator holds one question and one answer: showing anything else ended the older ones.
    this.model.resolveWaiting()
    this.stack.settle()
    if (meta.from === 'reply') this.reply(p)
    else if (this.full && !meta.priority && !isWaiting(p)) this.held = [...this.held, p].slice(-HELD_MAX)
    else this.notice(p, true)
    this.refresh()
  }

  private reply(p: Presentation): void {
    const said = this.said
    const known = said !== null || this.told
    this.said = null
    this.told = false
    this.unsaid = null
    if (this.open || isSheetWorthy(p)) {
      this.model.clearIfStale()
      if (said) this.model.me(said)
      this.model.add(p)
      this.setOpen(true)
      if (!known) this.unsaid = { at: this.d.now(), where: 'sheet' }
    } else if (isWaiting(p)) this.stack.confirm(p, CONFIRM_TTL_MS, said ?? undefined)
    else {
      const n = this.stack.result(p, said ?? undefined)
      if (!known) this.unsaid = { at: this.d.now(), where: n }
    }
  }

  /** `live`: whether its buttons still mean what the orchestrator holds. */
  private notice(p: Presentation, live: boolean): void {
    if (p.kind === 'card' && isConfirm(p)) this.stack.confirm(p, CONFIRM_TTL_MS)
    else if (isSheetWorthy(p)) this.stack.collapsed(titleOf(p), p, live)
    else this.stack.notice(p)
  }

  heard(h: Heard | null): void {
    if (h === null) {
      this.said = null
      this.told = false
      return
    }
    if (!h.final || h.note) return
    const late = this.unsaid
    this.unsaid = null
    if (late && this.d.now() - late.at < LATE_SENTENCE_MS) {
      if (late.where === 'sheet') this.model.me(h.text, { before: true })
      else this.stack.say(late.where, h.text)
      return this.refresh()
    }
    if (!this.open) {
      this.said = h.text
      return
    }
    this.model.clearIfStale()
    this.model.me(h.text)
    this.told = true
    this.refresh()
  }

  state(s: HaruState): void {
    const working = s === 'working'
    if (this.working && !working) {
      this.workEndedAt = this.d.now()
      if (s === 'idle') {
        this.said = null
        this.told = false
      }
    }
    this.working = working
    this.recording = s === 'listening'
    this.sendSheet()
  }

  /** Haru stays and keeps listening until sent back. */
  beside(on: boolean): void {
    this.stays = on
    this.sendSheet()
  }

  /**
   * The window in front now. The user going to another window closes the sheet; a window Haru
   * brought up itself (during its work or just after) does not, and neither does Haru's own.
   */
  foreground(f: Front): void {
    if (!this.open || f.own || f.hwnd === 0 || f.hwnd === this.base) return
    const ours = this.working || this.d.now() - this.workEndedAt < AFTER_WORK_MS
    if (this.base === null || this.pinned || ours) this.base = f.hwnd
    else this.closeSheet()
  }

  fullscreen(on: boolean): void {
    if (on === this.full) return
    this.full = on
    if (on || this.held.length === 0) return
    const held = this.held
    this.held = []
    held.forEach((p) => this.notice(p, false))
    this.refresh()
  }

  setHidden(on: boolean): void {
    this.hidden = on
    if (on) this.d.character.hide()
    else this.d.character.show()
    this.sendSheet()
  }

  dragStart(): void {
    this.dragging = true
    this.refresh()
  }

  dragEnd(): void {
    this.dragging = false
    this.refresh()
  }

  pin(on: boolean): void {
    this.pinned = on && this.open
    this.sendSheet()
  }

  /** The character was clicked: this conversation again, unless it is empty or long over. */
  openSheet(): void {
    this.model.clearIfStale()
    if (this.model.items().length === 0) return
    this.setOpen(true)
    this.refresh()
  }

  /** False when it was not open. A question still waiting goes on as a card. */
  closeSheet(): boolean {
    if (!this.open) return false
    for (const { card, leftMs } of this.model.takeWaiting()) this.stack.confirm(card, leftMs)
    this.setOpen(false)
    this.refresh()
    return true
  }

  /** "됐어": the sheet, or the short cards when it is not open. Work under way stays. */
  dismissShown(): void {
    if (this.closeSheet()) return
    this.stack.dropShort()
    this.refresh()
  }

  newChat(): void {
    this.model.clear()
    this.said = null
    this.startHeight()
    this.refresh()
  }

  /** The height the sheet's content needs. While it is being read it only grows. */
  sheetHeight(px: number, round = this.round): void {
    if (round !== this.round || !this.open || !(px > this.height)) return
    this.height = px
    this.place()
  }

  /**
   * A button was pressed. Returns the action for the orchestrator, or null when it was handled here
   * or the card no longer has it (it was answered or ran out between drawing and the click).
   */
  act(from: 'sheet' | 'cards', n: number, id: CardAction): ActionId | null {
    if (!this.has(from, n, id)) return null
    if (id.startsWith('expand:')) {
      this.expand(n)
      return null
    }
    if (id.startsWith('dismiss:')) {
      this.stack.remove(n)
      this.refresh()
      return null
    }
    if (/^(yes|no)$|^pick:/.test(id)) {
      this.model.resolveWaiting()
      this.stack.settle()
    } else if (from === 'cards' && !/^(copy$|open:|agentCancel$)/.test(id)) this.stack.remove(n)
    this.refresh()
    return id as ActionId
  }

  private has(from: 'sheet' | 'cards', n: number, id: CardAction): boolean {
    if (from === 'cards') {
      const c = this.stack.view().cards.find((x) => x.n === n)
      return c !== undefined && (id === `dismiss:${n}` || c.actions.some((a) => a.id === id))
    }
    const i = this.model.items().find((x) => x.id === n)
    if (!i) return false
    if (i.type === 'card') return (i.card.actions ?? []).some((a) => a.id === id)
    return (i.type === 'line' || i.type === 'answer') && i.action === id
  }

  private expand(n: number): void {
    const full = this.stack.full(n)
    if (!full) return
    this.model.clearIfStale()
    this.model.add(full.p, { live: full.live, ...(full.leftMs === null ? {} : { leftMs: full.leftMs }) })
    this.stack.remove(n)
    this.setOpen(true)
    this.refresh()
  }

  cardsHover(on: boolean): void {
    this.stack.hover(on)
    this.refresh()
  }

  /** Every second: cards and questions whose time is up. */
  tick(): void {
    const cards = this.stack.expire()
    const sheet = this.model.expire()
    if (cards || sheet) this.refresh()
  }

  /** For "복사해줘": what stands in the sheet, also after it closed. */
  copyText(which: 'answer' | 'code'): string | null {
    return this.model.copyText(which)
  }

  /** Sends both views and puts every window where it belongs (also after a screen or size change). */
  refresh(): void {
    this.sendSheet()
    const view: CardsView = this.stack.view()
    if (view.cards.length === 0) this.stack.hover(false) // nothing left under the pointer
    this.d.cards.send('haru:cards', view)
    this.place()
    this.d.character.atHome(!this.inSheet)
    if (this.open && !this.dragging) this.d.sheet.show()
    else this.d.sheet.hide()
    if (view.cards.length > 0 && !this.dragging) this.d.cards.show()
    else this.d.cards.hide()
  }

  private startHeight(): void {
    this.height = SHEET_MIN_H
    this.round++
  }

  private get inSheet(): boolean {
    return this.open && !this.dragging
  }

  private setOpen(on: boolean): void {
    if (on === this.open) return
    this.open = on
    this.pinned = false
    this.base = null
    this.startHeight()
    this.d.onOpen?.(on)
  }

  private place(): void {
    if (this.dragging) return
    const work = this.d.work()
    const pos = this.d.character.pos()
    const size = this.d.character.size()
    const edge = edgeFor(pos, size, work)
    this.d.cards.setBounds(cardsRect(work, edge, this.open))
    if (this.open) this.d.sheet.setBounds(sheetRect(work, edge, this.height))
  }

  private sendSheet(): void {
    const view: SheetView = {
      items: this.model.items(),
      pinned: this.pinned,
      working: this.working,
      canStop: false,
      listening: this.stays || this.recording,
      fontPx: this.d.fontPx(),
      edge: edgeFor(this.d.character.pos(), this.d.character.size(), this.d.work()),
      round: this.round,
      character: this.hidden ? 'hidden' : this.inSheet ? 'in' : 'out'
    }
    this.d.sheet.send('haru:sheet', view)
  }
}

/** The one line a long notice is folded into. */
function titleOf(p: Presentation): string {
  if (p.kind !== 'bubble') return p.title
  const first = p.text.trim().split('\n')[0]
  const chars = Array.from(first)
  return chars.length > SHORT_MAX ? `${chars.slice(0, SHORT_MAX).join('')}…` : first
}
