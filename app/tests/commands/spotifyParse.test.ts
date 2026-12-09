import { expect, test } from 'vitest'
import { parseSpotify, spotifyQuery, spotifyQueryOk } from '../../src/main/commands/spotifyParse'

test.each([
  ['아이유 좋은 날 틀어줘', '아이유 좋은 날', 'any'],
  ['아이유 좋은 날 좀 틀어봐', '아이유 좋은 날', 'any'],
  ['좋은 날을 틀어 줘', '좋은 날', 'any'],
  ['스포티파이에서 뉴진스 플레이리스트 틀어줘', '뉴진스', 'playlist'],
  ['스포티파이로 뉴진스 노래 틀어줘', '뉴진스', 'artist'],
  ['아이유 노래 들려줘', '아이유', 'artist'],
  ['아이유 노래 모음 틀어줘', '아이유', 'artist'],
  ['아이유 노래들 재생해줘', '아이유', 'artist'],
  ['좋은 날 곡 틀어줘', '좋은 날', 'any'],
  ['멜로망스 선물 틀어줘', '멜로망스 선물', 'any'], // 물 inside a word is no water
  ['볼빨간사춘기 우주를 줄게 틀어줘', '볼빨간사춘기 우주를 줄게', 'any'],
  ['그 사람 틀어줘', '그 사람', 'any'], // a title that starts with 그
  ['이 밤 틀어줘', '이 밤', 'any'], // 들려 alone is no song (final review I3)
  ['TVXQ 주문 틀어줘', 'TVXQ 주문', 'any'] // TV only as a word of its own
])('%s → spotifyPlay %s (%s)', (said, query, want) => {
  expect(parseSpotify(said)).toEqual({ kind: 'spotifyPlay', query, want })
})

test.each([
  '노래 틀어줘',
  '음악 틀어줘',
  '에어컨 틀어줘',
  '거실 에어컨 좀 틀어줘',
  '티비 틀어줘',
  'TV 틀어줘',
  '라디오 틀어줘',
  '물 틀어줘',
  '찬물 좀 틀어줘',
  '불 좀 틀어줘',
  '영화 틀어줘',
  '아이유 영상 틀어줘',
  '드라마 틀어줘',
  '유튜브 틀어줘',
  '넷플릭스 틀어줘',
  '유튜브에서 아이유 틀어줘',
  '스포티파이 틀어줘',
  'Spotify 틀어줘',
  '디스코드 틀어줘',
  '스포티파이에서 틀어줘',
  '이거 뭐야',
  '크롬 켜줘',
  '다른 노래 틀어줘',
  '이 노래 틀어줘',
  '그 노래 다시 틀어줘',
  '아까 그 노래 틀어줘',
  '아무 노래나 틀어줘',
  '아무거나 틀어줘',
  '다른 곡 틀어줘',
  '신나는 노래 틀어줘',
  '가습기 틀어줘'
])('%s → not spotifyPlay', (said) => {
  expect(parseSpotify(said)?.kind).not.toBe('spotifyPlay')
})

test.each(['지금 나오는 노래 뭐야', '이 노래 뭐야', '이 곡 제목 뭐야', '지금 나오는 곡 알려줘', '지금 흘러나오는 노래 뭐지', '이 노래 제목이 뭐예요'])(
  '%s → spotifyNow',
  (said) => {
    expect(parseSpotify(said)).toEqual({ kind: 'spotifyNow' })
  }
)

test('셔플·반복 stay the press rule of stage 3.5-7, also without 에서', () => {
  expect(parseSpotify('스포티파이 셔플 켜줘')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
  expect(parseSpotify('스포티파이에서 반복 꺼')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '반복', action: 'off' })
})

test('spotifyQuery and spotifyQueryOk', () => {
  expect(spotifyQuery('뉴진스 플레이리스트')).toEqual({ query: '뉴진스', want: 'playlist' })
  expect(spotifyQuery('아이유의 노래')).toEqual({ query: '아이유', want: 'artist' })
  expect(spotifyQueryOk('에어컨')).toBe(false)
  expect(spotifyQueryOk('스팀')).toBe(false)
  expect(spotifyQueryOk('')).toBe(false)
  expect(spotifyQueryOk('아이유')).toBe(true)
})

// fix round 1: sentences the AI read before this task stay out of Spotify
test.each([
  '이거 좀 틀어줘', '그거 틀어줘', '저거 틀어줘', '이것 좀 틀어줘',
  '처음부터 틀어줘', '처음부터 다시 틀어줘', '이어서 틀어줘', '이어서 재생해줘',
  '노래 크게 틀어줘', '음악 크게 틀어줘', '음악 좀 크게 틀어줘', '소리 들려줘',
  '서버 틀어줘', '개발 서버 틀어줘', '테스트 틀어줘', '로그 틀어줘', '하루 프로젝트 틀어줘', '게임 모드 틀어줘', '알람 틀어줘',
  '유튜브 뮤직 틀어줘', '멜론 틀어줘', '티빙 틀어줘', '왓챠 틀어줘', '디즈니플러스 틀어줘', '카톡 틀어줘',
  '자막 틀어줘', '영어 자막 틀어줘', '화면 틀어줘', '컴퓨터 틀어줘', '뉴스 틀어줘',
  '냉방 틀어줘', '환풍기 틀어줘', '전기 장판 틀어줘', 'TV 좀 틀어줘',
  '설정 어디서 틀어', '이거 어떻게 틀어'
])('%s → not spotifyPlay (fix round 1)', (said) => {
  expect(parseSpotify(said)?.kind).not.toBe('spotifyPlay')
})
