import { expect, test } from 'vitest'
import { guessName, jamoDistance } from '../../src/main/commands/fuzzyName'

test('jamo distance', () => {
  expect(jamoDistance('크롬', '크롬')).toBe(0)
  expect(jamoDistance('크롭', '크롬')).toBe(1)
  expect(jamoDistance('그럼', '크롬')).toBe(2)
  expect(jamoDistance('뒤코', '디코')).toBe(1)
  expect(jamoDistance('V S', 'vs')).toBe(0)
})

test('one close name is guessed', () => {
  expect(guessName('그럼', ['크롬', '스팀', '디스코드'])).toBe('크롬')
  expect(guessName('크롭', ['크롬', '스팀', '디스코드'])).toBe('크롬')
  expect(guessName('뒤코', ['디코', '크롬'])).toBe('디코')
  expect(guessName('blok', ['blog', 'Haru'])).toBe('blog')
})

test('far names give no guess', () => {
  expect(guessName('스팀', ['크롬'])).toBeNull()
})

test('two close names give no guess', () => {
  expect(guessName('크롭', ['크롬', '크롤'])).toBeNull()
})

test('one syllable or an exact name gives no guess', () => {
  expect(guessName('롬', ['크롬'])).toBeNull()
  expect(guessName('크롬', ['크롬'])).toBeNull()
})

test('the same name twice (case, spaces) counts once', () => {
  expect(guessName('그럼', ['크롬', '크 롬'])).toBe('크롬')
})
