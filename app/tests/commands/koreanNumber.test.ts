import { expect, test } from 'vitest'
import { parseKoreanNumber } from '../../src/main/commands/koreanNumber'

test.each([
  ['삼천', 3000],
  ['팔천팔십', 8080],
  ['오천백칠십삼', 5173],
  ['3000', 3000],
  ['포트', null]
])('%s', (s, n) => expect(parseKoreanNumber(s)).toBe(n))
