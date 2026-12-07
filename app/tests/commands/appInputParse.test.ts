import { expect, test } from 'vitest'
import { parseDictate, parseTypeText } from '../../src/main/commands/appInputParse'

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
