import { expect, test } from 'vitest'
import { parseSite, searchUrl, siteFor } from '../../src/main/commands/sites'
import { matchIntent } from '../../src/main/commands/matcher'

test('siteFor: the table, spaces and case ignored, "사이트" dropped', () => {
  expect(siteFor('유튜브')).toEqual({ url: 'https://www.youtube.com', label: '유튜브' })
  expect(siteFor('깃허브 사이트')).toEqual({ url: 'https://github.com', label: '깃허브' })
  expect(siteFor('구글 드라이브')).toEqual({ url: 'https://drive.google.com', label: '구글 드라이브' })
  expect(siteFor('인스타')).toEqual({ url: 'https://www.instagram.com', label: '인스타그램' })
  expect(siteFor('애플')).toBeNull()
})

test('searchUrl', () => {
  expect(searchUrl('youtube', '로파이 음악')).toBe(
    'https://www.youtube.com/results?search_query=%EB%A1%9C%ED%8C%8C%EC%9D%B4%20%EC%9D%8C%EC%95%85'
  )
  expect(searchUrl('google', 'a&b')).toBe('https://www.google.com/search?q=a%26b')
  expect(searchUrl('naver', '날씨')).toBe('https://search.naver.com/search.naver?query=%EB%82%A0%EC%94%A8')
})

test('matcher: sites and search pages', () => {
  expect(matchIntent('유튜브 들어가줘')).toEqual({ kind: 'openSite', url: 'https://www.youtube.com', label: '유튜브' })
  expect(matchIntent('네이버 사이트 열어줘')).toEqual({ kind: 'openSite', url: 'https://www.naver.com', label: '네이버' })
  expect(matchIntent('유튜브에서 로파이 음악 검색해줘')).toMatchObject({ kind: 'openSite', label: '유튜브 검색: 로파이 음악' })
  expect(matchIntent('파이썬 데코레이터 검색해줘')).toMatchObject({
    kind: 'openSite',
    url: 'https://www.google.com/search?q=%ED%8C%8C%EC%9D%B4%EC%8D%AC%20%EB%8D%B0%EC%BD%94%EB%A0%88%EC%9D%B4%ED%84%B0',
    label: '구글 검색: 파이썬 데코레이터'
  })
  expect(matchIntent('네이버에서 맛집 찾아줘')).toMatchObject({ kind: 'openSite', label: '네이버 검색: 맛집' })
  expect(matchIntent('유튜브 열어줘')).toEqual({ kind: 'launchApp', app: '유튜브' }) // the app first
  expect(matchIntent('도쿄 여행 메모 찾아줘')?.kind).toBe('findFiles') // a file search (stage 3.5-3)
  expect(matchIntent('애플 홈페이지 열어줘')?.kind).not.toBe('openSite') // not in the table: the AI
  expect(parseSite('검색해줘')).toBeNull()
})
