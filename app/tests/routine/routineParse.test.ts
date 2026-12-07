import { expect, test } from 'vitest'
import { parseRoutine } from '../../src/main/routine/routineParse'

test('days, time and body', () => {
  expect(parseRoutine('평일 8시마다 일정 요약해줘')).toEqual({ days: [1, 2, 3, 4, 5], time: '08:00', body: '일정 요약해줘' })
  expect(parseRoutine('매일 아침 9시에 메일 확인해줘')).toEqual({ days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', body: '메일 확인해줘' })
  expect(parseRoutine('월요일마다 오전 10시 반에 bookdam 서버 켜줘')).toEqual({ days: [1], time: '10:30', body: 'bookdam 서버 켜줘' })
  expect(parseRoutine('주말마다 밤 11시에 스포티파이 꺼줘')).toEqual({ days: [0, 6], time: '23:00', body: '스포티파이 꺼줘' })
  expect(parseRoutine('월수금 7시마다 크롬 켜줘')).toEqual({ days: [1, 3, 5], time: '07:00', body: '크롬 켜줘' })
  expect(parseRoutine('화요일이랑 목요일마다 저녁 6시에 오늘 일정 보여줘')).toEqual({ days: [2, 4], time: '18:00', body: '오늘 일정 보여줘' })
})

test('not a routine', () => {
  for (const t of ['8시에 알려줘', '평일에 서버 켜줘', '매일 서버 켜줘', '3시에 회의 잡아줘', '월요일 3시에 회의 잡아줘', '평일 8시마다', '오늘 일정 알려줘'])
    expect(parseRoutine(t), t).toBeNull()
})
