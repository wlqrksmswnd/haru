import type { LogMessage } from '../main/commands/types'
import { lineLevel, splitUrls } from './logLine'

const MAX_LINES = 2000
/** Within this many px of the bottom counts as "following" the log. */
const STICK_PX = 40

const log = document.getElementById('log') as HTMLElement
const wrap = document.getElementById('wrap') as HTMLInputElement
const toBottom = document.getElementById('bottom') as HTMLButtonElement

const atBottom = (): boolean => log.scrollHeight - log.scrollTop - log.clientHeight < STICK_PX

function scrollToEnd(): void {
  log.scrollTop = log.scrollHeight
  toBottom.hidden = true
}

function lineEl(text: string, extraClass = ''): HTMLDivElement {
  const div = document.createElement('div')
  const level = lineLevel(text)
  div.className = ['line', level ?? '', extraClass].filter(Boolean).join(' ')
  for (const part of splitUrls(text)) {
    if (!part.url) {
      div.append(part.text)
      continue
    }
    const span = document.createElement('span')
    span.className = 'url'
    span.textContent = part.text
    div.append(span)
  }
  return div
}

function trim(): void {
  while (log.childElementCount > MAX_LINES) log.firstElementChild?.remove()
}

function append(nodes: Node[]): void {
  const follow = atBottom()
  log.querySelector('.empty')?.remove()
  log.append(...nodes)
  trim()
  if (follow) scrollToEnd()
  else toBottom.hidden = false
}

function showEmpty(): void {
  const div = document.createElement('div')
  div.className = 'line empty'
  div.textContent = '아직 출력이 없어요'
  log.append(div)
}

window.haru.onLogs((m: LogMessage) => {
  switch (m.kind) {
    case 'init':
      document.title = m.title
      log.replaceChildren(...m.lines.map((l) => lineEl(l)))
      if (m.lines.length === 0) showEmpty()
      scrollToEnd()
      return
    case 'reset': {
      const marker = lineEl(`── 서버 다시 시작 (${new Date().toLocaleTimeString()}) ──`, 'run')
      append([marker])
      return
    }
    case 'line':
      append([lineEl(m.line)])
      return
  }
})

log.addEventListener('scroll', () => {
  if (atBottom()) toBottom.hidden = true
})
toBottom.addEventListener('click', scrollToEnd)

const applyWrap = (): void => {
  log.classList.toggle('wrap', wrap.checked)
}
wrap.addEventListener('change', applyWrap)
applyWrap()
