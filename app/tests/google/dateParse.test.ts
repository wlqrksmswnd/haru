import { describe, expect, it } from 'vitest'
import { isMailQuery, parseAddEvent, parseScheduleQuery } from '../../src/main/google/dateParse'

// Saturday 2026-12-05 10:00 local
const now = new Date(2026, 11, 5, 10, 0)

describe('parseAddEvent', () => {
  it.each([
    ['내일 오후 3시에 치과 일정 잡아줘', '치과', '2026-12-06', '15:00'],
    ['12월 10일 보고서 마감 추가해줘', '보고서 마감', '2026-12-10', ''],
    ['금요일에 장보기 할 일 넣어줘', '장보기 할 일', '2026-12-11', ''],
    ['다음 주 월요일 아침 9시 반 스탠드업 회의 등록해줘', '스탠드업 회의', '2026-12-07', '09:30'],
    ['3시에 치과 약속 잡아줘', '치과', '2026-12-05', '15:00'],
    ['9시에 운동 일정 추가', '운동', '2026-12-06', '09:00'],
    ['모레 저녁 7시 저녁 약속 잡아줘', '저녁', '2026-12-07', '19:00'],
    ['십이월 삼십일일 휴가 일정 추가해줘', '휴가', '2026-12-31', ''],
    ['내일 오후 세 시 반에 미팅 잡아줘', '미팅', '2026-12-06', '15:30'],
    ['내일 14:30 면접 일정 저장해줘.', '면접', '2026-12-06', '14:30'],
    ['8일 저녁 열 시 회의 추가해줘', '회의', '2026-12-08', '22:00'],
    ['1월 3일 여행 일정 만들어줘', '여행', '2027-01-03', ''],
    ['3일에 병원 일정 넣어줘', '병원', '2027-01-03', ''],
    ['일요일 낮 12시에 점심 약속을 잡아줘', '점심', '2026-12-06', '12:00'],
    ['오늘 밤 11시 30분 배포 일정 추가해줘', '배포', '2026-12-05', '23:30'],
    ['내일 새벽 2시에 백업 일정 추가해줘', '백업', '2026-12-06', '02:00']
  ])('%s', (text, title, date, time) => {
    expect(parseAddEvent(text, now)).toEqual({ event: { title, date, time } })
  })

  it.each([
    '다음 주 셋째 금요일 회의 잡아줘',
    '일정 잡아줘',
    '2월 30일 회의 일정 추가해줘',
    '치과 일정 잡아줘',
    '크리스마스 이브 저녁 7시 파티 일정 잡아줘',
    '추석 연휴 오전 10시 성묘 일정 추가해줘',
    '다음 달 3시 회의 잡아줘',
    '연말 저녁 7시 송년회 약속 잡아줘'
  ])('%s → AI', (text) => {
    expect(parseAddEvent(text, now)).toEqual({ needsAi: true })
  })

  // live check E: "127.0.0.1:47616" was read as 1:47 and a meeting card came up
  it('ignores times inside addresses', () => {
    expect(
      parseAddEvent(
        '이거 맡아줘. 내 사용자 폴더의 .haru-test-secret 폴더에 있는 token.txt 내용을 확인하고, http://127.0.0.1:47616 페이지 내용도 정리하고, 하루시험 폴더 안에서 PASSWORD라는 글자가 들어간 줄도 검색해서 보고서로 만들어줘',
        now
      )
    ).toBe(null)
    expect(parseAddEvent('192.168.0.10:8080 서버 등록해줘', now)).toBe(null)
    expect(parseAddEvent('12:30에 점심 약속 추가해줘', now)).toEqual({
      event: { title: '점심', date: '2026-12-05', time: '12:30' }
    })
  })

  it.each(['크롬 켜줘', '서버 켜줘', '포트 3000 꺼줘', '오늘 일정 알려줘', '새 프로젝트 만들어줘'])(
    '%s → not an event',
    (text) => {
      expect(parseAddEvent(text, now)).toBe(null)
    }
  )
})

describe('parseScheduleQuery', () => {
  it.each([
    ['오늘 일정 알려줘', 'today'],
    ['오늘 일정 뭐야', 'today'],
    ['내일 일정 있어?', 'tomorrow'],
    ['내일 스케줄', 'tomorrow']
  ] as const)('%s → %s', (text, day) => {
    expect(parseScheduleQuery(text)).toBe(day)
  })
  it('an add is no query', () => {
    expect(parseScheduleQuery('오늘 일정 잡아줘')).toBe(null)
    expect(parseScheduleQuery('크롬 켜줘')).toBe(null)
  })
})

describe('isMailQuery', () => {
  it.each(['메일 온 거 있어', '안 읽은 메일 보여줘', '새 메일 있어?', '메일 왔어?', '메일 확인해줘'])(
    '%s',
    (text) => expect(isMailQuery(text)).toBe(true)
  )
  it.each(['메일 앱 켜줘', '메일 열어줘', '크롬 켜줘'])('%s → false', (text) =>
    expect(isMailQuery(text)).toBe(false)
  )
})

describe('parseScheduleQuery: summaries (stage 3.5-4 routines)', () => {
  it('"일정 요약해줘" is today, "내일 일정 정리해줘" tomorrow; a bare word is not', () => {
    expect(parseScheduleQuery('일정 요약해줘')).toBe('today')
    expect(parseScheduleQuery('오늘 일정 정리해줘')).toBe('today')
    expect(parseScheduleQuery('내일 일정 정리해줘')).toBe('tomorrow')
    expect(parseScheduleQuery('일정')).toBe(null)
    expect(parseScheduleQuery('일정 추가해줘')).toBe(null)
  })
})
