import { expect, test } from 'vitest'
import { buildHints } from '../../src/main/voice/hints'

test('fixed words, then up to 4 apps, then up to 4 projects', () => {
  expect(
    buildHints({ apps: ['크롬', '디코', '스팀', '크롬 ', '슬랙', '노션'], projects: ['Haru', 'blog'] })
  ).toEqual(['하루야', '서버', '포트', '로그', '크롬', '디코', '스팀', '슬랙', 'Haru', 'blog'])
})

test('at most 12 words', () => {
  const apps = ['a1', 'a2', 'a3', 'a4', 'a5']
  const projects = ['p1', 'p2', 'p3', 'p4', 'p5']
  const h = buildHints({ apps, projects })
  expect(h).toHaveLength(12)
  expect(h.slice(4)).toEqual(['a1', 'a2', 'a3', 'a4', 'p1', 'p2', 'p3', 'p4'])
})

test('drops empty, too long and duplicate words (case and spaces ignored)', () => {
  expect(
    buildHints({ apps: ['', '가'.repeat(21), 'VS Code', 'vscode', '서버'], projects: ['  '] })
  ).toEqual(['하루야', '서버', '포트', '로그', 'VS Code'])
})
