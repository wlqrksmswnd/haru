import { expect, test } from 'vitest'
import { splitWakeWord } from '../../src/main/commands/wakeWord'

test.each([
  ['하루야 서버 켜줘', true, '서버 켜줘'],
  ['하루야, 3000번 포트 확인해줘.', true, '3000번 포트 확인해줘.'],
  ['  하루 야 로그 보여줘', true, '로그 보여줘'],
  ['하루아 서버 꺼줘', true, '서버 꺼줘'],
  ['하루야', true, ''],
  ['오늘 하루 종일 바빴어', false, '오늘 하루 종일 바빴어'],
  ['하루 종일 코딩했어', false, '하루 종일 코딩했어'],
  ['하루하루가 바빠', false, '하루하루가 바빠'],
  ['하루아침에 다 바뀌었어', false, '하루아침에 다 바뀌었어'],
  ['서버 켜줘', false, '서버 켜줘'],
  // one short filler before the wake word (a quick fire lets it into the recording)
  ['음, 하루야 서버 켜줘', true, '서버 켜줘'],
  ['아 하루야 포트 확인해줘', true, '포트 확인해줘'],
  // slow speech: the preroll cut "하", Whisper writes only "루야"
  ['루야 로그 보여줘', true, '로그 보여줘'],
  ['루 야 서버 꺼줘', true, '서버 꺼줘'],
  ['…하루야 서버 켜줘', true, '서버 켜줘'],
  ['...하루야 서버 켜줘', true, '서버 켜줘'],
  ['하루야.', true, ''],
  // Whisper's other spellings of 하루야 seen on the PC (2026-12-04 test)
  ['다루야 삼촌 포트 확인해줘', true, '삼촌 포트 확인해줘'],
  ['바로야 삼촌 날려', true, '삼촌 날려'],
  ['자로야 삼촌 날려', true, '삼촌 날려'],
  ['카루야, 테스트 돌려줘.', true, '테스트 돌려줘.'],
  ['하로야 응', true, '응'],
  ['바로 야구 보러 가자', false, '바로 야구 보러 가자'],
  ['바로 해줘', false, '바로 해줘'],
  // still not a wake word
  ['아 하루 종일 바빴어', false, '아 하루 종일 바빴어'],
  ['아 루야', false, '아 루야'],
  ['음 루야 서버 켜줘', false, '음 루야 서버 켜줘'],
  ['음하루야 서버 켜줘', false, '음하루야 서버 켜줘'],
  ['우리 하루야 서버 켜줘', false, '우리 하루야 서버 켜줘'],
  ['그 루야는 뭐야', false, '그 루야는 뭐야'],
  ['루야는 누구야', false, '루야는 누구야']
])('splitWakeWord(%s)', (t, heard, rest) => expect(splitWakeWord(t)).toEqual({ heard, rest }))

test.each([
  ['로야 서버 켜줘', true, '서버 켜줘'],
  ['로 야, 서버 켜줘', true, '서버 켜줘'],
  ['그 로야는', false, '그 로야는']
])('cut wake word "로야": %s', (text, heard, rest) => {
  expect(splitWakeWord(text)).toEqual({ heard, rest })
})

// Whisper also writes the wake word in Latin letters (PC test 2026-12-05)
test.each([
  ['Haru야 Addictionary 열어줘', true, 'Addictionary 열어줘'],
  ['Haru 포트 3000번 확인해 줘', true, '포트 3000번 확인해 줘'],
  ['haru ya, 서버 켜줘', true, '서버 켜줘'],
  ['Haruka 열어줘', false, 'Haruka 열어줘']
])('Latin wake word: %s', (text, heard, rest) => {
  expect(splitWakeWord(text)).toEqual({ heard, rest })
})
