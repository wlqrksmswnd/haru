import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MAX_RULES,
  RULES_ALL_UNDER,
  RuleBook,
  relevantRules,
  ruleProblem
} from '../../src/main/learn/rules'
import { DEFAULT_MEMORY, JsonStore } from '../../src/main/store/jsonStore'

let dir: string
let t = 0
const book = () => new RuleBook(new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY), () => t)
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-rules-'))
  t = 1000
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('what is not remembered: too short, a command for now, talking to oneself', () => {
  expect(ruleProblem('블로그는 bookdam이야')).toBeNull()
  expect(ruleProblem('짧아')).toBe('short')
  expect(ruleProblem('크롬 켜줘')).toBe('command')
  expect(ruleProblem('포트 3000 꺼줘')).toBe('command')
  expect(ruleProblem('오늘은 일찍 자야겠다')).toBe('monologue')
  expect(ruleProblem('날씨가 좋네')).toBe('monologue')
})

test('add, list most recent first, saved in memory.json', () => {
  const b = book()
  expect(b.add('블로그는 bookdam이야')).toBe('블로그는 bookdam이야')
  t = 2000
  b.add('노트 앱은 옵시디언을 말하는 거야')
  expect(b.list()).toEqual(['노트 앱은 옵시디언을 말하는 거야', '블로그는 bookdam이야'])
  expect(book().list()).toHaveLength(2) // read back from the file
  expect(b.add('짧아')).toBeNull()
})

test('the same text again moves it to the front instead of a copy', () => {
  const b = book()
  b.add('블로그는 bookdam이야')
  t = 2000
  b.add('노트 앱은 옵시디언이야')
  t = 3000
  b.add('블로그는 bookdam이야.')
  expect(b.list()).toEqual(['블로그는 bookdam이야', '노트 앱은 옵시디언이야'])
})

test('at most MAX_RULES: the oldest go', () => {
  const b = book()
  for (let i = 0; i < MAX_RULES + 3; i++) {
    t = 1000 + i
    b.add(`규칙 번호 ${i}번은 이거야`)
  }
  expect(b.list()).toHaveLength(MAX_RULES)
  expect(b.list()[MAX_RULES - 1]).toBe('규칙 번호 3번은 이거야')
})

test('forget by number (as shown) or by words in it', () => {
  const b = book()
  b.add('블로그는 bookdam이야')
  t = 2000
  b.add('노트 앱은 옵시디언이야')
  expect(b.removeAt(0)).toBe('노트 앱은 옵시디언이야')
  expect(b.removeAt(5)).toBeNull()
  t = 3000
  b.add('노트 앱은 옵시디언이야')
  expect(b.removeText('블로그')).toBe('블로그는 bookdam이야')
  expect(b.removeText('없는 말')).toBeNull()
  expect(b.list()).toEqual(['노트 앱은 옵시디언이야'])
})

test('relevantRules: everything while short, else the 15 sharing the most words', () => {
  const few = ['블로그는 bookdam이야', '노트 앱은 옵시디언이야']
  expect(relevantRules('아무 말', few)).toEqual(few)
  const many = Array.from({ length: 200 }, (_, i) => `상관없는 규칙 ${i}번에 관한 긴 설명 문장입니다`)
  many.splice(150, 0, '블로그는 bookdam 프로젝트를 말해')
  expect(many.join('\n').length).toBeGreaterThanOrEqual(RULES_ALL_UNDER)
  const picked = relevantRules('블로그 서버 켜줘', many)
  expect(picked.length).toBeLessThanOrEqual(15)
  expect(picked[0]).toBe('블로그는 bookdam 프로젝트를 말해')
  // no shared word: nothing sent
  expect(relevantRules('완전히 다른 말', many)).toEqual([])
})
