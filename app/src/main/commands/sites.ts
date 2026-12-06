/**
 * Known websites and search pages (stage 3.5-2). An installed app comes first ("유튜브 열어줘"
 * runs the YouTube app if there is a shortcut); "○○ 사이트 열어줘" and "○○ 들어가줘" go straight
 * to the site. A search page needs the word "검색", or a site to search on ("유튜브에서 ○○ 찾아줘"):
 * a bare "○○ 찾아줘" is a file search (stage 3.5-3).
 */
export type Site = { url: string; label: string }
type Engine = 'google' | 'youtube' | 'naver'

/** Label first, then the other names it is called by (compared without spaces, lower case). */
const SITES: [string[], string][] = [
  [['유튜브', 'youtube'], 'https://www.youtube.com'],
  [['지메일', 'gmail'], 'https://mail.google.com'],
  [['구글 드라이브', '드라이브'], 'https://drive.google.com'],
  [['구글 캘린더'], 'https://calendar.google.com'],
  [['구글', 'google'], 'https://www.google.com'],
  [['네이버', 'naver'], 'https://www.naver.com'],
  [['다음', 'daum'], 'https://www.daum.net'],
  [['깃허브', '깃헙', 'github'], 'https://github.com'],
  [['쿠팡'], 'https://www.coupang.com'],
  [['넷플릭스', 'netflix'], 'https://www.netflix.com'],
  [['챗지피티', '챗gpt', 'chatgpt'], 'https://chatgpt.com'],
  [['인스타그램', '인스타'], 'https://www.instagram.com'],
  [['엑스', '트위터'], 'https://x.com'],
  [['위키백과', '위키피디아'], 'https://ko.wikipedia.org'],
  [['나무위키'], 'https://namu.wiki'],
  [['파파고', '번역기'], 'https://papago.naver.com']
]

const key = (s: string): string => s.replace(/\s+/g, '').toLowerCase()

export function siteFor(name: string): Site | null {
  const k = key(name).replace(/(?:사이트|홈페이지|웹사이트)$/, '')
  for (const [names, url] of SITES) {
    if (names.some((n) => key(n) === k)) return { url, label: names[0] }
  }
  return null
}

const SEARCH_BASE: Record<Engine, string> = {
  google: 'https://www.google.com/search?q=',
  youtube: 'https://www.youtube.com/results?search_query=',
  naver: 'https://search.naver.com/search.naver?query='
}
const ENGINE_LABEL: Record<Engine, string> = { google: '구글', youtube: '유튜브', naver: '네이버' }
const ENGINES: Record<string, Engine> = { 유튜브: 'youtube', 구글: 'google', 네이버: 'naver' }

export function searchUrl(engine: Engine, query: string): string {
  return SEARCH_BASE[engine] + encodeURIComponent(query)
}

const TAIL = '(?:\\s*(?:줘|주세요|줄래|봐|요))*$'
const SEARCH = new RegExp(
  `^(?:(유튜브|구글|네이버)에서\\s+)?(.+?)\\s*(?:을|를)?\\s*(?:좀\\s*)?검색(?:해|좀\\s*해|해\\s*봐)?${TAIL}`
)
const FIND_ON = new RegExp(`^(유튜브|구글|네이버)에서\\s+(.+?)\\s*(?:을|를)?\\s*(?:좀\\s*)?찾아(?:\\s*봐)?${TAIL}`)
const SITE_WORD = new RegExp(`^(.+?)\\s*(?:사이트|홈페이지|웹사이트)\\s*(?:을|를|에|으로|로)?\\s*(?:열어|들어가|가|띄워|켜)${TAIL}`)
const GO_IN = new RegExp(`^(.+?)\\s*(?:에|으로|로)?\\s*들어가${TAIL}`)

function search(engine: Engine, query: string): Site | null {
  const q = query.trim()
  if (q === '') return null
  return { url: searchUrl(engine, q), label: `${ENGINE_LABEL[engine]} 검색: ${q}` }
}

/** The site or search page a sentence asks for, or null. */
export function parseSite(t: string): Site | null {
  const s = t.match(SEARCH) ?? t.match(FIND_ON)
  if (s) return search(s[1] ? ENGINES[s[1]] : 'google', s[2])
  const named = (t.match(SITE_WORD) ?? t.match(GO_IN))?.[1]
  return named ? siteFor(named) : null
}
