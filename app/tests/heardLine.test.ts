import { expect, test } from 'vitest'
import { HeardLine, fitTail } from '../src/renderer/heardLine'

test('live text, then the final sentence that stays with its result', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '하루', final: false })
  expect(h.view()).toEqual({ text: '하루', mode: 'live' })
  h.heard({ text: '하루 서버 켜줘', final: true })
  expect(h.view()).toEqual({ text: '하루 서버 켜줘', mode: 'final' })
  h.heard({ text: '늦게 온 조각', final: false }) // final 뒤의 live는 버림
  expect(h.view()?.text).toBe('하루 서버 켜줘')
  h.presented() // 결과가 뜸: 결과가 닫힐 때까지 남음
  t.now = 60_000
  expect(h.view()?.mode).toBe('final')
  expect(h.nextCheckMs()).toBeNull()
  h.closed()
  expect(h.view()).toBeNull()
  // 결과가 5초 안에 안 오면 final은 3초 뒤(=8초) 사라짐
  h.heard({ text: '무슨 말', final: true })
  expect(h.nextCheckMs()).toBe(8_000)
  t.now = 60_000 + 7_999
  expect(h.view()).not.toBeNull()
  t.now = 60_000 + 8_000
  expect(h.view()).toBeNull()
  // null은 바로 지움
  h.heard({ text: '가', final: false })
  h.heard(null)
  expect(h.view()).toBeNull()
})

test('a new recording after the result starts a new line', () => {
  const h = new HeardLine(() => 0)
  h.heard({ text: '크롬 켜줘', final: true })
  h.presented()
  h.heard({ text: '다음', final: false })
  expect(h.view()).toEqual({ text: '다음', mode: 'live' })
  h.heard({ text: '다음 곡', final: true })
  h.closed()
  h.heard({ text: '또', final: false })
  expect(h.view()).toEqual({ text: '또', mode: 'live' })
})

test('the old result closing as the new one replaces it keeps the new sentence', () => {
  // onPresent closes the previous panel first, then shows the new result
  const h = new HeardLine(() => 0)
  h.heard({ text: '크롬 켜줘', final: true })
  h.closed()
  h.presented()
  expect(h.view()?.text).toBe('크롬 켜줘')
  h.closed()
  expect(h.view()).toBeNull()
})

test('a result shown with no sentence waiting changes nothing', () => {
  const h = new HeardLine(() => 0)
  h.presented()
  h.heard({ text: '하루', final: false })
  h.presented() // a notice during the recording
  expect(h.view()).toEqual({ text: '하루', mode: 'live' })
  h.closed()
  expect(h.view()).toEqual({ text: '하루', mode: 'live' })
})

test('fitTail keeps the end on one line', () => {
  expect(fitTail('가나다라마바사', 5)).toBe('…라마바사')
  expect(fitTail('줄\n바꿈', 10)).toBe('줄 바꿈')
  expect(fitTail('  짧은  말 ', 10)).toBe('짧은 말')
  expect(fitTail('<b>x</b>', 20)).toBe('<b>x</b>') // 글 그대로(textContent로만 넣음)
})

test('live text with no end goes 20 seconds after it last changed (voice paused for a game, or hung)', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '포트', final: false })
  t.now = 5_000
  h.heard({ text: '포트삼천', final: false })
  expect(h.nextCheckMs()).toBe(20_000)
  t.now = 24_999
  expect(h.view()?.text).toBe('포트삼천')
  t.now = 25_000
  expect(h.view()).toBeNull()
})

test('while Haru is working on the sentence it stays; the 8 seconds start when the work ends', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '하루 서버 켜줘', final: true })
  t.now = 1_000
  h.working(true)
  expect(h.nextCheckMs()).toBeNull()
  t.now = 60_000
  expect(h.view()?.text).toBe('하루 서버 켜줘')
  h.working(false)
  t.now = 67_999
  expect(h.view()).not.toBeNull()
  t.now = 68_000
  expect(h.view()).toBeNull()
})

test('a note has no "들은 말" prefix and goes after 4 seconds', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '곁에서 듣는 중', final: true, note: true })
  expect(h.noteView()).toEqual({ text: '곁에서 듣는 중' })
  expect(h.view()).toBeNull()
  expect(h.nextCheckMs()).toBe(4_000)
  t.now = 3_999
  expect(h.noteView()).not.toBeNull()
  t.now = 4_000
  expect(h.noteView()).toBeNull()
  expect(h.nextCheckMs()).toBeNull()
})

test('a note does not replace the sentence of the result on screen', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '크롬 켜줘', final: true })
  h.presented()
  h.heard({ text: '마이크가 끊겼어', final: true, note: true })
  expect(h.view()).toEqual({ text: '크롬 켜줘', mode: 'final' })
  expect(h.noteView()).toEqual({ text: '마이크가 끊겼어' }) // both visible
  expect(h.nextCheckMs()).toBe(4_000) // the pinned sentence has no timer of its own
  t.now = 4_000
  expect(h.noteView()).toBeNull() // the note goes, the sentence stays
  expect(h.view()).toEqual({ text: '크롬 켜줘', mode: 'final' })
  t.now = 60_000
  expect(h.view()?.mode).toBe('final')
  h.closed()
  expect(h.view()).toBeNull()
})

test('a note sits beside live text without clearing it; a newer note replaces the older', () => {
  const t = { now: 0 }
  const h = new HeardLine(() => t.now)
  h.heard({ text: '하루', final: false })
  h.heard({ text: '안내', final: true, note: true })
  expect(h.view()).toEqual({ text: '하루', mode: 'live' })
  expect(h.noteView()).toEqual({ text: '안내' })
  h.heard(null) // clears the line, not the note
  expect(h.noteView()).toEqual({ text: '안내' })
  t.now = 1_000
  h.heard({ text: '안내 둘', final: true, note: true }) // a newer note replaces the older and restarts its 4 seconds
  expect(h.noteView()).toEqual({ text: '안내 둘' })
  t.now = 4_999
  expect(h.noteView()).not.toBeNull()
  t.now = 5_000
  expect(h.noteView()).toBeNull()
})
