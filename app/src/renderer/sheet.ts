import type { SheetItem } from '../main/ui/sheetModel'
import type { SheetView } from '../main/ui/surfaces'
import defaultCharacter from './default-character.svg'
import { fitTail, HeardLine } from './heardLine'
import { lineLevel, splitUrls } from './logLine'
import { actionsEl, KeyedList, rowsEl, timeLeftEl } from './ui/cardParts'
import { parseMarkdown } from './ui/markdown'
import { copyButton, el, renderBlocks } from './ui/render'
import { resultMark } from './ui/resultMark'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const sheet = $('sheet')
const scroll = $('scroll')
const inner = $('inner')
const pin = $<HTMLButtonElement>('pin')
const fresh = $<HTMLButtonElement>('new')
const foot = $('foot')

const { haru } = window
/** Closer to the end than this counts as reading the newest. */
const NEAR_END = 24
/** Whether new text is followed down; off once the user scrolls up. */
let follow = true
let view: SheetView | null = null

type Of<T extends SheetItem['type']> = Extract<SheetItem, { type: T }>
const tone = (t?: string): string => (t ? ` tone-${t}` : '')

function textEl(i: Of<'line'> | Of<'answer'>): HTMLElement {
  const box = el('div', `item ${i.type}${tone(i.tone)}`)
  if (i.type === 'line') {
    const mark = resultMark(i.text, i.tone)
    if (mark) box.append(el('span', 'mark', `${mark} `))
    box.append(i.text)
  } else {
    box.append(
      renderBlocks(parseMarkdown(i.text), haru.sheet.copy, haru.sheet.openUrl),
      copyButton(() => haru.sheet.copy(i.text))
    )
  }
  const { action } = i
  if (action) box.append(actionsEl([{ id: action, label: '보기' }], i.tone, (id) => haru.act(i.id, id)))
  return box
}

function cardEl(i: Of<'card'>): HTMLElement {
  const { card, waitingUntil } = i
  const box = el('div', `item ask${waitingUntil === null ? '' : ' waiting'}${tone(card.tone)}`)
  box.append(el('h3', '', card.title), rowsEl(card.rows))
  const actions = card.actions ?? []
  if (actions.length > 0) box.append(actionsEl(actions, card.tone, (id) => haru.act(i.id, id)))
  if (waitingUntil !== null) {
    if (actions.some((a) => a.id === 'yes')) box.append(el('div', 'hint', '"응"이라고 말해도 돼요'))
    box.append(timeLeftEl(waitingUntil))
  } else if (card.rows.length > 0 && !actions.some((a) => a.id === 'copy')) {
    const text = card.rows.map((r) => [r.label, r.value].filter(Boolean).join(' ')).join('\n')
    box.append(copyButton(() => haru.sheet.copy(text)))
  }
  return box
}

function logEl({ log }: Of<'log'>): HTMLElement {
  const box = el('div', `item log${log.running ? '' : ' stopped'}`)
  const errors = log.lines.filter((l) => lineLevel(l) === 'err').length
  const head = el('div', 'head')
  const meta = [log.running ? '실행 중' : '', `${log.lines.length}줄`, errors ? `에러 ${errors}` : '']
  head.append(el('i', 'dot'), el('b', '', log.title), el('span', 'meta', meta.filter(Boolean).join(' · ')))
  const body = el('div', 'body')
  for (const text of log.lines) {
    const line = el('div', `l ${lineLevel(text) ?? ''}`)
    line.append(...splitUrls(text).map((s) => (s.url ? el('span', 'url', s.text) : s.text)))
    body.append(line)
  }
  box.append(head, body)
  // Newest at the bottom, like a terminal
  requestAnimationFrame(() => (body.scrollTop = body.scrollHeight))
  return box
}

function itemEl(i: SheetItem): HTMLElement {
  switch (i.type) {
    case 'me':
      return el('div', 'item me', i.text)
    case 'line':
    case 'answer':
      return textEl(i)
    case 'card':
      return cardEl(i)
    case 'log':
      return logEl(i)
  }
}

const list = new KeyedList<SheetItem>(inner, (i) => i.id, itemEl)

function toEnd(): void {
  scroll.scrollTop = scroll.scrollHeight
  follow = true
  fresh.hidden = true
}

function reportHeight(): void {
  if (!view) return
  const header = sheet.querySelector('header') as HTMLElement
  haru.sheet.height(header.offsetHeight + inner.offsetHeight + foot.offsetHeight + 2, view.round)
}

// ── Haru in the corner: the same looks as at home (main.ts), without dragging ──
const face = $<HTMLImageElement>('haru')
face.src = defaultCharacter
haru.onCharacter((url) => (face.src = url))
haru.onState((s) => {
  face.classList.remove('idle', 'listening', 'working')
  face.classList.add(s)
})
haru.onBeside((on) => face.classList.toggle('beside', on))
haru.onLook((l) => face.classList.toggle('resting', l.resting))
face.addEventListener('click', () => haru.sheet.close())
face.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  haru.menu()
})

/** What is being said right now, or a short note from Haru; the sentence itself then stands above. */
const LIVE_CHARS = 24
const heardLine = new HeardLine(() => Date.now())
let heardTimer: number | undefined
function renderFoot(): void {
  window.clearTimeout(heardTimer)
  const said = heardLine.view()
  const live = said?.mode === 'live' ? said.text : heardLine.noteView()?.text
  $('live').hidden = !live
  $('live').textContent = live ? fitTail(live, LIVE_CHARS) : ''
  $('think').hidden = !view?.working || Boolean(live)
  $('listening').hidden = !view?.listening || view.working || Boolean(live)
  const next = heardLine.nextCheckMs()
  if (next !== null) heardTimer = window.setTimeout(renderFoot, next)
}
haru.onHeard((h) => {
  heardLine.heard(h)
  renderFoot()
})
haru.onShown(() => {
  heardLine.presented()
  heardLine.closed()
  renderFoot()
})

haru.sheet.onView((v: SheetView) => {
  view = v
  renderFoot()
  foot.className = `haru-${v.character}`
  document.documentElement.style.setProperty('--font-px', `${v.fontPx}px`)
  pin.setAttribute('aria-pressed', String(v.pinned))
  $('stop').hidden = !v.canStop
  if (v.items.length === 0) follow = true
  const added = list.update(v.items)
  reportHeight()
  if (follow) toEnd()
  else if (added) fresh.hidden = false
})

new ResizeObserver(reportHeight).observe(inner)
// The window grew: what is read stays at the end
new ResizeObserver(() => follow && toEnd()).observe(scroll)
scroll.addEventListener('scroll', () => {
  follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < NEAR_END
  if (follow) fresh.hidden = true
})
fresh.addEventListener('click', toEnd)
pin.addEventListener('click', () => haru.sheet.pin(pin.getAttribute('aria-pressed') !== 'true'))
$('close').addEventListener('click', () => haru.sheet.close())
$('stop').addEventListener('click', () => haru.sheet.stop())
document.body.classList.toggle('solid', new URLSearchParams(location.search).get('glass') === 'solid')
