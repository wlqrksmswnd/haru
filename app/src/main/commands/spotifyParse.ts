import type { Intent } from './types'
import { siteFor } from './sites'
import { APP_ALIASES } from '../tools/apps'

/**
 * Spotify by voice without the AI (stage 3.5-8): "아이유 좋은 날 틀어줘", "스포티파이에서 뉴진스
 * 플레이리스트 틀어줘", "지금 나오는 노래 뭐야", "스포티파이 셔플 켜줘". 틀다 is said of air
 * conditioners, TVs, videos and sites too: those stay with the rules and the AI as before.
 */
export type SpotifyWant = 'any' | 'playlist' | 'artist'

const TAIL = '(?:\\s*(?:줘|주세요|줄래|봐|요))*$'
const PLAY = new RegExp(`^(.+?)\\s*(?:을|를)?\\s*(?:좀\\s*)?(틀어|재생해|들려)${TAIL}`)
/**
 * 들려·재생해 are said of weather, jokes, recordings and files too ("오늘 날씨 들려줘", "녹음 파일
 * 재생해줘"): only with a music word or Spotify in the sentence (final review I3). 틀어 alone is enough.
 */
const MUSIC_WORD = /노래|곡|음악|플레이\s*리스트|앨범|스포티파이|spotify/i
/** "스포티파이에서 …", "Spotify로 …": Spotify said as the place to play on. */
const ON_SPOTIFY = /^(?:스포티파이|spotify)\s*(?:에서|으로|로)\s*/i
/** "유튜브에서 …", "멜론으로 …": another place to play on (a site search or the AI). */
const ON_ELSEWHERE = /^\S+?(?:에서|으로)\s/
const NOW = new RegExp(
  `^(?:지금|이)\\s*(?:나오는|흘러나오는|틀어진)?\\s*(?:노래|곡)\\s*(?:제목|이름)?\\s*(?:이|은|는|가)?\\s*(?:뭐야|뭐지|뭐예요|뭐에요|뭐|알려${TAIL.slice(0, -1)})$`
)
const SET = new RegExp(`^(?:스포티파이|spotify)\\s*(?:에서)?\\s*(셔플|반복)\\s*(?:을|를)?\\s*(켜|꺼)${TAIL}`, 'i')

/** Only a media word: the media keys' sentence ("노래 틀어줘"), no search. */
const MEDIA_ONLY = /^(?:노래|음악|곡|노래들|음악들)$/
/** Devices one also 틀다, compared without spaces ("전기 장판"); TV as a word of its own (TVXQ is a singer). */
const DEVICE_WORDS = ['에어컨', '히터', '선풍기', '보일러', '난방', '냉방', '환풍기', '티비', '텔레비전', '라디오', '가습기', '제습기', '공기청정기', '온풍기', '전기장판']
/** 물·불 as a word of its own ("눈물" and "불꽃" are songs). */
const DEVICE_WHOLE = /^(?:물|불|찬물|더운물|온수|tv)(?:을|를|좀)?$/i
const VIDEO_WORDS = ['영상', '동영상', '영화', '드라마']
/**
 * Words of their own that say this is no song: how to play ("이어서", "처음부터", "크게"), Haru's own
 * commands ("서버", "테스트", "게임 모드"), other things one 틀다 ("자막", "뉴스"), other services.
 */
const OTHER_WORDS = new Set([
  '이어서', '처음부터', '계속', '크게', '작게', '조용히', '세게', '약하게', '소리',
  '서버', '테스트', '로그', '프로젝트', '모드', '알람', '알림', '타이머', '빌드',
  '자막', '화면', '컴퓨터', '뉴스', '게임',
  '유튜브', '유튜브뮤직', '멜론', '지니', '벅스', '플로', '티빙', '왓챠', '웨이브', '쿠팡플레이', '디즈니',
  '디즈니플러스', '디즈니+', '넷플릭스', '애플뮤직', '카톡', '카카오톡', '트위치', '치지직'
])
/** Question words: "설정 어디서 틀어" asks, it plays nothing. */
const QUESTION_WORDS = new Set(['어디', '어디서', '어떻게', '왜', '뭐', '뭘', '언제', '어떤', '무슨'])
/**
 * "다른 노래 틀어줘", "아까 그 노래", "아무거나 틀어줘", "이거 틀어줘": no name, so no search (the
 * whole query only: "그 사람" and "이 밤" are songs).
 */
const NO_NAME =
  /^(?:(?:이|그|저|이거|그거|저거|요거|이것|그것|저것|이것들|그것들|다른|딴|아무|아무거나|아무\s*거나|아무\s*노래나|뭐든|뭐라도|아까|방금|새|이런|그런|저런|요즘|좋은|신나는|아무거)\s*)+$/

const key = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
const ALIASES = new Set([...Object.keys(APP_ALIASES), ...Object.values(APP_ALIASES)].map(key))
/** A word without its particle ("자막을" → "자막"). */
const bare = (w: string): string => w.toLowerCase().replace(/(?:을|를|이|가|은|는|도|만|으로|로|에서)$/, '')

/**
 * Whether a query may go to a Spotify search: no device, video, site, service, app or Haru command
 * in it, no question. Learned phrases and the AI's calls are checked with it too.
 */
export function spotifyQueryOk(query: string): boolean {
  const q = query.trim()
  if (q === '' || MEDIA_ONLY.test(key(q)) || NO_NAME.test(q)) return false
  const k = key(q)
  if (DEVICE_WORDS.some((w) => k.includes(w)) || VIDEO_WORDS.some((w) => k.includes(w))) return false
  const words = q.split(/\s+/)
  if (words.some((w) => DEVICE_WHOLE.test(w))) return false
  if (words.some((w) => OTHER_WORDS.has(w.toLowerCase()) || OTHER_WORDS.has(bare(w)) || QUESTION_WORDS.has(bare(w))))
    return false
  if (OTHER_WORDS.has(k) || siteFor(q) || ALIASES.has(k)) return false
  return true
}

/** The query and what kind of thing to play, from the words before the verb. */
export function spotifyQuery(said: string): { query: string; want: SpotifyWant } {
  // "… 좀 다시 한번 틀어줘": words of asking, not of the name
  let q = said.trim().replace(/(?:\s+(?:좀|다시|한\s*번))+$/, '').trim()
  let want: SpotifyWant = 'any'
  const playlist = q.match(/^(.*?)\s*플레이\s*리스트$/)
  const songs = q.match(/^(.*?)\s*(?:노래\s*모음|노래들|노래)$/)
  if (playlist) {
    q = playlist[1]
    want = 'playlist'
  } else if (songs) {
    q = songs[1]
    want = 'artist'
  } else {
    q = q.replace(/\s*곡$/, '')
  }
  return { query: q.replace(/\s*(?:을|를|의)$/, '').trim(), want }
}

export function parseSpotify(t: string): Intent | null {
  if (NOW.test(t)) return { kind: 'spotifyNow' }
  const set = t.match(SET)
  if (set) {
    // the rule of stage 3.5-7: the orchestrator uses the API when Spotify is connected
    return { kind: 'pressControl', app: '스포티파이', control: set[1], action: set[2] === '켜' ? 'on' : 'off' }
  }
  const m = t.match(PLAY)
  if (!m) return null
  if (m[2] !== '틀어' && !MUSIC_WORD.test(t)) return null
  let said = m[1].trim()
  const on = said.match(ON_SPOTIFY)
  if (on) said = said.slice(on[0].length)
  else if (ON_ELSEWHERE.test(said)) return null // "유튜브에서 아이유 틀어줘"
  const { query, want } = spotifyQuery(said)
  if (!spotifyQueryOk(query)) return null
  return { kind: 'spotifyPlay', query, want }
}
