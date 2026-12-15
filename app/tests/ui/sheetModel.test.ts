import { expect, it } from 'vitest'
import type { Presentation } from '../../src/main/commands/types'
import { isSheetWorthy, SheetModel } from '../../src/main/ui/sheetModel'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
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
  actions: [
    { id: 'pick:0', label: '1' },
    { id: 'reveal:0', label: '폴더' }
  ]
}

function make() {
  let t = 0
  const m = new SheetModel(() => t)
  return { m, at: (ms: number) => (t = ms) }
}
const ids = (m: SheetModel): string[][] =>
  m.items().map((i) => (i.type === 'card' ? (i.card.actions ?? []).map((a) => a.id) : []))

it('sends long, multi-line, choice and log presentations to the sheet', () => {
  expect(isSheetWorthy(bubble('크롬을 열었어요'))).toBe(false)
  expect(isSheetWorthy(bubble('x'.repeat(44)))).toBe(false)
  expect(isSheetWorthy(bubble('x'.repeat(45)))).toBe(true)
  expect(isSheetWorthy(bubble('한 줄\n두 줄'))).toBe(true)
  expect(isSheetWorthy(files)).toBe(true)
  expect(isSheetWorthy(confirm)).toBe(false)
  const rows = (values: string[]): Presentation => ({ kind: 'card', title: 't', rows: values.map((value) => ({ label: '', value })) })
  expect(isSheetWorthy(rows(['1', '2']))).toBe(false)
  expect(isSheetWorthy(rows(['1', '2', '3']))).toBe(true)
  expect(isSheetWorthy(rows(['x'.repeat(45)]))).toBe(true)
  expect(isSheetWorthy({ kind: 'log', title: 'dev', lines: [], running: true })).toBe(true)
  expect(isSheetWorthy({ kind: 'progress', id: 'a', title: 't' })).toBe(false)
})

it('adds a short bubble as a line and a long one as an answer', () => {
  const { m } = make()
  m.me('크롬 켜줘')
  m.add(bubble('크롬을 열었어요'))
  m.add({ ...bubble('x'.repeat(60)), tone: 'danger' } as Presentation)
  expect(m.items()).toMatchObject([
    { type: 'me', text: '크롬 켜줘' },
    { type: 'line', text: '크롬을 열었어요' },
    { type: 'answer', text: 'x'.repeat(60), tone: 'danger' }
  ])
})

it('replaces a log with the same title instead of adding another', () => {
  const { m } = make()
  m.add({ kind: 'log', title: 'blog', lines: ['a'], running: true })
  m.add(bubble('b'))
  m.add({ kind: 'log', title: 'blog', lines: ['a', 'c'], running: false })
  m.add({ kind: 'log', title: 'haru', lines: [], running: true })
  expect(m.items().map((i) => (i.type === 'log' ? `${i.log.title}:${i.log.lines.length}` : i.type))).toEqual(['line', 'blog:2', 'haru:0'])
})

it('clears after ten quiet minutes', () => {
  const { m, at } = make()
  m.add(bubble('a'))
  at(599_999)
  expect(m.clearIfStale()).toBe(false)
  at(600_000)
  expect(m.clearIfStale()).toBe(true)
  expect(m.items()).toEqual([])
  expect(m.clearIfStale()).toBe(false)
})

it('marks a confirm as waiting and hands it over with the time left', () => {
  const { m, at } = make()
  m.add(confirm)
  expect(m.items()[0]).toMatchObject({ type: 'card', waitingUntil: 30_000 })
  at(10_000)
  expect(m.takeWaiting()).toEqual([{ card: confirm, leftMs: 20_000 }])
  expect(m.items()[0]).toMatchObject({ waitingUntil: null })
  expect(m.takeWaiting()).toEqual([])
})

it('a choice card waits too', () => {
  const { m } = make()
  m.add(files)
  expect(m.takeWaiting()).toHaveLength(1)
})

it('takes the buttons off an answered card, so an old yes never answers a newer question', () => {
  const { m } = make()
  m.add(confirm)
  expect(ids(m)).toEqual([['yes', 'no']])
  m.resolveWaiting()
  m.add(confirm)
  expect(ids(m)).toEqual([[], ['yes', 'no']])
})

it('keeps buttons that mean the same later, drops those of the last answer', () => {
  const { m } = make()
  m.add({
    kind: 'card',
    title: '맡긴 일',
    rows: [],
    actions: [
      { id: 'agent:1', label: '열기' },
      { id: 'copy', label: '복사' },
      { id: 'open:0', label: '출처' }
    ]
  })
  expect(ids(m)).toEqual([['agent:1', 'copy', 'open:0']])
  m.resolveWaiting()
  expect(ids(m)).toEqual([['agent:1']])
})

it('a confirm stops waiting when its time is up', () => {
  const { m, at } = make()
  m.add(confirm)
  at(29_999)
  expect(m.expire()).toBe(false)
  at(30_000)
  expect(m.expire()).toBe(true)
  expect(ids(m)).toEqual([[]])
  expect(m.takeWaiting()).toEqual([])
})

it('takes back a card with the time it has left', () => {
  const { m } = make()
  m.add(confirm, { leftMs: 5_000 })
  expect(m.items()[0]).toMatchObject({ waitingUntil: 5_000 })
  const old = make().m
  old.add(confirm, { leftMs: 0 })
  expect(ids(old)).toEqual([[]])
})

it('copies the last answer and the last code block', () => {
  const { m } = make()
  expect(m.copyText('answer')).toBeNull()
  const text = '설치는\n```bash\nnpm i\n```\n끝'
  m.add(bubble(text))
  m.add(bubble('복사했어요'))
  expect(m.copyText('answer')).toBe(text)
  expect(m.copyText('code')).toBe('npm i')
})

it('copies the rows of an answer card, never a question to confirm', () => {
  const { m } = make()
  m.add({ kind: 'card', title: '일정', rows: [{ label: '14:00', value: '회의' }, { label: '', value: '끝' }] })
  m.add(confirm)
  expect(m.copyText('answer')).toBe('14:00 회의\n끝')
  expect(m.copyText('code')).toBeNull()
})
