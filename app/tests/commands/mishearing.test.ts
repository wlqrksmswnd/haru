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
