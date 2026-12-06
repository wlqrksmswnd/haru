import { expect, test } from 'vitest'
import { guessName, jamoDistance, romanize } from '../../src/main/commands/fuzzyName'
import { APP_ALIASES } from '../../src/main/tools/apps'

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

test('romanize', () => {
  expect(romanize('하루')).toBe('haru')
  expect(romanize('북담')).toBe('bukdam')
  expect(romanize('Path Mix_1-2')).toBe('pathmix12')
})

test('a Hangul name finds the English one it sounds like', () => {
  expect(guessName('하루', ['Haru', 'bookdam', 'Path Mix'])).toBe('Haru')
  expect(guessName('북담', ['Haru', 'bookdam', 'Path Mix'])).toBe('bookdam')
})

test('too far or too many stays null', () => {
  expect(guessName('코드', ['Haru', 'bookdam'])).toBeNull()
  expect(guessName('하루', ['Haru', 'Haro'])).toBeNull()
  expect(guessName('코드', ['vs', 'Haru'])).toBeNull()
})

test('크롭 is guessed as 크롬 (already true, kept as a check)', () => {
  expect(guessName('크롭', ['크롬', '디스코드'])).toBe('크롬')
})

test('"코드" guesses no app from the real candidate list (aliases + shortcut names)', () => {
  expect(guessName('코드', [...Object.keys(APP_ALIASES), 'Visual Studio Code', 'Discord'])).toBeNull()
})
