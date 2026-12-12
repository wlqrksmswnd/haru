import { expect, test } from 'vitest'
import { matchIntent } from '../../src/main/commands/matcher'
import { routeTranscript } from '../../src/main/voice/transcriptRoute'

test('hotkey empty → handle "" (orchestrator says 잘 못 들었어요)', () => {
  expect(routeTranscript('', 'hotkey')).toEqual({ kind: 'handle', text: '', ai: true })
})

test('hotkey text is passed through untouched', () => {
  expect(routeTranscript('하루야 서버 켜줘', 'hotkey')).toEqual({
    kind: 'handle',
    text: '하루야 서버 켜줘',
    ai: true
  })
})

// sherpa already heard "하루야" before waking, so a misspelled or missing wake word in the
// Whisper transcript is still a command
test('wake with misspelled wake word → handle the whole text', () => {
  expect(routeTranscript('하르야 서버 켜줘', 'wake')).toEqual({
    kind: 'handle',
    text: '하르야 서버 켜줘',
    ai: false,
    aiOnNameMiss: true
  })
})

test('wake without wake word → handle trimmed text', () => {
  expect(routeTranscript('  서버 켜줘 ', 'wake')).toEqual({
    kind: 'handle',
    text: '서버 켜줘',
    ai: false,
    aiOnNameMiss: true
  })
})

// A false wake on video/TV speech must not show "모르는 명령" bubbles or answer a pending card
test('wake without wake word and no known command → ignore quietly', () => {
  expect(routeTranscript('오늘 날씨가 참 좋네요', 'wake')).toEqual({
    kind: 'ignore',
    reason: 'no wake word, not a command'
  })
})

test('wake without wake word never answers a confirm or choice card', () => {
  expect(routeTranscript('네', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('2번', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
})

test('wake with wake word may still answer a card', () => {
  expect(routeTranscript('하루야 네', 'wake')).toEqual({ kind: 'handle', text: '네', ai: true })
})

test('wake with empty transcript → ignore with its own reason', () => {
  expect(routeTranscript('', 'wake')).toEqual({ kind: 'ignore', reason: 'empty transcript' })
  expect(routeTranscript('  ', 'wake')).toEqual({ kind: 'ignore', reason: 'empty transcript' })
})

test('wake with only wake word → ignore', () => {
  expect(routeTranscript('하루야', 'wake')).toEqual({
    kind: 'ignore',
    reason: 'nothing after wake word'
  })
})

test('wake "하루야 서버 켜줘" → handle "서버 켜줘", which is startServer', () => {
  const r = routeTranscript('하루야 서버 켜줘', 'wake')
  expect(r).toEqual({ kind: 'handle', text: '서버 켜줘', ai: true })
  if (r.kind === 'handle') expect(matchIntent(r.text).kind).toBe('startServer')
})

test('wake without wake word: a learned phrase counts as a command', () => {
  const learned = (t: string) => t === '3000 날려'
  expect(routeTranscript('3000 날려', 'wake', learned)).toEqual({
    kind: 'handle',
    text: '3000 날려',
    ai: false
  })
  expect(routeTranscript('오늘 날씨 좋다', 'wake', learned)).toMatchObject({ kind: 'ignore' })
})

test('wake without wake word: misheard and learning questions are not commands', () => {
  expect(routeTranscript('잘못 알아들었어', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('얼마나 배웠어', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('얼마나 빨라?', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 얼마나 빨라?', 'wake')).toMatchObject({ kind: 'handle' })
  // with the wake word they go through
  expect(routeTranscript('하루야 잘못 알아들었어', 'wake')).toMatchObject({ kind: 'handle' })
})

test('wake with another spelling of 하루야: answers and learning questions go through', () => {
  expect(routeTranscript('바로야 응', 'wake')).toEqual({ kind: 'handle', text: '응', ai: true })
  expect(routeTranscript('다루야 얼마나 배웠어?', 'wake')).toMatchObject({ kind: 'handle', text: '얼마나 배웠어?' })
})

// --- 후속 듣기: 카드가 뜬 뒤 호출어 없이 잠깐 듣는 녹음 ---

test('followup answers a waiting card without the wake word, rules only', () => {
  for (const t of ['응', '아니', '2번', '잘못 알아들었어']) {
    expect(routeTranscript(t, 'followup', undefined, true)).toEqual({ kind: 'handle', text: t, ai: false })
  }
})

test('followup "아니, ○○" is an answer too', () => {
  expect(routeTranscript('아니, 디스코드', 'followup', undefined, true)).toEqual({
    kind: 'handle',
    text: '아니, 디스코드',
    ai: false
  })
})

test('followup with the wake word is a full command', () => {
  expect(routeTranscript('하루야 서버 켜줘', 'followup', undefined, true)).toEqual({
    kind: 'handle',
    text: '서버 켜줘',
    ai: true
  })
})

test('followup ignores other speech, silence, and answers when no card is waiting', () => {
  const ignore = { kind: 'ignore', reason: 'followup, not an answer' }
  expect(routeTranscript('서버 켜줘', 'followup', undefined, true)).toEqual(ignore)
  expect(routeTranscript('오늘 날씨 어때', 'followup', undefined, true)).toEqual(ignore)
  expect(routeTranscript('', 'followup', undefined, true)).toEqual({ kind: 'ignore', reason: 'empty transcript' })
  expect(routeTranscript('응', 'followup', undefined, false)).toEqual({ kind: 'ignore', reason: 'followup, no card waiting' })
})

test('wake without wake word: a rule command may ask the AI only for a name it cannot find', () => {
  expect(routeTranscript('패스믹스 열어줘', 'wake')).toEqual({
    kind: 'handle',
    text: '패스믹스 열어줘',
    ai: false,
    aiOnNameMiss: true
  })
})

test('wake without wake word: a learned phrase gets no AI at all', () => {
  expect(routeTranscript('패스믹스 날려', 'wake', () => true)).toEqual({
    kind: 'handle',
    text: '패스믹스 날려',
    ai: false
  })
})

test('wake without wake word: game phrases are ignored (a video must not mark the browser a game)', () => {
  expect(routeTranscript('이거 게임이야', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('게임 모드 켜줘', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 이것도 게임이야', 'wake')).toMatchObject({ kind: 'handle', text: '이것도 게임이야' })
})

test('wake without wake word: closing an app is not taken (video speech)', () => {
  expect(routeTranscript('슬랙 꺼줘', 'wake').kind).toBe('ignore')
  expect(routeTranscript('하루야 슬랙 꺼줘', 'wake')).toEqual({ kind: 'handle', text: '슬랙 꺼줘', ai: true })
  // windows can be put back: taken like other commands
  expect(routeTranscript('크롬 왼쪽으로', 'wake').kind).toBe('handle')
})

test('wake without wake word: arithmetic is not answered (a video saying "2 더하기 2")', () => {
  expect(routeTranscript('2 더하기 2', 'wake').kind).toBe('ignore')
  expect(routeTranscript('하루야 2 더하기 2', 'wake')).toEqual({ kind: 'handle', text: '2 더하기 2', ai: true })
})

test('wake without wake word: the clipboard is not sent anywhere', () => {
  expect(routeTranscript('복사한 거 영어로', 'wake').kind).toBe('ignore')
  expect(routeTranscript('복사한 거 보여줘', 'wake').kind).toBe('ignore')
})

test('a reminder without the wake word is still set (stage 3.5-4)', () => {
  expect(routeTranscript('10분 뒤에 알려줘', 'wake')).toMatchObject({ kind: 'handle' })
  expect(routeTranscript('타이머 취소해줘', 'wake')).toMatchObject({ kind: 'handle' })
})

test('wake without wake word: routines and event edits are not taken (video speech)', () => {
  for (const t of ['1번 루틴 지워줘', '평일 8시마다 일정 요약해줘', '치과 일정 지워줘', '치과 일정 4시로 옮겨줘'])
    expect(routeTranscript(t, 'wake').kind, t).toBe('ignore')
  expect(routeTranscript('하루야 1번 루틴 지워줘', 'wake')).toEqual({ kind: 'handle', text: '1번 루틴 지워줘', ai: true })
})

test('without a wake word, agent status and cancel are dropped (a video saying it)', () => {
  expect(routeTranscript('맡긴 일 그만해줘', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('맡긴 일 어떻게 됐어', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 맡긴 일 그만해줘', 'wake')).toMatchObject({ kind: 'handle', text: '맡긴 일 그만해줘' })
})

test('wake without wake word: a screen question is not taken (no screenshot for video speech)', () => {
  expect(routeTranscript('이거 뭐야', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('나이트 라이트 어디서 켜', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
})

test('without a wake word, typing a reply is dropped (video speech must not type)', () => {
  expect(routeTranscript('답장 좋아', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('안녕이라고 입력해줘', 'wake')).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 답장 좋아', 'wake')).toMatchObject({ kind: 'handle', text: '답장 좋아' })
  expect(routeTranscript('답장 좋아', 'followup', () => false, true)).toMatchObject({ kind: 'ignore' })
})

test('dictation text is typed whatever it says, even a command', () => {
  expect(routeTranscript('크롬 켜줘', 'dictation')).toEqual({ kind: 'dictation', text: '크롬 켜줘' })
})

test('"받아써줘" without a wake word is ignored (a video could start a dictation)', () => {
  expect(routeTranscript('받아써줘', 'wake').kind).toBe('ignore')
  expect(routeTranscript('하루야 받아써줘', 'wake')).toMatchObject({ kind: 'handle', text: '받아써줘' })
})

test('without a wake word, pressing a control is dropped (a video must not press buttons)', () => {
  expect(routeTranscript('스포티파이에서 셔플 켜', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('저장 버튼 눌러줘', 'followup', () => false, true)).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 저장 버튼 눌러줘', 'wake')).toMatchObject({ kind: 'handle', text: '저장 버튼 눌러줘' })
})

test('without a wake word, Spotify sentences are dropped (a video must not start music)', () => {
  expect(routeTranscript('아이유 좋은 날 틀어줘', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('지금 나오는 노래 뭐야', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('하루야 아이유 좋은 날 틀어줘', 'wake')).toMatchObject({ kind: 'handle', text: '아이유 좋은 날 틀어줘' })
})

test('without a wake word, a chat message is dropped (a video must not open a chat room)', () => {
  expect(routeTranscript('디스코드로 민수한테 10분 늦는다고 보내줘', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('디스코드로 민수한테 10분 늦는다고 보내줘', 'followup', () => false, true)).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 디스코드로 민수한테 10분 늦는다고 보내줘', 'wake')).toMatchObject({ kind: 'handle' })
})

// final review (ruling 14): one kind set, shared with the orchestrator's AI path
test('NEVER_WITHOUT_WAKE holds the app-control kinds and screen questions', async () => {
  const { NEVER_WITHOUT_WAKE } = await import('../../src/main/voice/transcriptRoute')
  for (const k of ['typeText', 'pressControl', 'chatMessage', 'dictate', 'askScreen', 'closeApp', 'confirm', 'choose'])
    expect(NEVER_WITHOUT_WAKE.has(k as never)).toBe(true)
  expect(NEVER_WITHOUT_WAKE.has('launchApp' as never)).toBe(false)
})

test('no wake word: every kind of the shared set is ignored', () => {
  for (const said of ['답장 좋아', '저장 버튼 눌러줘', '디스코드로 민수한테 늦는다고 보내줘', '받아써줘']) {
    expect(routeTranscript(said, 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  }
})

// stage 3.5-8: a video saying "노트에 메모 만들어줘" must not write into the user's notes
test('integration calls never run without the wake word', async () => {
  const { NEVER_WITHOUT_WAKE } = await import('../../src/main/voice/transcriptRoute')
  expect(NEVER_WITHOUT_WAKE.has('integrationCall')).toBe(true)
  expect(routeTranscript('노트에 메모 만들어줘', 'wake')).toEqual({ kind: 'ignore', reason: 'no wake word, not a command' })
  expect(routeTranscript('노트에 메모 만들어줘', 'followup', () => false, true)).toMatchObject({ kind: 'ignore' })
  expect(routeTranscript('하루야 노트에 메모 만들어줘', 'wake')).toMatchObject({ kind: 'handle', ai: true })
})
