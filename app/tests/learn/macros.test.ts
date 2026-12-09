import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseMacroDefinition, splitSteps } from '../../src/main/commands/macroParse'
import { MAX_MACROS, MacroBook, confirmStepLabel, isConfirmStep, macroKey, stepLabel } from '../../src/main/learn/macros'
import { matchIntent } from '../../src/main/commands/matcher'
import { DEFAULT_MEMORY, JsonStore } from '../../src/main/store/jsonStore'

test('splitSteps: "하고", "…고", commas and 그리고; each part reads as a command', () => {
  expect(splitSteps('크롬 켜고 bookdam 서버 켜줘')).toEqual(['크롬 켜', 'bookdam 서버 켜줘'])
  expect(splitSteps('빌드하고 테스트 돌려줘')).toEqual(['빌드해', '테스트 돌려줘'])
  expect(splitSteps('슬랙 열고, 서버 켜고 그리고 테스트 돌리고 로그 보여줘')).toEqual([
    '슬랙 열어',
    '서버 켜',
    '테스트 돌려',
    '로그 보여줘'
  ])
  for (const s of splitSteps('크롬 켜고 bookdam 서버 켜고 빌드하고 테스트 돌리고 로그 보여줘')) {
    expect(matchIntent(s), s).not.toBeNull()
  }
})

test('parseMacroDefinition: "\'○○\'라고 하면 …" and "○○ 모드는 …"', () => {
  expect(parseMacroDefinition("'집중 모드'라고 하면 크롬 켜고 bookdam 서버 켜줘")).toEqual({
    name: '집중 모드',
    steps: ['크롬 켜', 'bookdam 서버 켜줘']
  })
  expect(parseMacroDefinition('출근이라고 하면 슬랙 켜고 메일 보여줘')).toEqual({
    name: '출근',
    steps: ['슬랙 켜', '메일 보여줘']
  })
  expect(parseMacroDefinition('회의 모드는 클로드 보여주고 서버 꺼줘')).toEqual({
    name: '회의 모드',
    steps: ['클로드 보여줘', '서버 꺼줘']
  })
  expect(parseMacroDefinition('크롬 켜줘')).toBeNull()
  expect(parseMacroDefinition('블로그는 bookdam이야')).toBeNull()
})

test('macroKey: the name said with or without "켜줘"/"해줘"', () => {
  expect(macroKey('집중 모드')).toBe('집중 모드')
  expect(macroKey('집중 모드 켜줘')).toBe('집중 모드')
  expect(macroKey('집중 모드 해줘.')).toBe('집중 모드')
  expect(macroKey('집중 모드를 시작해')).toBe('집중 모드')
})

test('stepLabel', () => {
  expect(stepLabel({ kind: 'launchApp', app: '크롬' })).toBe('크롬 켜기')
  expect(stepLabel({ kind: 'startServer', project: 'bookdam' })).toBe('bookdam 서버 켜기')
  expect(stepLabel({ kind: 'startServer' })).toBe('서버 켜기')
  expect(stepLabel({ kind: 'runTests' })).toBe('테스트 돌리기')
  expect(stepLabel({ kind: 'checkPort', port: 3000 })).toBe('3000번 포트 확인')
  expect(stepLabel({ kind: 'showMail' })).toBe('메일 보기')
})

let dir: string
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-macros-'))))
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('MacroBook: save, find by what is said, list, remove, cap', () => {
  let t = 1
  const store = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
  const book = new MacroBook(store, () => t++)
  book.save('집중 모드', [{ kind: 'launchApp', app: '크롬' }, { kind: 'startServer', project: 'bookdam' }])
  expect(book.find('집중 모드 켜줘')?.steps).toHaveLength(2)
  expect(book.find('집중')).toBeNull()
  expect(book.list().map((m) => m.name)).toEqual(['집중 모드'])
  expect(book.remove('집중 모드')).toBe('집중 모드')
  expect(book.remove('집중 모드')).toBeNull()
  for (let i = 0; i < MAX_MACROS + 2; i++) book.save(`묶음 ${i}번`, [{ kind: 'showMail' }])
  expect(book.list()).toHaveLength(MAX_MACROS)
  expect(book.find('묶음 0번')).toBeNull() // the oldest went
})

test('isConfirmStep: port kill, event save and container stop cannot be macro steps', () => {
  expect(isConfirmStep({ kind: 'killPort', port: 3000 })).toBe(true)
  expect(isConfirmStep({ kind: 'docker', op: 'stop', name: 'x' })).toBe(true)
  expect(isConfirmStep({ kind: 'docker', op: 'start', name: 'x' })).toBe(false)
  expect(isConfirmStep({ kind: 'launchApp', app: '크롬' })).toBe(false)
})

test('isConfirmStep: moving or deleting an event asks first, so no macro or routine holds it', () => {
  expect(isConfirmStep({ kind: 'moveEvent', words: ['치과'], date: null, time: '16:00' })).toBe(true)
  expect(isConfirmStep({ kind: 'deleteEvent', words: ['치과'] })).toBe(true)
})

test('a delegated task cannot be a macro or routine step (stage 3.5-5)', () => {
  const d = { kind: 'delegate' as const, task: '사진 PDF로 묶기', folders: [] }
  expect(isConfirmStep(d)).toBe(true)
  expect(confirmStepLabel(d)).toBe('맡기는 일')
})

test('a screen question cannot be a macro or routine step (stage 3.5-6)', () => {
  const s = { kind: 'askScreen' as const, question: '이거 뭐야', where: false }
  expect(isConfirmStep(s)).toBe(true)
  expect(confirmStepLabel(s)).toBe('화면 보기')
})

test('typing a reply cannot be a macro or routine step (stage 3.5-7)', () => {
  const t = { kind: 'typeText' as const, text: 'a' }
  expect(isConfirmStep(t)).toBe(true)
  expect(confirmStepLabel(t)).toBe('입력하기')
})

test('isConfirmStep: a chat message cannot be a macro step', () => {
  const i = { kind: 'chatMessage', app: 'discord', to: '민수', message: '안녕', indirect: false } as const
  expect(isConfirmStep(i)).toBe(true)
  expect(confirmStepLabel(i)).toBe('메시지 입력')
})

test('isConfirmStep: an integration call is a step only when judged a read', () => {
  const i = { kind: 'integrationCall' as const, integration: 'notes', tool: 'create_note', args: {} }
  expect(isConfirmStep(i)).toBe(true)
  expect(isConfirmStep(i, () => false)).toBe(true)
  expect(isConfirmStep(i, () => true)).toBe(false)
  expect(confirmStepLabel(i)).toBe('notes create_note')
})
