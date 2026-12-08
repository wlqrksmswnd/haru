import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MAX_PHRASES,
  PhraseBook,
  makeTemplate,
  matchPhrases,
  normalizePhrase,
  phraseKey,
  type LearnedPhrase
} from '../../src/main/learn/phrases'
import type { ExecIntent } from '../../src/main/ai/types'
import { DEFAULT_MEMORY, JsonStore } from '../../src/main/store/jsonStore'

// The cap tests do 500+ real memory.json saves (~1s alone); a busy full run once passed 5s.
vi.setConfig({ testTimeout: 15_000 })

/** Learns each [text, intent, spokenName] at time i (later entries are more recent). */
function phrasesWith(
  ...items: [string, ExecIntent, string?][]
): Record<string, LearnedPhrase> {
  const out: Record<string, LearnedPhrase> = {}
  items.forEach(([text, intent, spoken], i) => {
    const t = makeTemplate(text, intent, spoken)
    if (!t) throw new Error(`not learnable: ${text}`)
    out[phraseKey(t)] = { ...t, learnedAt: i, lastUsedAt: i, uses: 0 }
  })
  return out
}
const one = (text: string, intent: ExecIntent, spoken?: string): Record<string, LearnedPhrase> =>
  phrasesWith([text, intent, spoken])

test('normalizePhrase strips punctuation, commas in numbers, 좀 and endings', () => {
  expect(normalizePhrase('8,081 좀 날려줘.')).toBe('8081 날려')
  expect(normalizePhrase('  서버  띄워 줄래? ')).toBe('서버 띄워')
  expect(normalizePhrase('패스믹스 열어봐요')).toBe('패스믹스 열어')
  expect(normalizePhrase('줘')).toBe('줘') // never strips everything
})

test('port slot', () => {
  expect(makeTemplate('8081 날려', { kind: 'killPort', port: 8081 })).toEqual({
    template: '{} 날려',
    kind: 'killPort',
    slot: 'port'
  })
  expect(makeTemplate('팔천팔십일번 날려줘', { kind: 'killPort', port: 8081 })?.template).toBe(
    '{}번 날려'
  )
})

test('app and project slots use spokenName', () => {
  expect(makeTemplate('디코 띄워봐', { kind: 'launchApp', app: 'Discord' }, '디코')).toEqual({
    template: '{} 띄워',
    kind: 'launchApp',
    slot: 'app'
  })
  expect(
    makeTemplate('패스믹스 서버 올려', { kind: 'startServer', project: 'Path Mix' }, '패스믹스')
  ).toEqual({ template: '{} 서버 올려', kind: 'startServer', slot: 'project' })
  // no spokenName: the canonical name in the sentence still makes the slot
  expect(makeTemplate('Discord 띄워봐', { kind: 'launchApp', app: 'Discord' })?.slot).toBe('app')
})

test('no value in text → fixed', () => {
  expect(makeTemplate('그거 꺼', { kind: 'killPort', port: 3000 })).toEqual({
    template: '그거 꺼',
    kind: 'killPort',
    fixed: 3000
  })
  expect(makeTemplate('서버 좀 띄워', { kind: 'startServer' })).toEqual({
    template: '서버 띄워',
    kind: 'startServer'
  })
})

test('refuses short fixed text and rule-conflicting templates', () => {
  expect(makeTemplate('8081 꺼', { kind: 'checkPort', port: 8081 })).toBeNull() // 고정 '꺼' 1글자
  expect(makeTemplate('3000번 포트 꺼줘', { kind: 'checkPort', port: 3000 })).toBeNull() // 규칙은 killPort
})

test('variants match the same template', () => {
  const book = one('8081 날려', { kind: 'killPort', port: 8081 })
  for (const t of ['3000 날려', '3,000 좀 날려줘.', '삼천 날려']) {
    expect(matchPhrases(t, book)[0].intent).toEqual({ kind: 'killPort', port: 3000 })
  }
  expect(matchPhrases('70000 날려', book)).toEqual([])
  expect(matchPhrases('그냥 날려', book)).toEqual([])
})

test('fixed value is used as is', () => {
  const book = one('그거 꺼', { kind: 'killPort', port: 3000 })
  expect(matchPhrases('그거 꺼줘', book)[0].intent).toEqual({ kind: 'killPort', port: 3000 })
})

test('project slot may be empty', () => {
  const book = one('패스믹스 서버 올려', { kind: 'startServer', project: 'Path Mix' }, '패스믹스')
  expect(matchPhrases('블로그 서버 올려', book)[0].intent).toEqual({
    kind: 'startServer',
    project: '블로그'
  })
  expect(matchPhrases('서버 올려', book)[0].intent).toEqual({ kind: 'startServer' })
})

test('app and port slots may not be empty', () => {
  const book = one('디코 띄워봐', { kind: 'launchApp', app: 'Discord' }, '디코')
  expect(matchPhrases('띄워', book)).toEqual([])
  expect(matchPhrases('크롬 띄워', book)[0]).toMatchObject({
    intent: { kind: 'launchApp', app: '크롬' },
    spoken: '크롬'
  })
  // a fixed value was not said: no spoken name
  const fixed = one('그 메신저 켜봐', { kind: 'launchApp', app: 'Discord' })
  expect(matchPhrases('그 메신저 켜봐', fixed)[0].spoken).toBeUndefined()
})

test('same template for app and project keeps both', () => {
  const book = phrasesWith(
    ['디스코드 띄워봐', { kind: 'launchApp', app: 'Discord' }, '디스코드'],
    ['패스믹스 띄워봐', { kind: 'openProject', project: 'Path Mix' }, '패스믹스']
  )
  expect(Object.keys(book).sort()).toEqual(['app|{} 띄워', 'project|{} 띄워'])
  const m = matchPhrases('크롬 띄워봐', book)
  expect(m).toHaveLength(2)
  expect(m[0].key).toBe('project|{} 띄워') // most recently used first
})

test('longer fixed text first, then most recently used', () => {
  const book = phrasesWith(
    ['패스믹스 다 날려', { kind: 'stopServer', project: 'Path Mix' }, '패스믹스'],
    ['패스믹스 날려', { kind: 'stopServer', project: 'Path Mix' }, '패스믹스']
  )
  const m = matchPhrases('블로그 다 날려', book)
  expect(m.map((x) => x.key)).toEqual(['project|{} 다 날려', 'project|{} 날려'])
  expect(m[0].intent).toEqual({ kind: 'stopServer', project: '블로그' })
})

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-phrases-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('PhraseBook learn/forget/used and cap 500 drops least recently used', () => {
  let t = 1000
  const memory = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
  const book = new PhraseBook(memory, () => t)

  const key = book.learn('8081 날려', { kind: 'killPort', port: 8081 })
  expect(key).toBe('port|{} 날려')
  expect(book.learn('8081 꺼', { kind: 'checkPort', port: 8081 })).toBeNull()
  expect(book.count()).toBe(1)
  expect(book.match('3000 날려')).toEqual([
    { key: 'port|{} 날려', intent: { kind: 'killPort', port: 3000 } }
  ])
  expect(memory.get().learnedPhrases[key!]).toMatchObject({ learnedAt: 1000, uses: 0 })

  t = 2000
  book.used(key!)
  expect(memory.get().learnedPhrases[key!]).toMatchObject({ lastUsedAt: 2000, uses: 1 })
  // saved to the file
  const again = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
  expect(Object.keys(again.get().learnedPhrases)).toEqual([key])

  // relearning the same template with another kind replaces it
  expect(book.learn('9000 날려', { kind: 'checkPort', port: 9000 })).toBe(key)
  expect(memory.get().learnedPhrases[key!].kind).toBe('checkPort')

  book.forget(key!)
  expect(book.count()).toBe(0)

  for (let i = 0; i < MAX_PHRASES; i++) {
    t = 10_000 + i
    book.learn(`앱${i}번 띄워`, { kind: 'launchApp', app: `앱${i}번` }, `앱${i}번`)
  }
  // all "{} 띄워" with app slot → one key; use distinct fixed text instead
  expect(book.count()).toBe(1)
  for (let i = 0; i < MAX_PHRASES; i++) {
    t = 20_000 + i
    book.learn(`그거 ${i}호 꺼`, { kind: 'killPort', port: 3000 })
  }
  expect(book.count()).toBe(MAX_PHRASES)
  t = 30_000
  book.used('none|그거 0호 꺼') // now the oldest unused is "1호"
  book.learn('새 표현 꺼', { kind: 'killPort', port: 3000 })
  expect(book.count()).toBe(MAX_PHRASES)
  const keys = Object.keys(memory.get().learnedPhrases)
  expect(keys).toContain('none|새 표현 꺼')
  expect(keys).toContain('none|그거 0호 꺼')
  expect(keys).not.toContain('none|그거 1호 꺼') // least recently used
  expect(keys).not.toContain('app|{} 띄워')
})

test('PhraseBook: a phrase unused for 30 days stops matching and is removed', () => {
  const DAY = 86_400_000
  let t = 0
  const memory = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
  const book = new PhraseBook(memory, () => t)
  book.learn('8081 날려', { kind: 'killPort', port: 8081 })
  book.learn('9000 뭐야', { kind: 'checkPort', port: 9000 })
  t = 20 * DAY
  book.used('port|{} 뭐야') // used on day 20: kept until day 50
  t = 30 * DAY + 1
  expect(book.match('3000 날려')).toEqual([])
  expect(book.match('3000 뭐야')).toHaveLength(1)
  expect(Object.keys(memory.get().learnedPhrases)).toEqual(['port|{} 뭐야'])
  expect(book.count()).toBe(1)
  t = 50 * DAY + 1
  expect(book.count()).toBe(0)
})

// ── Task D: generalization (2026-12-06)
const intents = (text: string, book: Record<string, LearnedPhrase>) =>
  matchPhrases(text, book).map((m) => m.intent)

test('particles are dropped on both sides: "크롬을 띄워" = "크롬 띄워"', () => {
  const book = one('크롬 좀 띄워줘', { kind: 'launchApp', app: 'Google Chrome' }, '크롬')
  expect(intents('크롬을 띄워줘', book)).toEqual([{ kind: 'launchApp', app: '크롬' }])
  expect(intents('디스코드를 띄워', book)).toEqual([{ kind: 'launchApp', app: '디스코드' }])
  expect(intents('Discord를 띄워', book)).toEqual([{ kind: 'launchApp', app: 'Discord' }])
  // learned with a particle, used without
  const withParticle = one('노션을 화면에 띄워줘', { kind: 'launchApp', app: 'Notion' }, '노션')
  expect(intents('슬랙 화면 띄워', withParticle)).toEqual([{ kind: 'launchApp', app: '슬랙' }])
})

test('particles follow the batchim rule and never eat a short word', () => {
  const book = one('블로그 서버 올려줘', { kind: 'startServer', project: 'blog' }, '블로그')
  // "프로젝트로" (no batchim + 로), "하루가" (가): the name keeps no particle
  expect(intents('하루가 서버 올려', book)).toEqual([{ kind: 'startServer', project: '하루' }])
  // a one-letter word is not a particle-stripped word: "아이" stays "아이"
  expect(intents('아이 서버 올려', book)).toEqual([{ kind: 'startServer', project: '아이' }])
  // 을 needs a batchim, 를 none: "하루을" is no particle form, kept as is
  expect(intents('하루을 서버 올려', book)).toEqual([{ kind: 'startServer', project: '하루을' }])
})

test('word order: the same fixed words around one slot, verb last', () => {
  const book = one('bookdam 지금 띄워줘', { kind: 'openProject', project: 'bookdam' }, 'bookdam')
  expect(intents('지금 scheduler 띄워줘', book)).toEqual([{ kind: 'openProject', project: 'scheduler' }])
  // the verb must stay last
  const chrome = one('크롬 좀 띄워줘', { kind: 'launchApp', app: 'Google Chrome' }, '크롬')
  expect(intents('띄워 크롬', chrome)).toEqual([])
  // a missing or extra fixed word is not the same request
  expect(intents('scheduler 띄워줘', book)).toEqual([])
  // an extra word joins the name (which then is not found, and the AI gets the sentence)
  expect(intents('지금 당장 scheduler 띄워줘', book)).toEqual([
    { kind: 'openProject', project: '당장 scheduler' }
  ])
})

test('the exact order ranks before a reordered match', () => {
  const book = phrasesWith(
    ['bookdam 지금 띄워줘', { kind: 'openProject', project: 'bookdam' }, 'bookdam'],
    ['지금 크롬 띄워줘', { kind: 'launchApp', app: 'Google Chrome' }, '크롬']
  )
  expect(matchPhrases('지금 Haru 띄워', book)[0].intent).toEqual({ kind: 'launchApp', app: 'Haru' })
})

test('㉡ a port slot takes "번" either way', () => {
  const plain = one('8081 날려', { kind: 'killPort', port: 8081 })
  expect(intents('3000번 날려', plain)).toEqual([{ kind: 'killPort', port: 3000 }])
  const withBeon = one('팔천팔십일번 날려줘', { kind: 'killPort', port: 8081 })
  expect(intents('3000 날려', withBeon)).toEqual([{ kind: 'killPort', port: 3000 }])
  expect(intents('삼천번 날려', withBeon)).toEqual([{ kind: 'killPort', port: 3000 }])
})

test('㉠ a one-letter Hangul number is no port ("이 날려")', () => {
  const book = one('8081 날려', { kind: 'killPort', port: 8081 })
  expect(intents('이 날려', book)).toEqual([])
  expect(intents('삼 날려', book)).toEqual([])
  expect(intents('삼천 날려', book)).toEqual([{ kind: 'killPort', port: 3000 }])
  expect(intents('8 날려', book)).toEqual([{ kind: 'killPort', port: 8 }])
})

test('a sentence the rules read as closing an app can still be learned as another command', () => {
  // "블로그 꺼줘" finds no window called 블로그, so the AI's stopServer is worth keeping
  expect(makeTemplate('블로그 쪽 꺼줘', { kind: 'stopServer', project: 'blog' }, '블로그')).toEqual({
    template: '{} 쪽 꺼',
    kind: 'stopServer',
    slot: 'project'
  })
})

test('openFolder is learned with the folder name as a project slot (stage 3.5-3)', () => {
  const t = makeTemplate('블로그 폴더 열어줘', { kind: 'openFolder', folder: null, name: '블로그' })
  expect(t && phraseKey(t)).toBe('project|{} 폴더 열어')
  const m = matchPhrases('다운로드 폴더 열어줘', one('블로그 폴더 열어줘', { kind: 'openFolder', folder: null, name: '블로그' }))
  expect(m[0]?.intent).toEqual({ kind: 'openFolder', folder: 'downloads', name: '다운로드' })
})

// ── stage 3.5-8: Spotify
test('spotifyPlay learns the query as its slot, keeps want, and never takes a device', () => {
  const book = one('뉴진스 플리 좀 틀어봐', { kind: 'spotifyPlay', query: '뉴진스', want: 'playlist' })
  expect(Object.values(book)[0]).toMatchObject({ template: '{} 플리 틀어', slot: 'query', want: 'playlist' })
  expect(intents('아이유 플리 틀어줘', book)).toEqual([{ kind: 'spotifyPlay', query: '아이유', want: 'playlist' }])
  expect(intents('에어컨 플리 틀어줘', book)).toEqual([])
  expect(intents('플리 틀어줘', book)).toEqual([])
  const now = one('지금 듣는 거 누구 노래야', { kind: 'spotifyNow' })
  expect(intents('지금 듣는 거 누구 노래야', now)).toEqual([{ kind: 'spotifyNow' }])
})
