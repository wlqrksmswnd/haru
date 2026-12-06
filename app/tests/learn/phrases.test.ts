import { afterEach, beforeEach, expect, test } from 'vitest'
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
