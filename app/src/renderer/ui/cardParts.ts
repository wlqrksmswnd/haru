import type { CardRow, Tone } from '../../main/commands/types'
import type { CardAction } from '../../main/ui/cardStack'
import { button, el } from './render'

/** How long a question waits for its answer; the bar under it runs down over this time. */
const QUESTION_MS = 30_000

export function rowsEl(rows: readonly CardRow[]): HTMLElement {
  const box = el('div', 'rows')
  for (const r of rows) {
    const row = el('div', 'row')
    if (r.label) row.append(el('span', 'label', r.label))
    row.append(el('span', 'value', r.value))
    box.append(row)
  }
  return box
}

/**
 * The buttons of a card. One of them at most stands out: the "yes" of a question (red when it
 * deletes), or the one that opens what the card is about.
 */
export function actionsEl(
  actions: readonly { id: CardAction; label: string }[],
  tone: Tone | undefined,
  act: (id: CardAction) => void
): HTMLElement {
  const main = actions.find((a) => a.id === 'yes') ?? actions.find((a) => a.id.startsWith('expand:'))
  const box = el('div', 'actions')
  for (const a of actions) {
    const kind = a !== main ? 'secondary' : a.id === 'yes' && tone === 'danger' ? 'danger' : 'primary'
    box.append(button(a.label, kind, () => act(a.id)))
  }
  return box
}

/** The time a question has left: a bar that runs down, orange for the last five seconds. */
export function timeLeftEl(until: number): HTMLElement {
  const track = el('div', 'timeleft')
  const bar = el('div', 'bar')
  bar.style.animationDelay = `${Math.min(0, until - Date.now() - QUESTION_MS)}ms`
  track.append(bar)
  return track
}

/**
 * Keeps one element per item and draws again only what changed, so a button does not vanish under
 * the pointer and a running bar does not start over.
 */
export class KeyedList<T> {
  private shown = new Map<number, { json: string; node: HTMLElement }>()

  constructor(
    private readonly root: HTMLElement,
    private readonly key: (t: T) => number,
    private readonly draw: (t: T) => HTMLElement
  ) {}

  /** True when something new was added. */
  update(items: readonly T[]): boolean {
    const next = new Map<number, { json: string; node: HTMLElement }>()
    let added = false
    for (const t of items) {
      const json = JSON.stringify(t)
      const old = this.shown.get(this.key(t))
      added ||= old === undefined
      if (old?.json === json) next.set(this.key(t), old)
      else {
        const node = this.draw(t)
        if (old) node.classList.add('redrawn')
        next.set(this.key(t), { json, node })
      }
    }
    for (const [k, v] of this.shown) if (next.get(k)?.node !== v.node) v.node.remove()
    let at: Element | null = this.root.firstElementChild
    for (const { node } of next.values()) {
      if (node === at) at = at.nextElementSibling
      else this.root.insertBefore(node, at)
    }
    this.shown = next
    return added
  }
}
