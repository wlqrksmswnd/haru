import { expect, it, vi } from 'vitest'
import type { Presentation } from '../../src/main/commands/types'
import type { Point, Rect } from '../../src/main/overlay'
import { Surfaces, type CardsView, type SheetView, type SurfaceWindow } from '../../src/main/ui/surfaces'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const long = bubble('x'.repeat(60))
const longCard: Presentation = {
  kind: 'card',
  title: '오늘 메일',
  rows: ['a', 'b', 'c'].map((value) => ({ label: '', value }))
}
const confirm: Presentation = {
  kind: 'card',
  title: '포트 끌까요?',
  rows: [{ label: '', value: '3000' }],
  actions: [
    { id: 'yes', label: '끄기' },
    { id: 'no', label: '아니' }
  ]
}
const files: Presentation = {
  kind: 'card',
  title: '파일',
  rows: [{ label: '1', value: 'a.txt' }],
  actions: [{ id: 'pick:0', label: '1' }]
}
const reply = { from: 'reply' } as const
const notice = { from: 'notice' } as const

class FakeWindow implements SurfaceWindow {
  shown = false
  sent: [string, unknown][] = []
  bounds: Rect = { x: 0, y: 0, width: 0, height: 0 }
  show(): void {
    this.shown = true
  }
  hide(): void {
    this.shown = false
  }
  send(channel: string, payload: unknown): void {
    this.sent.push([channel, structuredClone(payload)])
  }
  setBounds(r: Rect): void {
    this.bounds = r
  }
}

function make() {
  let t = 0
  let pos: Point = { x: 1760, y: 880 }
  let work: Rect = { x: 0, y: 0, width: 1920, height: 1040 }
  let font = 14
  const sheet = new FakeWindow()
  const cards = new FakeWindow()
  const character = { shown: true, home: true }
  const onOpen = vi.fn()
  const s = new Surfaces({
    sheet,
    cards,
    character: {
      show: () => void (character.shown = true),
      hide: () => void (character.shown = false),
      atHome: (on) => void (character.home = on),
      pos: () => pos,
      size: () => 140
    },
    work: () => work,
    now: () => t,
    fontPx: () => font,
    resultMs: () => 4_000,
    onOpen
  })
  return {
    s,
    sheet,
    cards,
    character,
    onOpen,
    at: (ms: number) => void (t = ms),
    moveTo: (p: Point, w: Rect) => void ((pos = p), (work = w)),
    setFont: (px: number) => void (font = px),
    lastSheet: () => sheet.sent.at(-1)![1] as SheetView,
    lastCards: () => cards.sent.at(-1)![1] as CardsView
  }
}
const answers = (v: SheetView): string[] =>
  v.items.flatMap((i) => (i.type === 'card' ? (i.card.actions ?? []).map((a) => a.id) : []))

it('opens the sheet for a long reply with what was heard', () => {
  const { s, sheet, lastSheet, onOpen } = make()
  s.heard({ text: '포트 3000 누가 써?', final: true })
  s.present(long, reply)
  expect(sheet.shown).toBe(true)
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(lastSheet().items.map((i) => i.type)).toEqual(['me', 'answer'])
})

it('shows a short reply as a result card with what was heard', () => {
  const { s, sheet, cards, lastCards } = make()
  s.heard({ text: '크롬 켜줘', final: true })
  s.present(bubble('크롬을 열었어요'), reply)
  expect(sheet.shown).toBe(false)
  expect(cards.shown).toBe(true)
  expect(lastCards().cards[0]).toMatchObject({ kind: 'result', title: '크롬을 열었어요', heard: '크롬 켜줘' })
  s.present(bubble('다음'), reply)
  expect(lastCards().cards.at(-1)).not.toHaveProperty('heard')
})

it('forgets what was heard when the work for it ends without showing anything', () => {
  const { s, lastCards } = make()
  s.heard({ text: '폴더 열어줘', final: true })
  s.state('working')
  s.state('idle')
  s.present(bubble('다음'), reply)
  expect(lastCards().cards[0]).not.toHaveProperty('heard')
})

it('live text and Haru’s own notes are not what the user said', () => {
  const { s, lastCards } = make()
  s.heard({ text: '크', final: false })
  s.heard({ text: '잘 못 들었어요', final: true, note: true })
  s.present(bubble('a'), reply)
  expect(lastCards().cards[0]).not.toHaveProperty('heard')
})

it('adds a short reply as a line while the sheet is open', () => {
  const { s, at, lastSheet } = make()
  s.present(long, reply)
  at(5_000)
  s.heard({ text: '크롬 켜줘', final: true })
  expect(lastSheet().items.map((i) => i.type)).toEqual(['answer', 'me'])
  s.present(bubble('열었어요'), reply)
  expect(lastSheet().items.map((i) => i.type)).toEqual(['answer', 'me', 'line'])
})

it('a short confirm is a card while the sheet is closed, and stands in the sheet while it is open', () => {
  const { s, sheet, lastSheet, lastCards } = make()
  s.present(confirm, reply)
  expect(sheet.shown).toBe(false)
  expect(lastCards().cards[0]).toMatchObject({ kind: 'confirm', expiresAt: 30_000 })
  s.present(long, reply)
  expect(lastCards().cards).toEqual([])
  s.present(confirm, reply)
  expect(answers(lastSheet())).toEqual(['yes', 'no'])
})

it('collapses a long notice into a card and opens it on expand', () => {
  const { s, sheet, lastSheet, lastCards } = make()
  s.present(longCard, notice)
  expect(sheet.shown).toBe(false)
  const c = lastCards().cards[0]
  expect(c).toMatchObject({ kind: 'collapsed', title: '오늘 메일' })
  expect(s.act('cards', c.n, `expand:${c.n}`)).toBeNull()
  expect(sheet.shown).toBe(true)
  expect(lastSheet().items).toMatchObject([{ type: 'card', card: { title: '오늘 메일' } }])
  expect(lastCards().cards).toHaveLength(0)
})

it('titles a long line by its beginning', () => {
  const { s, lastCards } = make()
  s.present(long, notice)
  expect(lastCards().cards[0].title).toBe(`${'x'.repeat(44)}…`)
  s.present(bubble('첫 줄\n둘째 줄'), notice)
  expect(lastCards().cards[1].title).toBe('첫 줄')
})

it('a notice stays a card while the sheet is open', () => {
  const { s, lastSheet, lastCards } = make()
  s.present(long, reply)
  s.present(bubble('서버가 켜졌어요'), notice)
  expect(lastSheet().items).toHaveLength(1)
  expect(lastCards().cards[0].kind).toBe('notice')
})

it('moves a waiting confirm to the stack when the sheet closes', () => {
  const { s, sheet, at, lastCards } = make()
  s.present(long, reply)
  s.present(confirm, reply)
  s.foreground({ hwnd: 5, own: false })
  at(10_000)
  s.foreground({ hwnd: 999, own: false })
  expect(sheet.shown).toBe(false)
  expect(lastCards().cards[0]).toMatchObject({ kind: 'confirm', expiresAt: 30_000 })
})

it('a moved choice opens again with the time it had left', () => {
  const { s, at, lastSheet, lastCards } = make()
  s.present(files, reply)
  at(10_000)
  s.closeSheet()
  at(15_000)
  const { n } = lastCards().cards[0]
  s.act('cards', n, `expand:${n}`)
  expect(lastSheet().items.at(-1)).toMatchObject({ waitingUntil: 30_000 })
  expect(lastCards().cards).toEqual([])
})

it('only one question can be answered, wherever the older one stands', () => {
  const { s, lastSheet, lastCards } = make()
  s.present(long, reply)
  s.present(confirm, reply)
  s.closeSheet()
  s.present(confirm, reply)
  expect(lastCards().cards.filter((c) => c.actions.some((a) => a.id === 'yes'))).toHaveLength(1)
  s.openSheet()
  expect(answers(lastSheet())).toEqual([])
})

it('a notice settles an older question too, as the orchestrator does', () => {
  const { s, lastCards } = make()
  s.present(confirm, reply)
  s.present(bubble('알림'), notice)
  expect(lastCards().cards.map((c) => c.kind)).toEqual(['notice'])
})

it("ignores Haru's own windows in front", () => {
  const { s, sheet } = make()
  s.present(long, reply)
  s.foreground({ hwnd: 5, own: false })
  s.foreground({ hwnd: 1, own: true })
  expect(sheet.shown).toBe(true)
  s.foreground({ hwnd: 5, own: false })
  expect(sheet.shown).toBe(true)
})

it('does not close on foreground changes while pinned or working', () => {
  const { s, sheet, at } = make()
  s.present(long, reply)
  s.foreground({ hwnd: 5, own: false })
  s.state('working')
  s.foreground({ hwnd: 6, own: false })
  s.state('idle')
  at(2_000)
  s.foreground({ hwnd: 7, own: false })
  expect(sheet.shown).toBe(true)
  at(10_000)
  s.foreground({ hwnd: 7, own: false })
  expect(sheet.shown).toBe(true)
  s.pin(true)
  s.foreground({ hwnd: 8, own: false })
  s.pin(false)
  s.foreground({ hwnd: 8, own: false })
  expect(sheet.shown).toBe(true)
})

it('closes on a foreground change otherwise and unpins', () => {
  const { s, sheet, lastSheet, at } = make()
  at(60_000)
  s.present(long, reply)
  s.foreground({ hwnd: 5, own: false })
  s.foreground({ hwnd: 6, own: false })
  expect(sheet.shown).toBe(false)
  s.openSheet()
  s.pin(true)
  expect(lastSheet().pinned).toBe(true)
  expect(s.closeSheet()).toBe(true)
  expect(s.closeSheet()).toBe(false)
  s.openSheet()
  expect(lastSheet().pinned).toBe(false)
})

it('keeps the character hidden while hidden', () => {
  const { s, cards, character, at } = make()
  s.setHidden(true)
  expect(character.shown).toBe(false)
  s.present(bubble('알림'), notice)
  expect(cards.shown).toBe(true)
  expect(character.shown).toBe(false)
  at(10_000)
  s.tick()
  expect(cards.shown).toBe(false)
  expect(character.shown).toBe(false)
  s.setHidden(false)
  expect(character.shown).toBe(true)
})

it('holds back plain notices during full screen but not priority ones, questions or replies', () => {
  const { s, lastCards } = make()
  const titles = (): string[] => lastCards().cards.map((c) => c.title)
  s.fullscreen(true)
  s.present(bubble('메일'), notice)
  expect(titles()).toEqual([])
  s.present(bubble('타이머'), { from: 'notice', priority: true })
  s.present(bubble('결과'), reply)
  s.present(confirm, notice)
  expect(titles()).toEqual(['포트 끌까요?', '타이머', '결과'])
  s.fullscreen(false)
  // the question that came meanwhile is still the orchestrator's: the late notice leaves it alone
  expect(titles()).toEqual(['포트 끌까요?', '타이머', '메일', '결과'])
})

it('reopens on the new screen after a drag', () => {
  const { s, sheet, moveTo } = make()
  s.present(long, reply)
  s.dragStart()
  expect(sheet.shown).toBe(false)
  s.present(bubble('한 줄'), reply)
  expect(sheet.shown).toBe(false)
  moveTo({ x: 2000, y: 500 }, { x: 1920, y: 0, width: 2560, height: 1400 })
  s.dragEnd()
  expect(sheet.shown).toBe(true)
  expect(sheet.bounds.x).toBe(1920 + 12)
})

it('the character goes into the open sheet and back home', () => {
  const { s, character, lastSheet } = make()
  s.present(bubble('a'), reply)
  expect(character.home).toBe(true)
  s.present(long, reply)
  expect(character.home).toBe(false)
  expect(lastSheet().character).toBe('in')
  s.closeSheet()
  expect(character.home).toBe(true)
  expect(lastSheet().character).toBe('out')
})

it('the character is home while it is dragged, also when a sheet opens meanwhile', () => {
  const { s, character } = make()
  s.dragStart()
  s.present(long, reply)
  expect(character.home).toBe(true)
  s.dragEnd()
  expect(character.home).toBe(false)
})

it('a hidden character is not in the sheet either', () => {
  const { s, lastSheet } = make()
  s.setHidden(true)
  s.present(long, reply)
  expect(lastSheet().character).toBe('hidden')
  s.setHidden(false)
  expect(lastSheet().character).toBe('in')
})

it('keeps the cards beside the sheet', () => {
  const { s, cards } = make()
  s.present(bubble('a'), reply)
  expect(cards.bounds.x).toBe(1920 - 12 - 320)
  s.present(long, reply)
  expect(cards.bounds.x).toBe(1920 - 12 - 380 - 12 - 320)
})

it('a height measured before the sheet was emptied or opened again does not count', () => {
  const { s, sheet, lastSheet } = make()
  s.present(long, reply)
  const before = lastSheet().round
  s.newChat()
  s.sheetHeight(600, before)
  expect(sheet.bounds.height).toBe(120)
  s.sheetHeight(200, lastSheet().round)
  expect(sheet.bounds.height).toBe(200)
  const old = lastSheet().round
  s.closeSheet()
  s.present(long, reply)
  s.sheetHeight(600, old)
  expect(sheet.bounds.height).toBe(120)
})

it('only grows the sheet while it is open', () => {
  const { s, sheet } = make()
  s.present(long, reply)
  s.sheetHeight(300)
  s.sheetHeight(200)
  expect(sheet.bounds.height).toBe(300)
  s.closeSheet()
  s.openSheet()
  s.sheetHeight(200)
  expect(sheet.bounds.height).toBe(200)
})

it('says it listens while Haru stays beside the user or records', () => {
  const { s, lastSheet } = make()
  s.present(long, reply)
  expect(lastSheet().listening).toBe(false)
  s.beside(true)
  expect(lastSheet().listening).toBe(true)
  s.beside(false)
  s.state('listening')
  expect(lastSheet().listening).toBe(true)
  s.state('working')
  expect(lastSheet()).toMatchObject({ listening: false, working: true, canStop: false })
})

it('clears a stale conversation when the sheet opens again', () => {
  const { s, sheet, at } = make()
  s.present(long, reply)
  s.closeSheet()
  at(600_000)
  s.openSheet()
  expect(sheet.shown).toBe(false)
})

it('starts over in an open sheet after ten quiet minutes', () => {
  const { s, at, lastSheet } = make()
  s.present(long, reply)
  at(600_000)
  s.present(bubble('새로'), reply)
  expect(lastSheet().items).toMatchObject([{ type: 'line', text: '새로' }])
})

it('a new chat empties the sheet and lets it shrink', () => {
  const { s, sheet, lastSheet } = make()
  s.present(long, reply)
  s.sheetHeight(500)
  s.newChat()
  s.present(bubble('새로 시작해요'), reply)
  s.sheetHeight(150)
  expect(lastSheet().items).toHaveLength(1)
  expect(sheet.bounds.height).toBe(150)
})

it('sends the font size and pin state with the sheet', () => {
  const { s, setFont, lastSheet } = make()
  s.present(long, reply)
  setFont(16)
  s.refresh()
  expect(lastSheet()).toMatchObject({ fontPx: 16, pinned: false, edge: 'right' })
})

it('shows work under way without touching a waiting question', () => {
  const { s, lastCards } = make()
  s.present(confirm, reply)
  s.present({ kind: 'progress', id: 'agent', title: '정리' }, notice)
  expect(lastCards().cards.map((c) => c.kind)).toEqual(['confirm', 'progress'])
})

it('passes a button on once: a pressed question leaves at once', () => {
  const { s, lastCards } = make()
  s.present(confirm, reply)
  const { n } = lastCards().cards[0]
  expect(s.act('cards', n, 'yes')).toBe('yes')
  expect(lastCards().cards).toEqual([])
  expect(s.act('cards', n, 'yes')).toBeNull()
})

it('a button the sheet no longer has does nothing', () => {
  const { s, lastSheet } = make()
  s.present(files, reply)
  const { id } = lastSheet().items[0]
  expect(s.act('sheet', id, 'pick:0')).toBe('pick:0')
  expect(s.act('sheet', id, 'pick:0')).toBeNull()
})

it('a question in the sheet loses its buttons when its time is up', () => {
  const { s, at, lastSheet } = make()
  s.present(files, reply)
  at(30_000)
  s.tick()
  expect(answers(lastSheet())).toEqual([])
})

it('"됐어" closes the sheet, or the short cards when it is closed', () => {
  const { s, sheet, lastCards } = make()
  s.present(long, reply)
  s.present(bubble('알림'), notice)
  s.dismissShown()
  expect(sheet.shown).toBe(false)
  expect(lastCards().cards).toHaveLength(1)
  s.present({ kind: 'progress', id: 'agent', title: '정리' }, notice)
  s.dismissShown()
  expect(lastCards().cards.map((c) => c.kind)).toEqual(['progress'])
})

it('a sentence that comes just after its early result goes with it', () => {
  const { s, at, lastCards, lastSheet } = make()
  s.present(bubble('크롬을 열었어요'), reply)
  at(900)
  s.heard({ text: '크롬 켜줘', final: true })
  expect(lastCards().cards[0]).toMatchObject({ title: '크롬을 열었어요', heard: '크롬 켜줘' })
  s.present(long, reply)
  expect(lastSheet().items.map((i) => i.type)).toEqual(['answer'])
  at(1_500)
  s.heard({ text: '설명해줘', final: true })
  expect(lastSheet().items.map((i) => i.type)).toEqual(['me', 'answer'])
  at(9_000)
  s.heard({ text: '다음', final: true })
  expect(lastSheet().items.map((i) => i.type)).toEqual(['me', 'answer', 'me'])
})

it('the next sentence in the open sheet comes after the last reply, however soon it is said', () => {
  const { s, at, lastSheet } = make()
  s.present(long, reply)
  at(9_000)
  s.heard({ text: '글자 크게', final: true })
  s.present(bubble('글자 크기 16'), reply)
  at(9_800)
  s.heard({ text: '글자 작게', final: true })
  expect(lastSheet().items.map((i) => i.type)).toEqual(['answer', 'me', 'line', 'me'])
})

it('what a delegated job ended with stays until it is pressed, also after 됐어', () => {
  const { s, at, lastCards } = make()
  const done = { kind: 'card', title: '스크린샷 정리 끝났어요', rows: [{ label: '1', value: 'a.md' }], holdMs: 10_000, keep: true } as const
  s.present({ ...done, rows: [...done.rows] }, { from: 'notice' })
  at(600_000)
  s.tick()
  s.dismissShown()
  expect(lastCards().cards.map((c) => c.title)).toEqual(['스크린샷 정리 끝났어요'])
  const { n } = lastCards().cards[0]
  s.act('cards', n, `dismiss:${n}`)
  expect(lastCards().cards).toEqual([])
})

it('the time of new cards runs again once the last card under the pointer is gone', () => {
  const { s, at, lastCards } = make()
  s.present(bubble('a'), reply)
  s.cardsHover(true)
  const { n } = lastCards().cards[0]
  s.act('cards', n, `dismiss:${n}`)
  s.present(bubble('b'), reply)
  at(4_000)
  s.tick()
  expect(lastCards().cards).toEqual([])
})
