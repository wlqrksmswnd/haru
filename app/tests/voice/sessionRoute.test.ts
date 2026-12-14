import { describe, expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import type { LearnedMatch } from '../../src/main/learn/phrases'
import {
  callIn,
  earlyAllowed,
  isDismiss,
  isStopOrDismiss,
  oneShotPlan,
  routeSession,
  type SessionRoute
} from '../../src/main/voice/sessionRoute'

type Ctx = { fresh?: boolean; card?: 'answerable' | 'waiting' | null; learned?: LearnedMatch }
const route = (text: string, c: Ctx = {}): SessionRoute =>
  routeSession(text, {
    fresh: c.fresh ?? false,
    card: c.card ?? null,
    match: (t) => matchIntent(t),
    learned: () => c.learned ?? null
  })

const none: Ctx = {}
const fresh: Ctx = { fresh: true }
const waiting: Ctx = { card: 'waiting' }
const answerable: Ctx = { card: 'answerable' }

const command = (text: string): SessionRoute => ({ kind: 'command', text })
const answer = (text: string): SessionRoute => ({ kind: 'answer', text })
const ignore = (reason: Extract<SessionRoute, { kind: 'ignore' }>['reason']): SessionRoute => ({ kind: 'ignore', reason })
const needWake: SessionRoute = { kind: 'hint', hint: 'needWake' }
const cardNeedsWake: SessionRoute = { kind: 'hint', hint: 'cardNeedsWake' }
const cancel: SessionRoute = { kind: 'cancel' }
const close: SessionRoute = { kind: 'close' }
const dismiss: SessionRoute = { kind: 'dismiss' }
const called: SessionRoute = { kind: 'called' }
const launchChrome: SessionRoute = { kind: 'quiet', text: '크롬 켜줘', intent: { kind: 'launchApp', app: '크롬' } }

// toStrictEqual: an ignored sentence or a hint must not carry the text along
const rows: [string, [string, Ctx, SessionRoute][]][] = [
  [
    'empty, filler and the wake word alone',
    [
      ['', none, ignore('empty')],
      ['  ', none, ignore('empty')],
      ['...', none, ignore('empty')],
      ['', fresh, ignore('empty')],
      ['음…', none, ignore('filler')],
      ['어어', none, ignore('filler')],
      ['으음~', none, ignore('filler')],
      ['흠.', none, ignore('filler')],
      ['음…', fresh, ignore('filler')],
      ['하루야', none, called],
      ['하루야!', waiting, called],
      ['하루야, 음…', none, called],
      ['음, 하루야', none, called],
      ['하루야 하루야', none, called],
      ['하루야, 하루야!', waiting, called],
      // everyday words, not the wake word
      ['별로야', none, ignore('not for haru')],
      ['별로야, 그건 아닌 것 같아', waiting, ignore('not for haru')],
      ['별로야, 가 봐', none, ignore('not for haru')]
    ]
  ],
  [
    'said to Haru',
    [
      ['하루야, 내일 일정 뭐야?', none, command('내일 일정 뭐야?')],
      ['내일 날씨 어때', fresh, command('내일 날씨 어때')],
      [' 크롬 켜줘 ', fresh, command('크롬 켜줘')],
      ['하루야 3000번 포트 꺼줘', none, command('3000번 포트 꺼줘')],
      ['하루야 크롬 켜줘', waiting, command('크롬 켜줘')],
      ['하루야, 응', waiting, command('응')],
      ['하루야, 응', answerable, command('응')],
      ['하루야, 아니, 디스코드', waiting, command('아니, 디스코드')],
      ['하루야 멈춰', none, command('멈춰')],
      ['멈춰', fresh, command('멈춰')],
      // forgets the learned phrase just used
      ['하루야, 아니', none, command('아니')],
      ['아니', fresh, command('아니')]
    ]
  ],
  [
    'sent back: only the whole sentence',
    [
      ['이제 가 봐', none, dismiss],
      ['들어가.', none, dismiss],
      ['이만 들어가', none, dismiss],
      ['하루야 이제 가 봐', none, dismiss],
      ['가봐', fresh, dismiss],
      ['들어가 봐', waiting, dismiss],
      ['학교 가 봐', none, ignore('not for haru')],
      ['하루야 학교 가 봐', none, command('학교 가 봐')]
    ]
  ],
  [
    'stop words',
    [
      ['됐어', none, close],
      ['하루야 됐어', none, close],
      ['하루야 그만', none, ignore('nothing to stop')],
      ['하루야 취소', none, ignore('nothing to stop')],
      ['됐어', waiting, cancel],
      ['그만', none, ignore('nothing to stop')],
      ['취소', none, ignore('nothing to stop')],
      ['아니', none, ignore('nothing to stop')],
      ['그만', waiting, cancel],
      ['멈춰', waiting, cancel],
      ['취소.', waiting, cancel],
      ['아니', waiting, cancel],
      ['그만', answerable, cancel],
      ['하루야 그만', waiting, cancel],
      // a media key may start music as well as stop it
      ['멈춰', none, needWake],
      ['하루아침에 다 됐어', none, ignore('not for haru')]
    ]
  ],
  [
    'answers to a card',
    [
      ['네', answerable, answer('네')],
      ['네', waiting, cardNeedsWake],
      ['네', none, ignore('not for haru')],
      ['2번', answerable, answer('2번')],
      ['2번', waiting, cardNeedsWake],
      ['2번', none, ignore('not for haru')],
      ['아니요', answerable, answer('아니요')],
      ['잘못 알아들었어', answerable, answer('잘못 알아들었어')],
      ['아니, 디스코드', answerable, answer('아니, 디스코드')],
      ['아니, 디스코드', waiting, cardNeedsWake],
      ['아니, 디스코드', none, ignore('not for haru')],
      // Whisper writes "응" as "음": a yes while the card may be answered, filler at any other time
      ['음', answerable, answer('음')],
      ['어', answerable, answer('어')],
      ['음', { card: 'answerable', fresh: true }, answer('음')],
      ['하루야, 음', answerable, answer('음')],
      ['흠', answerable, ignore('filler')],
      ['음', waiting, ignore('filler')]
    ]
  ],
  [
    'commands without the wake word',
    [
      ['크롬 켜줘', none, launchChrome],
      [
        '네이버 들어가줘',
        none,
        { kind: 'quiet', text: '네이버 들어가줘', intent: { kind: 'openSite', url: 'https://www.naver.com', label: '네이버' } }
      ],
      ['3000번 포트 꺼줘', none, needWake],
      ['이거 뭐야', none, needWake],
      ['postgres 컨테이너 꺼줘', none, needWake],
      // its result would take the waiting card away
      ['크롬 켜줘', waiting, needWake],
      ['크롬 켜줘', answerable, needWake],
      ['내일 날씨 어때', none, ignore('not for haru')],
      ['내일 날씨 어때', waiting, ignore('not for haru')]
    ]
  ]
]

for (const [name, cases] of rows) {
  describe(name, () => {
    test.each(cases)('"%s" %o', (text, ctx, expected) => {
      expect(route(text, ctx)).toStrictEqual(expected)
    })
  })
}

describe('learned phrases', () => {
  const slack: LearnedMatch = { key: '업무 준비', intent: { kind: 'launchApp', app: 'Slack' } }
  const ask: LearnedMatch = { key: '화면 좀', intent: { kind: 'askScreen', question: '이거 뭐야', where: false } }
  const kill: LearnedMatch = { key: '{} 날려', intent: { kind: 'killPort', port: 3000 } }

  test('one with little harm runs quietly', () => {
    expect(route('업무 준비', { learned: slack })).toStrictEqual({
      kind: 'quiet',
      text: '업무 준비',
      intent: slack.intent,
      learned: slack
    })
  })

  test('the risk table and a waiting card hold for it too', () => {
    expect(route('화면 좀', { learned: ask })).toStrictEqual(needWake)
    expect(route('삼천 날려', { learned: kill })).toStrictEqual(needWake)
    expect(route('업무 준비', { learned: slack, card: 'waiting' })).toStrictEqual(needWake)
  })

  test('the rules come first', () => {
    expect(route('크롬 켜줘', { learned: slack })).toStrictEqual(launchChrome)
  })

  test('stop and dismiss words stay what they are', () => {
    expect(route('가 봐', { learned: slack })).toStrictEqual(dismiss)
    expect(route('그만', { learned: slack })).toStrictEqual(ignore('nothing to stop'))
    expect(route('됐어', { learned: slack })).toStrictEqual(close)
  })
})

test('isDismiss: the five sentences, with or without the wake word', () => {
  for (const t of ['이제 가 봐', '가 봐', '들어가', '들어가 봐', '이만 들어가', '하루야, 이제 가봐.', '다루야 가 봐'])
    expect(isDismiss(t), t).toBe(true)
  for (const t of ['', '하루야', '됐어', '네이버 들어가줘', '학교 가 봐', '이제 가 봐야 해', '별로야, 가 봐'])
    expect(isDismiss(t), t).toBe(false)
})

test('isStopOrDismiss: whole sentences only, and not "아니", which is an answer', () => {
  for (const t of ['멈춰', '그만!', '취소', '됐어.', '이제 가 봐', '하루야, 그만']) expect(isStopOrDismiss(t), t).toBe(true)
  for (const t of ['아니', '응', '', '하루야', '취소해 줘야 해', '노래 멈춰 줘']) expect(isStopOrDismiss(t), t).toBe(false)
})

test('callIn: a wake recording calls Haru only with the wake word in its text', () => {
  const wake = (t: string, beside = false) => callIn(t, 'wake', beside)
  for (const t of ['하루야, 크롬 켜 줘', '음, 하루야 크롬 켜 줘', '하루야, 응', '하루야, 멈춰']) expect(wake(t), t).toBe('command')
  for (const t of ['하루야', '하루야!', '하루야 하루야', '하루야, 음…']) expect(wake(t), t).toBe('bare')
  for (const t of ['하루야, 이제 가 봐', '하루야 들어가']) expect(wake(t), t).toBe('dismiss')
  for (const t of ['', '별로야 크롬 켜 줘', '별로야', '크롬 켜 줘', '음']) {
    expect(wake(t), t).toBeNull()
    expect(wake(t, true), t).toBeNull()
  }
})

describe('oneShotPlan', () => {
  const now = { calls: true, beside: false, sentBack: false }
  const back = { ...now, sentBack: true }

  test('without a dismissal: what callIn says, else handled as always', () => {
    expect(oneShotPlan('하루야', 'wake', now)).toBe('called')
    expect(oneShotPlan('하루야, 크롬 켜 줘', 'wake', now)).toBe('summon')
    expect(oneShotPlan('하루야, 이제 가 봐', 'wake', now)).toBe('dismiss')
    expect(oneShotPlan('별로야 크롬 켜 줘', 'wake', now)).toBe('handle')
    expect(oneShotPlan('크롬 켜 줘', 'hotkey', { ...now, beside: true })).toBe('handle')
    expect(oneShotPlan('응', 'followup', now)).toBe('handle')
  })

  test('continuous listening off (or nobody there): always handled as before', () => {
    for (const source of ['wake', 'hotkey', 'followup', 'dictation'] as const)
      for (const t of ['', '하루야', '하루야, 크롬 켜 줘', '하루야, 이제 가 봐', '응'])
        expect(oneShotPlan(t, source, { ...now, calls: false }), `${source} ${t}`).toBe('handle')
  })

  test('sent back during a wake recording: its command runs once, and Haru is not called again', () => {
    for (const ctx of [back, { ...back, beside: true }, { ...back, calls: false }]) {
      expect(oneShotPlan('하루야, 크롬 켜 줘', 'wake', ctx)).toBe('once')
      expect(oneShotPlan('하루야', 'wake', ctx)).toBe('drop')
      expect(oneShotPlan('하루야, 음…', 'wake', ctx)).toBe('drop')
      expect(oneShotPlan('하루야, 이제 가 봐', 'wake', ctx)).toBe('drop')
    }
    expect(oneShotPlan('크롬 켜 줘', 'wake', back)).toBe('once') // as at rest, with no follow-up
  })

  test('sent back during a taken-over or follow-up recording: whatever it heard is dropped', () => {
    for (const source of ['hotkey', 'followup'] as const)
      for (const t of ['', '크롬 켜 줘', '하루야, 크롬 켜 줘', '응', '이제 가 봐'])
        expect(oneShotPlan(t, source, back), `${source} ${t}`).toBe('drop')
  })

  test('a dictation is typed all the same', () => {
    for (const t of ['', '이제 가 봐', '하루야']) expect(oneShotPlan(t, 'dictation', back), t).toBe('handle')
  })

  test('no early run on a recording that will be dropped', () => {
    expect(earlyAllowed('hotkey', true)).toBe(false)
    expect(earlyAllowed('wake', true)).toBe(true)
    for (const s of ['hotkey', 'wake'] as const) expect(earlyAllowed(s, false)).toBe(true)
  })
})

test('callIn: an F8 recording counts only beside the user, the others never', () => {
  expect(callIn('이제 가 봐', 'hotkey', true)).toBe('dismiss')
  expect(callIn('하루야', 'hotkey', true)).toBe('bare')
  expect(callIn('하루야, 크롬 켜 줘', 'hotkey', true)).toBe('command')
  expect(callIn('크롬 켜 줘', 'hotkey', true)).toBeNull()
  expect(callIn('이제 가 봐', 'hotkey', false)).toBeNull()
  for (const t of ['이제 가 봐', '하루야', '하루야, 크롬 켜 줘']) {
    expect(callIn(t, 'dictation', true), t).toBeNull()
    expect(callIn(t, 'followup', false), t).toBeNull()
  }
})
