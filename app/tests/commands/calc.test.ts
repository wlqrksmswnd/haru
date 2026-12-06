import { expect, test } from 'vitest'
import { parseCalc } from '../../src/main/commands/calc'
import { matchIntent } from '../../src/main/commands/matcher'

test('parseCalc reads spoken arithmetic', () => {
  expect(parseCalc('16 곱하기 5는?')).toEqual({ expr: '16 × 5', value: 80 })
  expect(parseCalc('삼백 더하기 이십 빼기 오')).toEqual({ expr: '300 + 20 − 5', value: 315 })
  expect(parseCalc('2 더하기 3 곱하기 4')).toEqual({ expr: '2 + 3 × 4', value: 14 })
  expect(parseCalc('10 나누기 4 얼마야')).toEqual({ expr: '10 ÷ 4', value: 2.5 })
  expect(parseCalc('1,200의 15퍼센트')).toEqual({ expr: '1200 × 15%', value: 180 })
  expect(parseCalc('7 / 0')).toEqual({ expr: '7 ÷ 0', error: 'divZero' })
  expect(parseCalc('1 나누기 3')).toEqual({ expr: '1 ÷ 3', value: 0.3333333333 })
  expect(parseCalc('12*3')).toEqual({ expr: '12 × 3', value: 36 })
  expect(parseCalc('2.5 플러스 1.25 계산해줘')).toEqual({ expr: '2.5 + 1.25', value: 3.75 })
})

test('parseCalc: not arithmetic', () => {
  for (const t of ['3시에 회의 잡아줘', '2번', '포트 3000 꺼줘', '8081 날려', '16', '테스트 돌려줘', '더하기', '3 더하기', '크롬 더하기 2'])
    expect(parseCalc(t)).toBeNull()
})

test('matcher: calc after card answers, before the rest', () => {
  expect(matchIntent('16 곱하기 5는?')).toEqual({ kind: 'calc', expr: '16 × 5', value: 80 })
  expect(matchIntent('7 나누기 0')).toEqual({ kind: 'calc', expr: '7 ÷ 0', value: null })
  expect(matchIntent('2번')).toEqual({ kind: 'choose', index: 1 })
  expect(matchIntent('포트 3000 꺼줘')).toEqual({ kind: 'killPort', port: 3000 })
})
