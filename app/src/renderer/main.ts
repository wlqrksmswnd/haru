import defaultCharacter from './default-character.svg'
import { CONFIRM_TTL_MS, type Presentation } from '../main/commands/types'
import { lineLevel, splitUrls } from './logLine'
import { HeardLine, fitTail } from './heardLine'

const BUBBLE_MS = 5_000
const CARD_MS = 10_000
/** The log panel stays this long after the pointer leaves it (never while hovered). */
const LOG_MS = 60_000

const character = document.getElementById('character') as HTMLImageElement
const bubble = document.getElementById('bubble') as HTMLDivElement
const card = document.getElementById('card') as HTMLDivElement
const logPanel = document.getElementById('log') as HTMLElement
const logTitle = document.getElementById('log-title') as HTMLHeadingElement
const logMeta = document.getElementById('log-meta') as HTMLSpanElement
const logBody = document.getElementById('log-body') as HTMLDivElement
const logClose = document.getElementById('log-close') as HTMLButtonElement
const heardEl = document.getElementById('heard') as HTMLDivElement
const noteEl = document.getElementById('heard-note') as HTMLDivElement

let hideTimer: number | undefined
/** Whether the bubble on screen takes clicks (held notices and clickable ones). */
let bubbleClickable = false
let interactive = false
let dragging = false

character.src = defaultCharacter

/** "들은 말": what Haru heard, between the character and the result (never takes clicks). */
const HEARD_MAX_CHARS = 40
const heardLine = new HeardLine(() => Date.now())
let heardTimer: number | undefined
function renderHeard(): void {
  window.clearTimeout(heardTimer)
  const v = heardLine.view()
  heardEl.hidden = v === null
  heardEl.classList.toggle('live', v?.mode === 'live')
  placeHeard(heardEl, 0)
  heardEl.textContent = ''
  if (v) {
    // One line: as much of the end as fits
    const prefix = v.mode === 'final' ? '들은 말: ' : ''
    for (let max = HEARD_MAX_CHARS; max >= 4; max--) {
      heardEl.textContent = prefix + fitTail(v.text, max)
      if (heardEl.scrollWidth <= heardEl.clientWidth) break
    }
  }
  // Haru's own note: its own row beside the sentence, never a "들은 말" prefix
  const n = heardLine.noteView()
  noteEl.hidden = n === null
  noteEl.textContent = n ? fitTail(n.text, HEARD_MAX_CHARS) : ''
  const sentenceH = v ? heardEl.offsetHeight + 4 : 0
  placeHeard(noteEl, sentenceH)
  // The bubble moves out of the way of both rows
  const rows = (v ? heardEl.offsetHeight + 6 : 0) + (n ? noteEl.offsetHeight + (v ? 4 : 6) : 0)
  document.documentElement.style.setProperty('--heard-h', `${rows}px`)
  const next = heardLine.nextCheckMs()
  if (next !== null) heardTimer = window.setTimeout(renderHeard, next)
}
/** Above an open card or log (it sits beside the character); otherwise just above the character. */
function placeHeard(el: HTMLElement, extra: number): void {
  const panel = !card.hidden ? card : !logPanel.hidden ? logPanel : null
  const s = el.style
  const down = document.body.classList.contains('open-down')
  el.classList.toggle('over-panel', panel !== null)
  s.left = s.right = s.top = s.bottom = s.width = ''
  if (!panel) {
    // Another row (the sentence) already sits at the usual spot: stack beyond it
    if (extra > 0) s[down ? 'top' : 'bottom'] = `calc(var(--char-size) + 14px + ${extra}px)`
    return
  }
  const r = panel.getBoundingClientRect()
  s.left = `${r.left}px`
  s.width = `${r.width}px`
  if (down) s.top = `${Math.min(r.bottom + 6 + extra, window.innerHeight - 26)}px`
  else s.bottom = `${Math.min(window.innerHeight - r.top + 6 + extra, window.innerHeight - 26)}px`
  s.right = 'auto'
}
window.haru.onHeard((h) => {
  heardLine.heard(h)
  renderHeard()
})

/** The window ignores the mouse except while the pointer is over the character or an open card. */
function syncInteractive(): void {
  if (dragging) return // keep receiving pointer events until the drag ends
  const on =
    character.matches(':hover') ||
    (!bubble.hidden && bubbleClickable && bubble.matches(':hover')) ||
    (!card.hidden && card.matches(':hover')) ||
    (!logPanel.hidden && logPanel.matches(':hover'))
  if (on === interactive) return
  interactive = on
  window.haru.setInteractive(on)
}

for (const el of [character, bubble, card, logPanel]) {
  el.addEventListener('mouseenter', syncInteractive)
  el.addEventListener('mouseleave', syncInteractive)
}

/** Tells the main process when the last panel closes (a hidden Haru hides again then). */
let panelsOpen = false
function reportPanels(): void {
  const open = !bubble.hidden || !card.hidden || !logPanel.hidden
  if (open === panelsOpen) return
  panelsOpen = open
  window.haru.panels(open)
}

/** `report: false` when a new panel replaces this one at once (a hidden Haru must not hide). */
function clear(report = true): void {
  window.clearTimeout(hideTimer)
  bubble.hidden = true
  bubble.onclick = null
  bubbleClickable = false
  bubble.classList.remove('clickable')
  card.hidden = true
  card.replaceChildren()
  card.onclick = null
  logPanel.hidden = true
  logBody.replaceChildren()
  heardLine.closed()
  renderHeard()
  syncInteractive()
  if (report) reportPanels()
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
        // A source link opens in the browser; the answer card stays for the other buttons.
        if (!a.id.startsWith('open:')) clear()
      })
      actions.append(b)
    })
    card.append(actions)
    // Answer cards: a click outside the buttons closes them (buttons stop propagation).
    if (p.dismiss) card.onclick = () => clear()
    // The main process stops accepting an answer after the same time, so the card goes too.
    hideTimer = window.setTimeout(() => clear(), CONFIRM_TTL_MS)
  } else {
    card.onclick = () => clear()
    hideTimer = window.setTimeout(() => clear(), p.holdMs ?? CARD_MS)
  }
  card.hidden = false
  card.scrollTop = 0
}

function logLineEl(text: string): HTMLDivElement {
  const div = el('div', ['line', lineLevel(text) ?? ''].filter(Boolean).join(' '))
  if (text === '') div.textContent = ' '
  for (const part of splitUrls(text)) {
    if (part.url) div.append(el('span', 'url', part.text))
    else div.append(part.text)
  }
  return div
}

function showLog(p: Extract<Presentation, { kind: 'log' }>): void {
  logTitle.textContent = p.title
  logPanel.classList.toggle('stopped', !p.running)
  const errors = p.lines.filter((l) => lineLevel(l) === 'err').length
  logMeta.textContent = [
    p.running ? '실행 중' : '꺼짐',
    `${p.lines.length}줄`,
    errors ? `에러 ${errors}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  logBody.replaceChildren(...p.lines.map(logLineEl))
  logPanel.hidden = false
  logBody.scrollTop = logBody.scrollHeight // newest at the bottom, like a terminal
  hideTimer = window.setTimeout(() => clear(), LOG_MS)
}

// Reading a log takes a while: hovering keeps it open, leaving restarts the countdown.
logPanel.addEventListener('mouseenter', () => {
  if (!logPanel.hidden) window.clearTimeout(hideTimer)
})
logPanel.addEventListener('mouseleave', () => {
  if (logPanel.hidden) return
  window.clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => clear(), LOG_MS)
})
logClose.addEventListener('click', () => clear())

window.haru.onPresent((p) => {
  if (p.kind === 'progress') return
  clear(false)
  if (p.kind === 'log') {
    showLog(p)
  } else if (p.kind === 'bubble') {
    bubble.textContent = p.text
    bubble.hidden = false
    if (p.holdMs !== undefined || p.onClick) {
      bubbleClickable = true
      bubble.classList.add('clickable')
      const action = p.onClick
      bubble.onclick = () => {
        if (action) window.haru.action(action)
        clear()
      }
    }
    hideTimer = window.setTimeout(() => clear(), p.holdMs ?? BUBBLE_MS)
    syncInteractive()
  } else {
    showCard(p)
  }
  heardLine.presented()
  renderHeard()
  reportPanels()
})

window.haru.onClose(() => clear())

window.haru.onState((s) => {
  const worked = character.classList.contains('working')
  character.classList.remove('idle', 'listening', 'working')
  character.classList.add(s)
  // Beside the user every utterance turns listening on and off: only the end of work may give
  // the sentence on screen its time again, or a video would keep it there
  if (s === 'working' || worked || !character.classList.contains('beside'))
    heardLine.working(s === 'working')
  renderHeard()
})

window.haru.onBeside((on) => {
  character.classList.toggle('beside', on)
})

window.haru.onLook((l) => {
  const root = document.documentElement.style
  root.setProperty('--char-size', `${l.size}px`)
  root.setProperty('--char-opacity', String(l.opacity))
  character.classList.toggle('resting', l.resting)
})

// Right-click: the same menu as the tray (the main process pops it up).
character.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  window.haru.menu()
})

window.haru.onCharacter((url) => {
  character.src = url
})

window.haru.onSide((s) => {
  document.body.classList.toggle('open-right', s.h === 'right')
  document.body.classList.toggle('open-down', s.v === 'down')
})

// ── Dragging the character moves the whole overlay (the main process follows the cursor). ──
/** Movement below this many px is a click, not a drag. */
const DRAG_THRESHOLD = 4
let press: { id: number; x: number; y: number } | null = null

character.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  press = { id: e.pointerId, x: e.screenX, y: e.screenY }
  character.setPointerCapture(e.pointerId)
})

character.addEventListener('pointermove', (e) => {
  if (!press || dragging || e.pointerId !== press.id) return
  if (Math.hypot(e.screenX - press.x, e.screenY - press.y) < DRAG_THRESHOLD) return
  dragging = true
  clear() // panels would trail behind and could end up off screen
  window.haru.drag('start')
})

function endPress(): void {
  press = null
  if (!dragging) return
  dragging = false
  window.haru.drag('end')
  syncInteractive()
}
character.addEventListener('pointerup', endPress)
character.addEventListener('pointercancel', endPress)
character.addEventListener('lostpointercapture', endPress)
