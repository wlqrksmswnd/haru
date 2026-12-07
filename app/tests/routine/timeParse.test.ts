import { expect, test } from 'vitest'
import { parseLaterCommand, parseReminder } from '../../src/main/routine/timeParse'

const now = new Date(2026, 11, 7, 10, 0) // Monday
const at = (h: number, m = 0, d = 7): number => new Date(2026, 11, d, h, m).getTime()

test('parseReminder: relative and absolute times with labels', () => {
  expect(parseReminder('10분 뒤에 알려줘', now)).toEqual({ at: at(10, 10), label: '', inMs: 600_000 })
  expect(parseReminder('10분 후에 라면 알려줘', now)).toEqual({ at: at(10, 10), label: '라면', inMs: 600_000 })
  expect(parseReminder('30초 타이머', now)).toEqual({ at: now.getTime() + 30_000, label: '', inMs: 30_000 })
  expect(parseReminder('타이머 5분 맞춰줘', now)).toEqual({ at: at(10, 5), label: '', inMs: 300_000 })
  expect(parseReminder('1시간 반 뒤에 빨래 꺼내라고 알려줘', now)).toEqual({ at: at(11, 30), label: '빨래 꺼내기', inMs: 5_400_000 })
  expect(parseReminder('3시에 회의 알려줘', now)).toEqual({ at: at(15), label: '회의' })
  expect(parseReminder('오전 9시에 깨워줘', now)).toEqual({ at: at(9, 0, 8), label: '' }) // 지났으니 내일
  expect(parseReminder('내일 아침 9시에 약 먹으라고 알려줘', now)).toEqual({ at: at(9, 0, 8), label: '약 먹기' })
  expect(parseReminder('다음 달 1일 9시에 알려줘', now)).toEqual({ tooFar: true })
})

test('parseReminder: Korean numbers, minutes and seconds together, the end of the day', () => {
  expect(parseReminder('십오 분 뒤에 알려줘', now)).toEqual({ at: at(10, 15), label: '', inMs: 900_000 })
  expect(parseReminder('한 시간 뒤에 알려줘', now)).toEqual({ at: at(11), label: '', inMs: 3_600_000 })
  expect(parseReminder('1시간 30분 뒤에 알려줘', now)).toEqual({ at: at(11, 30), label: '', inMs: 5_400_000 })
  expect(parseReminder('3분 30초 타이머 맞춰줘', now)).toEqual({ at: at(10, 3) + 30_000, label: '', inMs: 210_000 })
  const late = new Date(2026, 11, 7, 23, 50)
  expect(parseReminder('20분 뒤에 알려줘', late)).toEqual({ at: at(0, 10, 8), label: '', inMs: 1_200_000 }) // 자정 넘김
  const at301 = new Date(2026, 11, 7, 15, 1)
  expect(parseReminder('3시에 알려줘', at301)).toEqual({ at: at(15, 0, 8), label: '' }) // 다음 날 3시
})

test('parseReminder: not a reminder', () => {
  for (const t of ['오늘 일정 알려줘', '리액트 최신 버전 알려줘', '3시에 회의 잡아줘', '포트 3000 알려줘', '알려줘', '10분', 'Claude Code 알림 켜줘', '할 일 앱 켜줘'])
    expect(parseReminder(t, now), t).toBeNull()
})

test('parseLaterCommand', () => {
  expect(parseLaterCommand('10분 뒤에 서버 켜줘')).toBe(true)
  expect(parseLaterCommand('한 시간 후에 크롬 꺼줘')).toBe(true)
  expect(parseLaterCommand('10분 뒤에 알려줘')).toBe(false)
  expect(parseLaterCommand('서버 켜줘')).toBe(false)
})
