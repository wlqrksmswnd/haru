import { expect, test } from 'vitest'
import { buildCandidates, type CandidateContext } from '../../src/main/learn/candidates'

const ctx = (over: Partial<CandidateContext> = {}): CandidateContext => ({
  projects: ['Path Mix', 'bookdam'],
  apps: ['Discord', '디코', 'Chrome'],
  kinds: new Map(),
  ...over
})

test('number gives port check and kill', () => {
  const c = buildCandidates('8081 날려', ctx())
  expect(c.slice(0, 2)).toEqual([
    { label: '8081번 포트 확인', intent: { kind: 'checkPort', port: 8081 } },
    { label: '8081번 포트 끄기', intent: { kind: 'killPort', port: 8081 } }
  ])
  expect(buildCandidates('삼천번 그거', ctx())[0].intent).toEqual({ kind: 'checkPort', port: 3000 })
})

test('number out of range is ignored', () => {
  expect(buildCandidates('70000 날려', ctx())).toEqual([])
  expect(buildCandidates('0 날려', ctx())).toEqual([])
  // a lone Hangul digit inside a word is not a number ("이거" is not port 2)
  expect(buildCandidates('이거 날려', ctx())).toEqual([])
})

test('project name gives project commands ordered by frequency', () => {
  const c = buildCandidates('패스 믹스 그거 해봐', ctx({
    projects: ['Path Mix', '패스믹스'],
    kinds: new Map([['runTests', 5], ['startServer', 2]])
  }))
  expect(c.map((x) => x.label)).toEqual([
    '패스믹스 테스트',
    '패스믹스 서버 켜기',
    '패스믹스 열기',
    '패스믹스 서버 끄기'
  ])
  expect(c[0].intent).toEqual({ kind: 'runTests', project: '패스믹스' })
})

test('app name gives launch', () => {
  const c = buildCandidates('디코 좀', ctx())
  expect(c).toEqual([{ label: '디코 켜기', intent: { kind: 'launchApp', app: '디코' } }])
})

test('no values uses frequent plain commands', () => {
  const c = buildCandidates('그거 해줘', ctx({ kinds: new Map([['showLogs', 3], ['startServer', 1]]) }))
  expect(c).toEqual([
    { label: '서버 로그 보기', intent: { kind: 'showLogs' } },
    { label: '서버 켜기', intent: { kind: 'startServer' } }
  ])
})

test('no values and no history → []', () => {
  expect(buildCandidates('그거 해줘', ctx())).toEqual([])
})

test('at most 4', () => {
  const c = buildCandidates('8081 bookdam 디코', ctx())
  expect(c).toHaveLength(4)
  expect(c.slice(0, 2).map((x) => x.intent.kind)).toEqual(['checkPort', 'killPort'])
})
