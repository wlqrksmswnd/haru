import defaultCharacter from './default-character.svg'
import { CONFIRM_TTL_MS, type Presentation } from '../main/commands/types'

const BUBBLE_MS = 5_000
const CARD_MS = 10_000

const character = document.getElementById('character') as HTMLImageElement
const bubble = document.getElementById('bubble') as HTMLDivElement
const card = document.getElementById('card') as HTMLDivElement

let hideTimer: number | undefined
let interactive = false

character.src = defaultCharacter

/** The window ignores the mouse except while the pointer is over the character or an open card. */
function syncInteractive(): void {
  const on = character.matches(':hover') || (!card.hidden && card.matches(':hover'))
  if (on === interactive) return
  interactive = on
  window.haru.setInteractive(on)
}

for (const el of [character, card]) {
  el.addEventListener('mouseenter', syncInteractive)
  el.addEventListener('mouseleave', syncInteractive)
}

function clear(): void {
  window.clearTimeout(hideTimer)
  bubble.hidden = true
  card.hidden = true
  card.replaceChildren()
  card.onclick = null
  syncInteractive()
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = ''
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}

function showCard(p: Extract<Presentation, { kind: 'card' }>): void {
  card.append(el('h3', '', p.title))
  for (const r of p.rows) {
    const row = el('div', 'row')
    if (r.label) row.append(el('span', 'label', r.label))
    row.append(el('span', 'value', r.value))
    card.append(row)
  }
  if (p.actions?.length) {
    const actions = el('div', 'actions')
    p.actions.forEach((a, i) => {
      const b = el('button', i === 0 ? 'primary' : '', a.label)
      b.addEventListener('click', (ev) => {
        ev.stopPropagation()
        window.haru.action(a.id)
        clear()
      })
      actions.append(b)
    })
    card.append(actions)
    // The main process stops accepting an answer after the same time, so the card goes too.
    hideTimer = window.setTimeout(clear, CONFIRM_TTL_MS)
  } else {
    card.onclick = clear
    hideTimer = window.setTimeout(clear, CARD_MS)
  }
  card.hidden = false
  card.scrollTop = 0
}

window.haru.onPresent((p) => {
  clear()
  if (p.kind === 'bubble') {
    bubble.textContent = p.text
    bubble.hidden = false
    hideTimer = window.setTimeout(clear, BUBBLE_MS)
  } else {
    showCard(p)
  }
})

window.haru.onState((s) => {
  character.classList.remove('idle', 'listening', 'working')
  character.classList.add(s)
})

window.haru.onCharacter((url) => {
  character.src = url
})
