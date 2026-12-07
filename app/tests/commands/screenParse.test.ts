import { expect, it } from 'vitest'
import { isWhereQuestion, parseScreenQuestion } from '../../src/main/commands/screenParse'

const what = ['이거 뭐야', '이게 뭐야?', '이건 뭐지', '저거 뭐야', '여기 뭐라고 써 있어', '화면에 뭐가 보여',
  '이 코드 뭐가 문제야', '이 에러 뭐야', '이 오류 왜 나', '이거 무슨 뜻이야', '이 버튼 뭐야', '이 그래프 설명해줘']
const where = ['나이트 라이트 어디서 켜', '블루투스 어디서 꺼?', '다크 모드 설정 어디 있어', '저장 버튼 어디 있어',
  '여기서 뭐 눌러야 돼', '글꼴 크기 어디서 바꿔']
const not = ['크롬 큰 화면으로 옮겨줘', '화면 왼쪽에 크롬', '도쿄 메모 어디 있어', '다운로드 폴더 어디 있어',
  '이거 맡아줘', '크롬 켜줘', '화면 밝기 올려줘', '이 창 닫히면 알려줘', '이거 게임이야', '이 창 최대화해줘',
  // final review: places in the world, not on the screen
  '회의 어디서 해', '오늘 회의 어디서 하지']
it.each(what)('%s → 화면 질문', (t) => expect(parseScreenQuestion(t)).toEqual({ where: false }))
it.each(where)('%s → 자리 질문', (t) => expect(parseScreenQuestion(t)).toEqual({ where: true }))
it.each(not)('%s → 아님', (t) => expect(parseScreenQuestion(t)).toBeNull())

it('isWhereQuestion: only whether it asks for a place', () => {
  expect(isWhereQuestion('그럼 이건 어디서 꺼')).toBe(true)
  expect(isWhereQuestion('뭐 눌러')).toBe(true)
  expect(isWhereQuestion('그럼 이건?')).toBe(false)
  expect(isWhereQuestion('더 자세히')).toBe(false)
})
