import { expect, it } from 'vitest'
import type { Presentation } from '../../src/main/commands/types'
import { CardStack } from '../../src/main/ui/cardStack'
import type { CardP } from '../../src/main/ui/sheetModel'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const confirm: CardP = {
  kind: 'card',
  title: '포트 끌까요?',
  rows: [{ label: '', value: '3000' }],
  actions: [
    { id: 'yes', label: '끄기' },
    { id: 'no', label: '아니' }
  ]
}
const files: CardP = {
  kind: 'card',
  title: '파일',
  rows: [{ label: '1', value: 'a.txt' }],
  actions: [{ id: 'pick:0', label: '1' }]
}

function make() {
  let t = 0
  const s = new CardStack(
    () => t,
    () => 4_000
  )
  return { s, at: (ms: number) => (t = ms), cards: () => s.view().cards }
}

it('orders confirm, progress, notices, results', () => {
  const { s, cards } = make()
  s.result(bubble('r'))
  s.notice(bubble('n'))
  s.progress({ kind: 'progress', id: 'a', title: 'p' })
  s.confirm(confirm, 30_000)
  expect(cards().map((k) => k.kind)).toEqual(['confirm', 'progress', 'notice', 'result'])
})

it('shows five and counts the rest', () => {
  const { s } = make()
  for (let i = 0; i < 7; i++) s.notice(bubble(`${i}`))
  expect(s.view().cards).toHaveLength(5)
  expect(s.view().more).toBe(2)
})

it('updates a progress card by id and removes it when done', () => {
  const { s, cards } = make()
  s.progress({ kind: 'progress', id: 'agent', title: 'a' })
  const n = cards()[0].n
  s.progress({ kind: 'progress', id: 'agent', title: 'b', detail: '2분째' })
  expect(cards()).toMatchObject([{ n, title: 'b', detail: '2분째', expiresAt: null }])
  s.progress({ kind: 'progress', id: 'agent', title: 'b', done: true })
  expect(cards()).toEqual([])
  s.progress({ kind: 'progress', id: 'gone', title: 'x', done: true })
  expect(cards()).toEqual([])
})

it('expires results after the result time, notices after holdMs or ten seconds, confirms after their time left', () => {
  const { s, at, cards } = make()
  s.result(bubble('r'))
  s.notice(bubble('n'))
  s.notice({ kind: 'bubble', text: 'held', holdMs: 600_000 })
  s.confirm(confirm, 20_000)
  at(3_999)
  expect(s.expire()).toBe(false)
  at(4_000)
  expect(s.expire()).toBe(true)
  expect(cards().map((c) => c.title)).toEqual(['포트 끌까요?', 'n', 'held'])
  at(10_000)
  s.expire()
  expect(cards().map((c) => c.title)).toEqual(['포트 끌까요?', 'held'])
  at(20_000)
  s.expire()
  expect(cards().map((c) => c.title)).toEqual(['held'])
})

it('never expires progress or collapsed cards', () => {
  const { s, at, cards } = make()
  s.progress({ kind: 'progress', id: 'a', title: 'p' })
  s.collapsed('긴 글', bubble('x'.repeat(60)))
  at(10_000_000)
  expect(s.expire()).toBe(false)
  expect(cards()).toHaveLength(2)
})

it('pauses while hovered', () => {
  const { s, at, cards } = make()
  s.result(bubble('r'))
  at(1_000)
  s.hover(true)
  at(9_000)
  expect(s.expire()).toBe(false)
  s.hover(false)
  expect(cards()[0].expiresAt).toBe(12_000)
})

it('does not stretch the time of a confirm while hovered: the question itself runs out', () => {
  const { s, at, cards } = make()
  s.confirm(confirm, 30_000)
  at(1_000)
  s.hover(true)
  at(30_000)
  expect(s.expire()).toBe(true)
  expect(cards()).toEqual([])
})

it('a card that arrives while hovered gets its whole time after the pointer leaves', () => {
  const { s, at, cards } = make()
  s.hover(true)
  at(5_000)
  s.result(bubble('r'))
  at(8_000)
  s.hover(false)
  expect(cards()[0].expiresAt).toBe(12_000)
})

it('keeps the full presentation behind a collapsed card', () => {
  const { s, cards } = make()
  const p = bubble('x'.repeat(60))
  const n = s.collapsed('✓ 스크린샷 정리 끝났어요', p)
  expect(s.full(n)).toEqual({ p, leftMs: null, live: true })
  expect(cards()[0]).toMatchObject({ kind: 'collapsed', actions: [{ id: `expand:${n}`, label: '보기' }] })
  expect(s.full(99)).toBeNull()
})

it('gives a waiting card back with the time it has left', () => {
  const { s, at } = make()
  s.confirm(files, 20_000)
  at(5_000)
  expect(s.full(s.view().cards[0].n)).toEqual({ p: files, leftMs: 15_000, live: true })
})

it('a choice card asks to be opened, a short confirm answers on the card', () => {
  const { s, cards } = make()
  s.confirm(files, 30_000)
  expect(cards()[0].actions).toEqual([{ id: `expand:${cards()[0].n}`, label: '보기' }])
  s.settle()
  s.confirm(confirm, 30_000)
  expect(cards()[0]).toMatchObject({ rows: confirm.rows, actions: confirm.actions })
})

it('a confirm with more than the card shows can be opened too', () => {
  const { s, cards } = make()
  const long: CardP = { ...confirm, rows: ['1', '2', '3', '4'].map((value) => ({ label: '', value })) }
  s.confirm(long, 30_000)
  expect(cards()[0].rows).toHaveLength(2)
  expect(cards()[0].actions.map((a) => a.id)).toEqual([`expand:${cards()[0].n}`, 'yes', 'no'])
})

it('adds cancel to a progress card that has one', () => {
  const { s, cards } = make()
  s.progress({ kind: 'progress', id: 'agent', title: 'a', cancel: 'agentCancel' })
  expect(cards()[0].actions).toEqual([{ id: 'agentCancel', label: '취소' }])
})

it('a notice with a click becomes a button', () => {
  const { s, cards } = make()
  s.notice({ kind: 'bubble', text: 'blog: 끝났어요', onClick: 'showClaude', tone: 'warning' })
  expect(cards()[0]).toMatchObject({ tone: 'warning', actions: [{ id: 'showClaude', label: '보기' }] })
})

it('settling drops waiting cards and the buttons of the last answer', () => {
  const { s, cards } = make()
  s.confirm(confirm, 30_000)
  s.confirm(files, 30_000)
  s.result({ ...confirm, title: '답', actions: [{ id: 'copy', label: '복사' }, { id: 'agent:1', label: '열기' }] })
  const n = s.collapsed('긴 선택', files)
  s.settle()
  expect(cards().map((c) => c.kind)).toEqual(['collapsed', 'result'])
  expect(cards()[1].actions.map((a) => a.id)).toEqual(['agent:1'])
  expect(s.full(n)).toMatchObject({ live: false })
})

it('a choice behind a collapsed card stops taking an answer after thirty seconds', () => {
  const { s, at } = make()
  const n = s.collapsed('파일', files)
  at(12_000)
  expect(s.full(n)).toMatchObject({ leftMs: 18_000 })
  at(40_000)
  expect(s.full(n)).toMatchObject({ leftMs: 0 })
})

it('shows what was heard, and short rows under a title', () => {
  const { s, cards } = make()
  s.result({ kind: 'card', title: '볼륨', rows: [{ label: '지금', value: '40%' }] }, '볼륨 몇이야')
  expect(cards()[0]).toMatchObject({ title: '볼륨', heard: '볼륨 몇이야', rows: [{ label: '지금', value: '40%' }] })
})

it('removes one card or all short ones', () => {
  const { s, cards } = make()
  s.result(bubble('a'))
  s.notice(bubble('b'))
  s.remove(cards()[0].n)
  expect(cards().map((c) => c.title)).toEqual(['a'])
  s.progress({ kind: 'progress', id: 'a', title: 'p' })
  s.dropShort()
  expect(cards().map((c) => c.title)).toEqual(['p'])
})

it('a result with a button stays long enough to press it', () => {
  const { s, cards } = make()
  s.result({ kind: 'card', title: '16 × 5 = 80', rows: [], actions: [{ id: 'copy', label: '복사' }] })
  expect(cards()[0].expiresAt).toBe(10_000)
})
