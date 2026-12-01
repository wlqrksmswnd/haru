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
  ['서버 켜줘', false, '서버 켜줘']
])('splitWakeWord(%s)', (t, heard, rest) => expect(splitWakeWord(t)).toEqual({ heard, rest }))
