import { expect, test } from 'vitest'
import { matchEvents, parseDeleteEvent, parseMoveEvent } from '../../src/main/google/eventEdit'
import type { CalEvent } from '../../src/main/google/calendar'

const now = new Date(2026, 11, 7, 10, 0)

test('parseMoveEvent: the destination is the date and time just before 로', () => {
  expect(parseMoveEvent('치과 일정 4시로 옮겨줘', now)).toEqual({ words: ['치과'], date: null, time: '16:00' })
  expect(parseMoveEvent('내일 회의 모레로 옮겨줘', now)).toEqual({ words: ['회의'], date: '2026-12-09', time: null, on: '2026-12-08' })
  expect(parseMoveEvent('팀 미팅 목요일 오후 3시로 바꿔줘', now)).toEqual({
    words: ['팀', '미팅'],
    date: '2026-12-10',
    time: '15:00'
  })
  expect(parseMoveEvent('치과 약속을 4시 30분으로 미뤄줘', now)).toEqual({ words: ['치과'], date: null, time: '16:30' })
  expect(parseMoveEvent('치과 약속 30분 미뤄줘', now)).toEqual({ words: ['치과'], date: null, time: null, shiftMinutes: 30 })
  expect(parseMoveEvent('회의 이틀 당겨줘', now)).toEqual({ words: ['회의'], date: null, time: null, shiftMinutes: -2880 })
  expect(parseMoveEvent('치과 옮겨줘', now)).toBeNull()
  expect(parseMoveEvent('4시로 옮겨줘', now)).toBeNull()
  expect(parseMoveEvent('크롬 왼쪽으로 옮겨줘', now)).toBeNull()
})

test('parseDeleteEvent needs an event word', () => {
  expect(parseDeleteEvent('치과 일정 지워줘')).toEqual({ words: ['치과'] })
  expect(parseDeleteEvent('내일 치과 약속 취소해줘', now)).toEqual({ words: ['치과'], on: '2026-12-08' })
  expect(parseDeleteEvent('팀 회의 삭제해줘')).toEqual({ words: ['팀', '회의'] })
  for (const t of ['취소', '취소해줘', '타이머 취소해줘', '그거 지워줘', '서버 꺼줘', '일정 지워줘', '집중 모드 묶음 지워줘'])
    expect(parseDeleteEvent(t)).toBeNull()
})

test('matchEvents: every word in the title, spaces ignored', () => {
  const ev = (id: string, title: string): CalEvent => ({ id, title, start: now, end: now, allDay: false })
  const all = [ev('a', '치과 예약'), ev('b', '팀미팅'), ev('c', '팀 회식')]
  expect(matchEvents(all, ['치과']).map((e) => e.id)).toEqual(['a'])
  expect(matchEvents(all, ['팀', '미팅']).map((e) => e.id)).toEqual(['b'])
  expect(matchEvents(all, ['팀']).map((e) => e.id)).toEqual(['b', 'c'])
  expect(matchEvents(all, ['치과', '회식'])).toEqual([])
})
