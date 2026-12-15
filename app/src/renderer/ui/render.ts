import type { Block, Inline } from './markdown'

/** Only elements and textContent: nothing in an answer is ever read as html. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = ''
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text) e.textContent = text
  return e
}

/** A button that never takes the focus or lets its click through to what lies under it. */
export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', className, label)
  b.type = 'button'
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return b
}

const COPIED_MS = 1_200

/** "복사", which says so for a moment once pressed. */
export function copyButton(copy: () => void): HTMLButtonElement {
  const b = button('복사', 'small', () => {
    copy()
    b.textContent = '복사했어요'
    window.setTimeout(() => (b.textContent = '복사'), COPIED_MS)
  })
  return b
}

function inline(i: Inline, onLink: (href: string) => void): Node {
  if (!('href' in i)) {
    if (i.t === 'text') return document.createTextNode(i.s)
    return el(i.t === 'bold' ? 'strong' : 'code', '', i.s)
  }
  // No href: the click goes to the main process, which opens the browser
  const a = el('a', '', i.s)
  a.title = i.href
  a.addEventListener('click', () => onLink(i.href))
  return a
}

export function renderBlocks(
  blocks: Block[],
  onCopy: (s: string) => void,
  onLink: (href: string) => void
): HTMLElement {
  const root = el('div', 'md')
  const fill = (e: HTMLElement, inl: Inline[]): HTMLElement => {
    e.append(...inl.map((i) => inline(i, onLink)))
    return e
  }
  for (const b of blocks) {
    if (b.t === 'p') root.append(fill(el('p'), b.inl))
    else if (b.t === 'code') {
      const box = el('div', 'code')
      box.append(el('pre', '', b.s), copyButton(() => onCopy(b.s)))
      root.append(box)
    } else {
      const list = el(b.t)
      if (b.t === 'ol' && b.start !== undefined) list.setAttribute('start', String(b.start))
      list.append(...b.items.map((inl) => fill(el('li'), inl)))
      root.append(list)
    }
  }
  return root
}
