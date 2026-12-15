import defaultCharacter from './default-character.svg'
import { HeardLine, fitTail } from './heardLine'

const character = document.getElementById('character') as HTMLImageElement
const heardEl = document.getElementById('heard') as HTMLDivElement
const noteEl = document.getElementById('heard-note') as HTMLDivElement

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
  const next = heardLine.nextCheckMs()
  if (next !== null) heardTimer = window.setTimeout(renderHeard, next)
}
/** Just above the character (or below it), and a second row beyond the first. */
function placeHeard(el: HTMLElement, extra: number): void {
  const s = el.style
  const down = document.body.classList.contains('open-down')
  s.top = s.bottom = ''
  if (extra > 0) s[down ? 'top' : 'bottom'] = `calc(var(--char-size) + 14px + ${extra}px)`
}
window.haru.onHeard((h) => {
  heardLine.heard(h)
  renderHeard()
})

/** The window ignores the mouse except while the pointer is over the character. */
function syncInteractive(): void {
  if (dragging) return // keep receiving pointer events until the drag ends
  const on = character.matches(':hover') && !document.body.classList.contains('away')
  if (on === interactive) return
  interactive = on
  window.haru.setInteractive(on)
}
character.addEventListener('mouseenter', syncInteractive)
character.addEventListener('mouseleave', syncInteractive)

// The reply stands on the sheet or a card, together with the sentence that asked for it
window.haru.onShown(() => {
  heardLine.presented()
  heardLine.closed()
  renderHeard()
})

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

// While the sheet is open Haru is in there, and this one takes no clicks
window.haru.onHome((on) => {
  document.body.classList.toggle('away', !on)
  syncInteractive()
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
  window.haru.drag('start')
})

function endPress(e: PointerEvent): void {
  const clicked = press !== null && !dragging && e.type === 'pointerup'
  press = null
  if (clicked) window.haru.openSheet()
  if (!dragging) return
  dragging = false
  window.haru.drag('end')
  syncInteractive()
}
character.addEventListener('pointerup', endPress)
character.addEventListener('pointercancel', endPress)
character.addEventListener('lostpointercapture', endPress)
