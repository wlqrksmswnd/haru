import { expect, test } from 'vitest'
import { parseArrange, parseCloseApp } from '../../src/main/commands/windowParse'

test('parseArrange: places and screens', () => {
  expect(parseArrange('크롬 왼쪽, VS Code 오른쪽')).toEqual([
    { app: '크롬', place: 'left', screen: 'current' },
    { app: 'VS Code', place: 'right', screen: 'current' }
  ])
  expect(parseArrange('터미널 왼쪽으로')).toEqual([{ app: '터미널', place: 'left', screen: 'current' }])
  expect(parseArrange('코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에')).toEqual([
    { app: '코드', place: 'full', screen: 'big' },
    { app: '크롬', place: 'left', screen: 'laptop' },
    { app: '터미널', place: 'right', screen: 'laptop' }
  ])
  expect(parseArrange('크롬 최대화해줘')).toEqual([{ app: '크롬', place: 'full', screen: 'current' }])
  expect(parseArrange('디코 최소화')).toEqual([{ app: '디코', place: 'min', screen: 'current' }])
  expect(parseArrange('크롬 앞으로 가져와')).toEqual([{ app: '크롬', place: 'front', screen: 'current' }])
  expect(parseArrange('크롬 다른 화면으로')).toEqual([{ app: '크롬', place: 'full', screen: 'other' }])
  expect(parseArrange('왼쪽 깜빡이 켜줘')).toBeNull() // no app name
})

test('parseArrange: more forms', () => {
  expect(parseArrange('크롬 창 오른쪽으로 옮겨줘')).toEqual([{ app: '크롬', place: 'right', screen: 'current' }])
  expect(parseArrange('노션을 왼쪽 모니터 오른쪽에 놔줘')).toEqual([
    { app: '노션', place: 'right', screen: 'left' }
  ])
  expect(parseArrange('크롬, 터미널, 코드 노트북 화면에')).toEqual([
    { app: '크롬', place: 'full', screen: 'laptop' },
    { app: '터미널', place: 'full', screen: 'laptop' },
    { app: '코드', place: 'full', screen: 'laptop' }
  ])
  expect(parseArrange('크롬 위쪽 그리고 터미널 아래쪽')).toEqual([
    { app: '크롬', place: 'top', screen: 'current' },
    { app: '터미널', place: 'bottom', screen: 'current' }
  ])
})

test('parseArrange: not a window sentence', () => {
  for (const t of ['서버 켜줘', '크롬 켜줘', '포트 3000 꺼줘', '아래 있는 거 열어줘', '테스트 돌려줘', '2번', '앞으로 블로그는 bookdam이야'])
    expect(parseArrange(t)).toBeNull()
})

test('parseCloseApp', () => {
  expect(parseCloseApp('슬랙 꺼줘')).toBe('슬랙')
  expect(parseCloseApp('크롬 닫아줘')).toBe('크롬')
  expect(parseCloseApp('크롬 창 닫아줘')).toBe('크롬')
  expect(parseCloseApp('디스코드를 종료해줘')).toBe('디스코드')
  expect(parseCloseApp('서버 꺼줘')).toBeNull()
  // Review: generic words are no app ("전부 닫아줘" closed every window titled 전부)
  for (const t of ['모두 꺼줘', '전부 닫아줘', '전체 꺼줘', '다 꺼줘', '탭 닫아줘', '이 창 닫아줘', '지금 꺼줘'])
    expect(parseCloseApp(t)).toBeNull()
  for (const t of ['게임 모드 꺼줘', '소리 꺼줘', '볼륨 꺼줘', '음악 꺼줘', '레디스 컨테이너 꺼줘', '컴퓨터 꺼줘', '테스트 꺼줘'])
    expect(parseCloseApp(t)).toBeNull()
})

test('a long phrase before the place is no app name (the AI reads it)', () => {
  expect(parseArrange('크롬 창 좀 반으로 나눠서 왼쪽에 둬')).toBeNull()
  expect(parseArrange('Google Chrome 왼쪽으로')).toEqual([{ app: 'Google Chrome', place: 'left', screen: 'current' }])
})
