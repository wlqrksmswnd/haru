import { describe, expect, test } from 'vitest'
import { parseChat, parsePress, parseDictate, parseTypeText } from '../../src/main/commands/appInputParse'

test.each([
  ['답장 좋아 7시에 봐', '좋아 7시에 봐'],
  ['답장: 좋아, 7시에 봐', '좋아, 7시에 봐'],
  ['좋아 7시에 봐라고 써줘', '좋아 7시에 봐'],
  ['여기에 고마워 라고 적어줘', '고마워'],
  ['안녕하세요라고 입력해줘', '안녕하세요'],
  ['여기에 곧 갈게 써줘', '곧 갈게'],
  ["'좋아'라고 써줘", '좋아'],
  ['책이라고 써줘', '책'],
  ['사이라고 써줘', '사이']
])('parseTypeText %s → %s', (said, text) => {
  expect(parseTypeText(said)).toBe(text)
})

test.each(['편지 써줘', '코드 써줘', '일기 써', '크롬 켜줘', '메모 찾아줘', '답장 왔어?', '답장 왔어', '답장', '답장 보내줘', '답장 써줘', '답장해줘', '답장 해줘', '답장 확인해줘', '답장이 왔어', '답장 왔어?', '답장은 나중에', '답장을 써줘', '답장 좀 써줘', '하루야 답장 보내줘', '라고 써줘'])(
  'parseTypeText %s → null (nothing to type)',
  (said) => {
    expect(parseTypeText(said)).toBeNull()
  }
)

test.each([
  ['받아써줘', true],
  ['받아쓰기', true],
  ['받아 적어줘', true],
  ['받아쓰기 해줘', true],
  ['받아써 줘.', true],
  ['받아쓰기 시험 봤어', false],
  ['받아써줘 안녕', false],
  ['답장 받아써줘', false]
])('parseDictate %s → %s', (said, yes) => {
  expect(parseDictate(said)).toBe(yes)
})

describe('parsePress', () => {
  test.each([
    ['스포티파이에서 셔플 켜', { app: '스포티파이', control: '셔플', action: 'on' }],
    ['스포티파이에서 셔플 켜줘.', { app: '스포티파이', control: '셔플', action: 'on' }],
    ['저장 버튼 눌러줘', { app: null, control: '저장', action: 'press' }],
    ['스포티파이에서 반복 꺼줘', { app: '스포티파이', control: '반복', action: 'off' }],
    ['VS 코드에서 저장을 눌러줘', { app: 'VS 코드', control: '저장', action: 'press' }],
    ['셔플 버튼 켜줘', { app: null, control: '셔플', action: 'on' }],
    ['설정 클릭해줘', { app: null, control: '설정', action: 'press' }]
  ])('%s', (said, want) => {
    expect(parsePress(said)).toEqual(want)
  })
  test.each([
    '셔플 켜줘', '크롬 켜줘', '소리 꺼줘', '버튼 눌러줘', '크롬에서 켜줘', '스포티파이에서 셔플 찾아줘',
    // questions (final review)
    '저장 버튼 눌러?', '이거 눌러？', '어디 눌러', '뭐 눌러', '뭘 눌러', '설정 어디서 눌러', '어떻게 눌러', '왜 안 눌러',
    // volume words are no control (final review d)
    '크롬에서 소리 꺼줘', '크롬에서 볼륨 꺼줘', '크롬에서 음소거 켜줘', '크롬에서 음량 꺼줘'
  ])(
    '%s → null',
    (said) => {
      expect(parsePress(said)).toBeNull()
    }
  )
})

describe('parseChat', () => {
  test.each([
    ['디스코드로 민수한테 10분 늦는다고 보내줘', { app: 'discord', to: '민수', message: '10분 늦는다', indirect: true }],
    ["카톡으로 엄마한테 '지금 가'라고 보내줘", { app: 'kakao', to: '엄마', message: '지금 가', indirect: false }],
    ["카카오톡 민수한테 '좋아'라고 써줘", { app: 'kakao', to: '민수', message: '좋아', indirect: false }],
    ['디코로 철수에게 지금 갈게라고 남겨줘', { app: 'discord', to: '철수', message: '지금 갈게', indirect: false }],
    ['카톡 엄마께 곧 도착한다고 전해줘', { app: 'kakao', to: '엄마', message: '곧 도착한다', indirect: true }],
    ['디스코드로 민수한테 안녕 보내줘', { app: 'discord', to: '민수', message: '안녕', indirect: false }],
    ['디스코드로 민수한테 같이 가자고 써주세요', { app: 'discord', to: '민수', message: '같이 가자', indirect: true }]
  ])('%s', (said, want) => {
    expect(parseChat(said)).toEqual(want)
  })

  test.each([
    '메시지 보내는 법',
    '디스코드 메시지 보내는 법 알려줘',
    '민수한테 10분 늦는다고 보내줘',
    '디스코드로 민수한테 보내줘',
    '디스코드 켜줘',
    '카톡으로 보내줘',
    '디스코드로 민수한테 뭐라고 보내야 해?'
  ])('%s → null', (said) => {
    expect(parseChat(said)).toBeNull()
  })
})
