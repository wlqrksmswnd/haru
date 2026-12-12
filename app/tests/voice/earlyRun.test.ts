import { expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import { earlyIntent, sameIntent } from '../../src/main/voice/earlyRun'

const early = (t: string, s: Parameters<typeof earlyIntent>[1]) => earlyIntent(t, s, (x) => matchIntent(x))

test('a hotkey or wake recording with a safe command runs early', () => {
  expect(early('크롬 켜줘', 'hotkey')?.kind).toBe('launchApp')
  expect(early('하루야 크롬 켜줘', 'wake')?.kind).toBe('launchApp')
  expect(early('볼륨 30으로 해줘', 'hotkey')).toEqual({ kind: 'volume', op: 'set', level: 30 })
})

test('no wake word, a follow-up, dictation or an unsafe kind: nothing early', () => {
  expect(early('크롬 켜줘', 'wake')).toBeNull()
  expect(early('하루야', 'wake')).toBeNull()
  expect(early('응', 'followup')).toBeNull()
  expect(early('크롬 켜줘', 'followup')).toBeNull()
  expect(early('크롬 켜줘', 'dictation')).toBeNull()
  expect(early('크롬 꺼줘', 'hotkey')).toBeNull() // closeApp
  expect(early('포트 3000 꺼줘', 'hotkey')).toBeNull()
})

test('빈 실시간 글은 미리 실행하지 않음', () => {
  expect(early('', 'hotkey')).toBeNull()
  expect(early('   ', 'wake')).toBeNull()
})

test('sameIntent: names without spaces or case; values compared', () => {
  expect(sameIntent({ kind: 'launchApp', app: 'Chrome' }, { kind: 'launchApp', app: 'chrome ' })).toBe(true)
  expect(sameIntent({ kind: 'launchApp', app: '크롬' }, { kind: 'launchApp', app: '엣지' })).toBe(false)
  expect(sameIntent({ kind: 'volume', op: 'set', level: 30 }, { kind: 'volume', op: 'set', level: 40 })).toBe(false)
  expect(sameIntent({ kind: 'volume', op: 'up' }, { kind: 'volume', op: 'up' })).toBe(true)
  expect(sameIntent({ kind: 'launchApp', app: '크롬' }, { kind: 'closeApp', app: '크롬' })).toBe(false)
  const a = matchIntent('크롬 최대화해줘')!
  expect(sameIntent(a, matchIntent('크롬 최대화해줘')!)).toBe(true)
  expect(sameIntent(a, matchIntent('크롬 앞으로 가져와')!)).toBe(false)
})
