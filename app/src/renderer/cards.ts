import type { StackCard } from '../main/ui/cardStack'
import type { CardsView } from '../main/ui/surfaces'
import { actionsEl, KeyedList, rowsEl, timeLeftEl } from './ui/cardParts'
import { el } from './ui/render'
import { resultMark } from './ui/resultMark'

const { haru } = window
const more = document.getElementById('more') as HTMLElement

function title(c: StackCard, newest: boolean): HTMLElement {
  const box = el('div', 'title')
  if (newest) box.append(el('i', 'fresh'))
  const mark = c.kind === 'result' || c.tone === 'danger' ? resultMark(c.title, c.tone) : null
  if (mark && c.kind !== 'confirm') box.append(el('span', 'mark', `${mark} `))
  box.append(c.title)
  return box
}

function cardEl({ card: c, newest }: { card: StackCard; newest: boolean }): HTMLElement {
  const box = el('div', `card ${c.kind}${c.tone ? ` tone-${c.tone}` : ''}`)
  const text = el('div', 'text')
  if (c.heard) text.append(el('div', 'sub', `“${c.heard}”`))
  text.append(title(c, newest))
  if (c.detail) text.append(el('div', 'sub', c.detail))
  if (c.tone === 'warning') text.append(el('div', 'state', '권한 기다림'))
  if (c.rows) text.append(rowsEl(c.rows))
  const actions = c.actions.length > 0 ? actionsEl(c.actions, c.tone, (id) => haru.act(c.n, id)) : null
  if (actions && c.actions.length === 1 && !c.rows) {
    const row = el('div', 'beside')
    row.append(text, actions)
    box.append(row)
  } else box.append(text, ...(actions ? [actions] : []))
  if (c.kind === 'progress') {
    const track = el('div', 'flow')
    track.append(el('div', 'bar'))
    box.append(track)
  }
  if (c.kind === 'confirm' && c.expiresAt !== null) box.append(timeLeftEl(c.expiresAt))
  // A click beside the buttons puts it away; what waits or runs has its own buttons for that
  if (c.kind !== 'confirm' && c.kind !== 'progress')
    box.addEventListener('click', () => haru.act(c.n, `dismiss:${c.n}`))
  return box
}

const list = new KeyedList<{ card: StackCard; newest: boolean }>(
  document.getElementById('cards') as HTMLElement,
  (x) => x.card.n,
  cardEl
)

/** The window lets the mouse through except over a card; there its time stands still too. */
let over = false
function setOver(on: boolean): void {
  if (on === over) return
  over = on
  haru.setInteractive(on)
  haru.cards.hover(on)
}
document.addEventListener('mousemove', (e) => setOver((e.target as Element).closest?.('.card') !== null))
document.documentElement.addEventListener('mouseleave', () => setOver(false))

haru.cards.onView((v: CardsView) => {
  // One gold dot on screen at most: the newest of the notices
  const newest = Math.max(...v.cards.filter((c) => c.kind === 'notice' || c.kind === 'collapsed').map((c) => c.n))
  // The hover pause moves expiresAt of cards that show no time: not a reason to draw them again
  list.update(
    v.cards.map((c) => ({
      card: c.kind === 'confirm' ? c : { ...c, expiresAt: null },
      newest: c.n === newest
    }))
  )
  more.hidden = v.more === 0
  more.textContent = `그 밖 ${v.more}개`
  if (over && !document.querySelector('.card:hover')) setOver(false)
})
