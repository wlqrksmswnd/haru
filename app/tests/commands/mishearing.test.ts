import { expect, test } from 'vitest'
import { fixMishearing } from '../../src/main/commands/mishearing'
import { matchIntent } from '../../src/main/commands/matcher'

test.each([
  ['포토 3000번 확인해줘', '포트 3000번 확인해줘'],
  ['포토 8081 꺼줘', '포트 8081 꺼줘'],
  ['포트 삼촌번 꺼줘', '포트 삼천번 꺼줘'],
  ['포트 삼촌 확인해줘', '포트 삼천 확인해줘'],
  ['삼촌 번 포트 꺼줘', '삼천 번 포트 꺼줘'],
  ['삼촌 포트 확인해줘', '삼천 포트 확인해줘'],
  ['삼촌 집에 가', '삼촌 집에 가'],
  ['포토 보여줘', '포토 보여줘']
])('%s → %s', (input, out) => {
  expect(fixMishearing(input)).toBe(out)
})

test('the matcher reads the fixed text', () => {
  expect(matchIntent('포토 3000번 확인해줘')).toEqual({ kind: 'checkPort', port: 3000 })
  expect(matchIntent('포트 삼촌번 꺼줘')).toEqual({ kind: 'killPort', port: 3000 })
})

// bench set 2026-12-05: every setting wrote these the same way
test.each([
  ['최소', '취소'],
  ['일본', '1번'],
  ['최소 금액', '최소 금액'],
  ['일본 여행', '일본 여행']
])('whole-sentence fix: %s → %s', (input, out) => {
  expect(fixMishearing(input)).toBe(out)
})

test('the matcher reads the bench mishearings as answers', () => {
  expect(matchIntent('최소.')).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('일본')).toEqual({ kind: 'choose', index: 0 })
  expect(matchIntent('이 번')).toEqual({ kind: 'choose', index: 1 })
})

test.each([
  ['Build 해줘', '빌드 해줘'],
  ['test 돌려줘', '테스트 돌려줘'],
  ['Tests 멈춰', '테스트 멈춰'],
  ['latest 열어줘', 'latest 열어줘'],
  ['contest 열어줘', 'contest 열어줘'],
  ['Build-Tools 켜줘', 'Build-Tools 켜줘'],
  ['test2 열어줘', 'test2 열어줘'],
  ['Build Tools 켜줘', 'Build Tools 켜줘'],
  ['test 프로젝트 열어줘', 'test 프로젝트 열어줘'],
  ['Test 로그 보여줘', '테스트 로그 보여줘']
])('English task word: %s → %s', (input, out) => {
  expect(fixMishearing(input)).toBe(out)
})
