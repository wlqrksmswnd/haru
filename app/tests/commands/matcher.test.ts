import { expect, test } from 'vitest'
import { isDelegateCue, matchIntent } from '../../src/main/commands/matcher'

test.each([
  ['디스코드 켜줘', { kind: 'launchApp', app: '디스코드' }],
  ['크롬 실행해줘.', { kind: 'launchApp', app: '크롬' }],
  ['디코 열어줘', { kind: 'launchApp', app: '디코' }],
  // Whisper wrote "하루 서버 켜줘" as "하루 서버 열어줘" in every setting (bench 2026-12-05)
  ['하루 서버 열어줘', { kind: 'startServer', project: '하루' }],
  ['크롬 열어', { kind: 'launchApp', app: '크롬' }],
  ['3000번 포트 쓰고 있어?', { kind: 'checkPort', port: 3000 }],
  ['삼천번 포트 확인해줘', { kind: 'checkPort', port: 3000 }],
  ['포트 5173 확인', { kind: 'checkPort', port: 5173 }],
  ['3000번 포트 꺼줘', { kind: 'killPort', port: 3000 }],
  ['3,000번 포트 확인해줘', { kind: 'checkPort', port: 3000 }],
  ['포트 5,173 꺼줘', { kind: 'killPort', port: 5173 }],
  ['8080번 포트 날려', { kind: 'killPort', port: 8080 }],
  ['포트 3000 날려버려', { kind: 'killPort', port: 3000 }],
  ['path mix 프로젝트 열어줘', { kind: 'openProject', project: 'path mix' }],
  ['프로젝트 열어줘', { kind: 'openProject' }],
  ['서버 켜줘', { kind: 'startServer' }],
  ['북담 서버 켜줘', { kind: 'startServer', project: '북담' }],
  ['서버 꺼줘', { kind: 'stopServer' }],
  ['서버 다시 켜줘', { kind: 'restartServer' }],
  ['서버 재시작해줘', { kind: 'restartServer' }],
  ['로그 보여줘', { kind: 'showLogs' }],
  ['응', { kind: 'confirm', yes: true }],
  // Whisper often writes a short "응" as "음" (PC test 2026-12-05)
  ['음', { kind: 'confirm', yes: true }],
  ['어 그래', { kind: 'confirm', yes: true }],
  ['아니', { kind: 'confirm', yes: false }],
  ['아니요', { kind: 'confirm', yes: false }],
  ['아니에요', { kind: 'confirm', yes: false }],
  ['취소해', { kind: 'confirm', yes: false }],
  ['2번', { kind: 'choose', index: 1 }],
  ['1번이요.', { kind: 'choose', index: 0 }],
  ['삼번 거', { kind: 'choose', index: 2 }],
  ['두 번째', { kind: 'choose', index: 1 }],
  ['첫번째로', { kind: 'choose', index: 0 }],
  ['네 번째 거', { kind: 'choose', index: 3 }],
  ['서버 다른 걸로 켜줘', { kind: 'startServer', reselect: true }],
  ['북담 서버 골라서 켜줘', { kind: 'startServer', project: '북담', reselect: true }],
  ['3000번 포트', { kind: 'checkPort', port: 3000 }],
  ['프로그램 켜줘', { kind: 'launchApp', app: '프로그램' }],
  ['프로그램 실행해줘', { kind: 'launchApp', app: '프로그램' }],
  ['블로그 켜줘', { kind: 'launchApp', app: '블로그' }],
  ['로그인 창 켜줘', { kind: 'launchApp', app: '로그인 창' }],
  ['크롬 로그인 켜줘', { kind: 'launchApp', app: '크롬 로그인' }],
  ['서버 로그 보여줘', { kind: 'showLogs' }],
  ['북담 서버 로그 보여줘', { kind: 'showLogs', project: '북담' }],
  ['지금 포트 3000 쓰는 거 있어', { kind: 'checkPort', port: 3000 }],
  ['서버 포트 3000 꺼줘', { kind: 'killPort', port: 3000 }]
])('%s', (text, intent) => expect(matchIntent(text)).toEqual(intent))

test('unknown sentence → null', () => expect(matchIntent('오늘 날씨 어때')).toBeNull())
test('empty → null', () => expect(matchIntent('  ')).toBeNull())

test.each([
  ['클로드 보여줘', { kind: 'showClaude' }],
  ['Claude 열어줘', { kind: 'showClaude' }],
  ['클로드 띄워줘', { kind: 'showClaude' }],
  ['디스코드 켜줘', { kind: 'launchApp', app: '디스코드' }]
])('%s → %j (Claude window)', (text, want) => expect(matchIntent(text)).toEqual(want))

test.each([
  ['테스트 돌려줘', { kind: 'runTests' }],
  ['테스트해줘', { kind: 'runTests' }],
  ['하루 테스트 돌려줘', { kind: 'runTests', project: '하루' }],
  ['테스트 실행해줘', { kind: 'runTests' }],
  ['빌드해줘', { kind: 'runBuild' }],
  ['블로그 빌드 돌려줘', { kind: 'runBuild', project: '블로그' }],
  ['빌드 실행해줘', { kind: 'runBuild' }],
  ['테스트 로그 보여줘', { kind: 'showTestLogs' }],
  ['하루 테스트 로그 보여줘', { kind: 'showTestLogs', project: '하루' }],
  ['로그 보여줘', { kind: 'showLogs' }],
  ['테스트 멈춰', { kind: 'stopTests' }],
  ['테스트 그만', { kind: 'stopTests' }],
  ['테스트 꺼줘', { kind: 'stopTests' }]
])('%s → %j (build/test)', (text, want) => expect(matchIntent(text)).toEqual(want))

test.each([
  ['빌드 멈춰', { kind: 'stopTests' }],
  ['빌드 그만해', { kind: 'stopTests' }],
  ['빌드 로그 보여줘', { kind: 'showTestLogs' }],
  ['블로그 빌드 로그 보여줘', { kind: 'showTestLogs', project: '블로그' }]
])('%s → %j (build stop/logs)', (text, want) => expect(matchIntent(text)).toEqual(want))

test.each([
  ['잘못 알아들었어', { kind: 'misheard' }],
  ['잘못 들었어.', { kind: 'misheard' }],
  ['그거 아니야', { kind: 'misheard' }],
  ['얼마나 배웠어?', { kind: 'learningStats' }],
  ['뭐 배웠어', { kind: 'learningStats' }],
  ['얼마나 빨라?', { kind: 'voiceStats' }],
  ['얼마나 빨라요', { kind: 'voiceStats' }],
  ['귀 상태 어때?', { kind: 'voiceStats' }],
  ['받아쓰기 상태는 어때', { kind: 'voiceStats' }],
  ['잘 들려?', { kind: 'voiceStats' }]
])('learning phrases: %s', (text, intent) => {
  expect(matchIntent(text)).toEqual(intent)
})

test.each([
  ['이것도 게임이야', { kind: 'markGame', game: true }],
  ['이거 게임이야.', { kind: 'markGame', game: true }],
  ['이건 게임 아니야', { kind: 'markGame', game: false }],
  ['이거 게임 아니야', { kind: 'markGame', game: false }],
  ['게임 모드 켜줘', { kind: 'gameMode', on: true }],
  ['게임모드 꺼줘', { kind: 'gameMode', on: false }]
])('game phrases: %s', (text, intent) => {
  expect(matchIntent(text)).toEqual(intent)
})

test('아니 still confirm no; 서버 켜줘 still startServer', () => {
  expect(matchIntent('아니')).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('서버 켜줘')).toEqual({ kind: 'startServer' })
})

test('port with 번 after it: 포트 3000번', () => {
  expect(matchIntent('포트 3000번 확인해줘')).toEqual({ kind: 'checkPort', port: 3000 })
  expect(matchIntent('포트 8081번 꺼줘')).toEqual({ kind: 'killPort', port: 8081 })
})

// Google (2026-12-05): events and mail, before the app rule ("만들어줘", "열어줘")
test('Google: add an event, ask for the schedule or mail', () => {
  const now = new Date(2026, 11, 5, 10, 0)
  expect(matchIntent('내일 오후 3시에 치과 일정 잡아줘', now)).toEqual({
    kind: 'addEvent',
    event: { title: '치과', date: '2026-12-06', time: '15:00' }
  })
  // The rules cannot read the date: nobody by rule, so the AI gets it
  expect(matchIntent('다음 주 셋째 금요일 회의 잡아줘', now)).toBe(null)
  expect(matchIntent('오늘 일정 알려줘', now)).toEqual({ kind: 'showSchedule', day: 'today' })
  expect(matchIntent('내일 일정 있어?', now)).toEqual({ kind: 'showSchedule', day: 'tomorrow' })
  expect(matchIntent('메일 온 거 있어', now)).toEqual({ kind: 'showMail' })
  expect(matchIntent('크롬 켜줘', now)).toEqual({ kind: 'launchApp', app: '크롬' })
  expect(matchIntent('메일 앱 켜줘', now)).toEqual({ kind: 'launchApp', app: '메일 앱' })
})

test.each(['AI 얼마나 썼어?', 'ai 얼마나 썼어', '에이아이 얼마나 썼어', 'AI 비용 얼마야', 'AI 얼마 썼어'])(
  'AI spend: %s',
  (text) => expect(matchIntent(text)).toEqual({ kind: 'aiBudget' })
)

test.each([
  ['기억해: 블로그는 bookdam이야', '블로그는 bookdam이야'],
  ['기억해 블로그는 bookdam이야.', '블로그는 bookdam이야'],
  ['블로그는 bookdam이라고 기억해', '블로그는 bookdam'],
  ['노트 앱은 옵시디언이라고 기억해 줘', '노트 앱은 옵시디언'],
  ['앞으로 블로그는 bookdam을 말하는 거야', '블로그는 bookdam을 말하는 거야'],
  ['앞으로는 서버는 app 폴더 거야', '서버는 app 폴더 거야']
])('remember: %s', (text, rule) => expect(matchIntent(text)).toEqual({ kind: 'remember', text: rule }))

test.each(['기억한 거 보여줘', '뭐 기억해?', '기억하는 거 알려줘', '뭘 기억하고 있어'])(
  'show rules: %s',
  (text) => expect(matchIntent(text)).toEqual({ kind: 'showRules' })
)

test.each([
  ['2번 잊어줘', { kind: 'forgetRule', index: 1 }],
  ['3번 기억 지워줘', { kind: 'forgetRule', index: 2 }],
  ['블로그 잊어줘', { kind: 'forgetRule', text: '블로그' }],
  ['블로그 기억 잊어줘', { kind: 'forgetRule', text: '블로그' }],
  ['블로그는 bookdam이라는 거 잊어버려', { kind: 'forgetRule', text: '블로그는 bookdam' }]
])('forget a rule: %s', (text, intent) => expect(matchIntent(text)).toEqual(intent))

test('"기억해" alone, and "잘못 알아들었어", stay what they were', () => {
  expect(matchIntent('기억해')).toBeNull()
  expect(matchIntent('잘못 알아들었어')).toEqual({ kind: 'misheard' })
  expect(matchIntent('2번')).toEqual({ kind: 'choose', index: 1 })
})

test('macros: define, show, forget', () => {
  expect(matchIntent("'집중 모드'라고 하면 크롬 켜고 bookdam 서버 켜줘")).toEqual({
    kind: 'defineMacro',
    name: '집중 모드',
    steps: ['크롬 켜', 'bookdam 서버 켜줘']
  })
  expect(matchIntent('묶음 보여줘')).toEqual({ kind: 'showMacros' })
  expect(matchIntent('묶음 뭐 있어?')).toEqual({ kind: 'showMacros' })
  expect(matchIntent('집중 모드 묶음 지워줘')).toEqual({ kind: 'forgetMacro', name: '집중 모드' })
})

test('VS Code phrasing and object particles (bench ①)', () => {
  expect(matchIntent('VS 코드로 열어줘')).toEqual({ kind: 'openProject' })
  expect(matchIntent('VS 코드로 하루 열어줘')).toEqual({ kind: 'openProject', project: '하루' })
  expect(matchIntent('vscode에서 bookdam 프로젝트 열어줘')).toEqual({ kind: 'openProject', project: 'bookdam' })
  expect(matchIntent('VS 코드를 열어줘')).toEqual({ kind: 'launchApp', app: 'VS 코드' })
  expect(matchIntent('크롬을 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
  expect(matchIntent('을 켜줘')).toEqual({ kind: 'launchApp', app: '을' })
})

test('"개발 서버" is no project name (bench ②)', () => {
  expect(matchIntent('개발 서버 로그 보여줘')).toEqual({ kind: 'showLogs' })
  expect(matchIntent('개발 서버 켜줘')).toEqual({ kind: 'startServer' })
  expect(matchIntent('하루 개발 서버 꺼줘')).toEqual({ kind: 'stopServer', project: '하루' })
  expect(matchIntent('하루 개발 서버 로그 보여줘')).toEqual({ kind: 'showLogs', project: '하루' })
})

test('English task words (bench ③)', () => {
  expect(matchIntent('Build 해줘')).toEqual({ kind: 'runBuild' })
  expect(matchIntent('Test 멈춰')).toEqual({ kind: 'stopTests' })
  expect(matchIntent('test 돌려줘')).toEqual({ kind: 'runTests' })
  expect(matchIntent('latest 열어줘')).toEqual({ kind: 'launchApp', app: 'latest' })
})

test('windows: arrange and close (stage 3.5-2)', () => {
  expect(matchIntent('크롬 왼쪽, VS Code 오른쪽')).toEqual({
    kind: 'arrangeWindows',
    placements: [
      { app: '크롬', place: 'left', screen: 'current' },
      { app: 'VS Code', place: 'right', screen: 'current' }
    ]
  })
  expect(matchIntent('터미널 왼쪽으로')).toEqual({
    kind: 'arrangeWindows',
    placements: [{ app: '터미널', place: 'left', screen: 'current' }]
  })
  expect(matchIntent('크롬 최대화해줘')).toMatchObject({ kind: 'arrangeWindows' })
  expect(matchIntent('크롬 앞으로 가져와')).toMatchObject({ kind: 'arrangeWindows' })
  expect(matchIntent('슬랙 꺼줘')).toEqual({ kind: 'closeApp', app: '슬랙' })
  expect(matchIntent('크롬 닫아줘')).toEqual({ kind: 'closeApp', app: '크롬' })
  // unchanged
  expect(matchIntent('테스트 멈춰')).toEqual({ kind: 'stopTests' })
  expect(matchIntent('서버 꺼줘')).toEqual({ kind: 'stopServer' })
  expect(matchIntent('게임 모드 꺼줘')).toEqual({ kind: 'gameMode', on: false })
  expect(matchIntent('포트 3000 꺼줘')).toEqual({ kind: 'killPort', port: 3000 })
  expect(matchIntent('크롬 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
  expect(matchIntent('2번')).toEqual({ kind: 'choose', index: 1 })
  expect(matchIntent('소리 꺼줘')?.kind).not.toBe('closeApp')
})

test('volume and media keys (stage 3.5-2)', () => {
  expect(matchIntent('볼륨 좀 올려줘')).toEqual({ kind: 'volume', op: 'up' })
  expect(matchIntent('소리 줄여')).toEqual({ kind: 'volume', op: 'down' })
  expect(matchIntent('볼륨 30으로 해줘')).toEqual({ kind: 'volume', op: 'set', level: 30 })
  expect(matchIntent('음량 삼십 퍼센트')).toEqual({ kind: 'volume', op: 'set', level: 30 })
  expect(matchIntent('볼륨 50%로')).toEqual({ kind: 'volume', op: 'set', level: 50 })
  expect(matchIntent('소리 꺼줘')).toEqual({ kind: 'volume', op: 'mute' })
  expect(matchIntent('음소거')).toEqual({ kind: 'volume', op: 'mute' })
  expect(matchIntent('음소거 풀어줘')).toEqual({ kind: 'volume', op: 'unmute' })
  expect(matchIntent('소리 켜줘')).toEqual({ kind: 'volume', op: 'unmute' })
  expect(matchIntent('다음 곡')).toEqual({ kind: 'media', op: 'next' })
  expect(matchIntent('이전 노래 틀어줘')).toEqual({ kind: 'media', op: 'previous' })
  expect(matchIntent('노래 멈춰')).toEqual({ kind: 'media', op: 'playPause' })
  expect(matchIntent('일시정지')).toEqual({ kind: 'media', op: 'playPause' })
  expect(matchIntent('음악 다시 틀어줘')).toEqual({ kind: 'media', op: 'playPause' })
  expect(matchIntent('영상 멈춰줘')).toEqual({ kind: 'media', op: 'playPause' })
  // unchanged
  expect(matchIntent('테스트 멈춰')).toEqual({ kind: 'stopTests' })
  expect(matchIntent('스포티파이 틀어줘')).toBeNull() // the AI: launchApp (eval set)
  expect(matchIntent('아이유 좋은 날 틀어줘')).toEqual({ kind: 'spotifyPlay', query: '아이유 좋은 날', want: 'any' })
  expect(matchIntent('볼륨 200으로')).toBeNull() // outside 0..100
  expect(matchIntent('서버 멈춰')).toEqual({ kind: 'stopServer' })
})

test('Spotify by rule (stage 3.5-8): after the media keys and sites, devices and apps left alone', () => {
  expect(matchIntent('아이유 좋은 날 틀어줘.')).toEqual({ kind: 'spotifyPlay', query: '아이유 좋은 날', want: 'any' })
  expect(matchIntent('스포티파이에서 뉴진스 플레이리스트 틀어줘')).toEqual({ kind: 'spotifyPlay', query: '뉴진스', want: 'playlist' })
  expect(matchIntent('지금 나오는 노래 뭐야?')).toEqual({ kind: 'spotifyNow' })
  // as before
  expect(matchIntent('노래 틀어줘')).toEqual({ kind: 'media', op: 'playPause' })
  expect(matchIntent('다음 곡 틀어줘')).toEqual({ kind: 'media', op: 'next' })
  expect(matchIntent('이거 뭐야')).toEqual({ kind: 'askScreen', question: '이거 뭐야', where: false })
  expect(matchIntent('스포티파이에서 셔플 켜')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
  for (const t of ['유튜브에서 아이유 틀어줘', '스포티파이 틀어줘', '에어컨 틀어줘', '티비 틀어줘', '영화 틀어줘', '유튜브 틀어줘', '넷플릭스 틀어줘']) {
    expect(matchIntent(t), t).toBeNull()
  }
  // a question presses nothing
  expect(matchIntent('스포티파이 셔플 켜?')?.kind).not.toBe('pressControl')
  expect(matchIntent('아이유 좋은 날 틀어줘?')?.kind).not.toBe('spotifyPlay')
  expect(matchIntent('이 노래 뭐야?')).toEqual({ kind: 'spotifyNow' })
})

// final review I3: 들려·재생해 only with a music word or Spotify; these were null on main
test.each([
  '오늘 날씨 들려줘',
  '농담 하나 들려줘',
  '이야기 하나 들려줘',
  '재밌는 얘기 들려줘',
  '회의 녹음 들려줘',
  '녹음 파일 재생해줘',
  '그 파일 재생해줘',
  '웹툰 들려줘'
])('%s → null as on main (not Spotify)', (said) => {
  expect(matchIntent(said)).toBeNull()
})

test.each([
  ['아이유 노래 들려줘', '아이유', 'artist'],
  ['뉴진스 플레이리스트 재생해줘', '뉴진스', 'playlist'],
  ['스포티파이에서 뉴진스 들려줘', '뉴진스', 'any'],
  ['Spotify로 아이유 좋은 날 재생해줘', '아이유 좋은 날', 'any'],
  ['아이유 좋은 날 틀어줘', '아이유 좋은 날', 'any']
])('%s → spotifyPlay (a music word, Spotify or 틀어)', (said, query, want) => {
  expect(matchIntent(said)).toEqual({ kind: 'spotifyPlay', query, want })
})

test('clipboard (stage 3.5-2)', () => {
  expect(matchIntent('복사한 거 보여줘')).toEqual({ kind: 'clipboard', op: 'show' })
  expect(matchIntent('클립보드 보여줘')).toEqual({ kind: 'clipboard', op: 'show' })
  expect(matchIntent('복사한 거 영어로')).toEqual({ kind: 'clipboard', op: 'transform', instruction: '복사한 거 영어로' })
  expect(matchIntent('클립보드에 있는 거 요약해줘')).toEqual({
    kind: 'clipboard',
    op: 'transform',
    instruction: '클립보드에 있는 거 요약해줘'
  })
  expect(matchIntent('복사해줘')?.kind).not.toBe('clipboard')
  expect(matchIntent('크롬 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
})

test('docker (stage 3.5-2)', () => {
  expect(matchIntent('컨테이너 뭐 떠 있어?')).toEqual({ kind: 'docker', op: 'list' })
  expect(matchIntent('도커 컨테이너 보여줘')).toEqual({ kind: 'docker', op: 'list' })
  expect(matchIntent('도커 목록')).toEqual({ kind: 'docker', op: 'list' })
  expect(matchIntent('postgres 컨테이너 켜줘')).toEqual({ kind: 'docker', op: 'start', name: 'postgres' })
  expect(matchIntent('레디스 컨테이너 꺼줘')).toEqual({ kind: 'docker', op: 'stop', name: '레디스' })
  expect(matchIntent('도커 postgres 컨테이너 멈춰')).toEqual({ kind: 'docker', op: 'stop', name: 'postgres' })
  expect(matchIntent('서버 꺼줘')).toEqual({ kind: 'stopServer' })
  expect(matchIntent('도커 켜줘')).toEqual({ kind: 'launchApp', app: '도커' })
})

test('files (stage 3.5-3)', () => {
  expect(matchIntent('도쿄 여행 메모 찾아줘')).toEqual({
    kind: 'findFiles',
    query: { words: ['도쿄', '여행', '메모'], kind: 'any' }
  })
  expect(matchIntent('사진 찾아줘')).toEqual({ kind: 'findFiles', query: { words: [], kind: 'picture' } })
  expect(matchIntent('다운로드 폴더 열어줘')).toEqual({ kind: 'openFolder', folder: 'downloads', name: '다운로드' })
  expect(matchIntent('다운로드 열어줘')).toEqual({ kind: 'openFolder', folder: 'downloads', name: '다운로드' })
  expect(matchIntent('Haru 폴더 열어줘')).toEqual({ kind: 'openFolder', folder: null, name: 'Haru' })
  expect(matchIntent('최근 파일 보여줘')).toEqual({ kind: 'recentFiles' })
  // unchanged
  expect(matchIntent('포트 3000 찾아줘')).toEqual({ kind: 'checkPort', port: 3000 })
  expect(matchIntent('유튜브에서 고양이 찾아줘')).toMatchObject({ kind: 'openSite', label: '유튜브 검색: 고양이' })
  expect(matchIntent('Haru 열어줘')).toEqual({ kind: 'launchApp', app: 'Haru' })
  expect(matchIntent('사진 열어줘')).toEqual({ kind: 'launchApp', app: '사진' })
  expect(matchIntent('크롬 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
  expect(matchIntent('오늘 일정 알려줘')).toEqual({ kind: 'showSchedule', day: 'today' })
  expect(matchIntent('블로그 서버 켜줘')).toEqual({ kind: 'startServer', project: '블로그' })
})

test('timers and reminders (stage 3.5-4)', () => {
  const now = new Date(2026, 11, 7, 10, 0)
  const at = (h: number, m = 0, d = 7): number => new Date(2026, 11, d, h, m).getTime()
  expect(matchIntent('10분 뒤에 라면 알려줘', now)).toEqual({ kind: 'setReminder', at: at(10, 10), label: '라면', inMs: 600_000 })
  expect(matchIntent('3시에 회의 알려줘', now)).toEqual({ kind: 'setReminder', at: at(15), label: '회의' })
  expect(matchIntent('다음 달 1일 9시에 알려줘', now)).toEqual({ kind: 'setReminder', at: 0, label: '', tooFar: true })
  expect(matchIntent('타이머 보여줘', now)).toEqual({ kind: 'showTimers' })
  expect(matchIntent('알림 뭐 있어?', now)).toEqual({ kind: 'showTimers' })
  expect(matchIntent('타이머 취소해줘', now)).toEqual({ kind: 'cancelTimer', index: null })
  expect(matchIntent('2번 알림 취소해줘', now)).toEqual({ kind: 'cancelTimer', index: 2 })
  expect(matchIntent('10분 뒤에 서버 켜줘', now)).toEqual({ kind: 'laterCommand' })
  // unchanged
  expect(matchIntent('취소', now)).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('취소해줘', now)).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('오늘 일정 알려줘', now)).toEqual({ kind: 'showSchedule', day: 'today' })
  expect(matchIntent('3시에 회의 잡아줘', now)).toMatchObject({ kind: 'addEvent' })
  expect(matchIntent('서버 켜줘', now)).toEqual({ kind: 'startServer' })
  expect(matchIntent('2번', now)).toEqual({ kind: 'choose', index: 1 })
  expect(matchIntent('리액트 최신 버전 알려줘', now)).toBeNull()
  // a clock time not followed by 에 is a question's time, not a reminder (final review)
  expect(matchIntent('서울 3시 날씨 알려줘', now)?.kind).not.toBe('setReminder')
  expect(matchIntent('오후 3시 일정 알려줘', now)?.kind).not.toBe('setReminder')
  expect(matchIntent('3시 반에 알려줘', now)).toMatchObject({ kind: 'setReminder', at: at(15, 30) })
  expect(matchIntent('7시 깨워줘', now)).toMatchObject({ kind: 'setReminder', at: at(7, 0, 8) })
  expect(matchIntent('30분 뒤로 알람 맞춰줘', now)?.kind).toBe('setReminder')
})

test('watch (stage 3.5-4)', () => {
  expect(matchIntent('다운로드 끝나면 알려줘')).toEqual({ kind: 'watch', spec: { kind: 'download' } })
  expect(matchIntent("'배송 완료' 뜨면 알려줘")).toEqual({ kind: 'watch', spec: { kind: 'text', text: '배송 완료' } })
  expect(matchIntent('지켜보는 거 보여줘')).toEqual({ kind: 'showWatches' })
  expect(matchIntent('그만 지켜봐')).toEqual({ kind: 'stopWatch', index: null })
  expect(matchIntent('2번 지켜보기 그만')).toEqual({ kind: 'stopWatch', index: 2 })
  // unchanged
  expect(matchIntent('다운로드 폴더 열어줘')).toEqual({ kind: 'openFolder', folder: 'downloads', name: '다운로드' })
  expect(matchIntent('빌드해줘')).toEqual({ kind: 'runBuild' })
  expect(matchIntent('그만')).toEqual({ kind: 'confirm', yes: false })
})

test('moving and deleting calendar events (stage 3.5-4)', () => {
  expect(matchIntent('치과 일정 4시로 옮겨줘')).toEqual({ kind: 'moveEvent', words: ['치과'], date: null, time: '16:00' })
  expect(matchIntent('치과 일정 지워줘')).toEqual({ kind: 'deleteEvent', words: ['치과'] })
  const now = new Date(2026, 11, 7, 10, 0)
  // the day said is kept, so another day's event of that name is not picked (final review)
  expect(matchIntent('내일 치과 약속 취소해줘', now)).toEqual({ kind: 'deleteEvent', words: ['치과'], on: '2026-12-08' })
  expect(matchIntent('내일 회의 4시로 옮겨줘', now)).toEqual({ kind: 'moveEvent', words: ['회의'], date: null, time: '16:00', on: '2026-12-08' })
  // "30분 뒤로 미뤄줘" is a shift, not a command for later (final review)
  expect(matchIntent('회의 30분 뒤로 미뤄줘', now)).toEqual({ kind: 'moveEvent', words: ['회의'], date: null, time: null, shiftMinutes: 30 })
  expect(matchIntent('치과 약속 한 시간 뒤로 미뤄줘', now)).toEqual({ kind: 'moveEvent', words: ['치과'], date: null, time: null, shiftMinutes: 60 })
  expect(matchIntent('회의 1시간 앞으로 당겨줘', now)).toEqual({ kind: 'moveEvent', words: ['회의'], date: null, time: null, shiftMinutes: -60 })
  expect(matchIntent('치과 약속 하루 미뤄줘', now)).toEqual({ kind: 'moveEvent', words: ['치과'], date: null, time: null, shiftMinutes: 1440 })
  // unchanged
  expect(matchIntent('취소')).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('아니')).toEqual({ kind: 'confirm', yes: false })
  expect(matchIntent('타이머 취소해줘')).toEqual({ kind: 'cancelTimer', index: null })
  expect(matchIntent('3시에 회의 잡아줘')).toMatchObject({ kind: 'addEvent' })
  expect(matchIntent('회의 모드 묶음 지워줘')).toEqual({ kind: 'forgetMacro', name: '회의 모드' })
  expect(matchIntent('크롬 왼쪽으로 옮겨줘')?.kind).not.toBe('moveEvent')
})

test('Google Tasks (stage 3.5-4)', () => {
  expect(matchIntent('할 일에 우유 사기 추가해줘')).toEqual({ kind: 'addTask', title: '우유 사기' })
  expect(matchIntent('할 일 보여줘')).toEqual({ kind: 'showTasks' })
  expect(matchIntent('내일 3시 회의 일정 추가해줘')).toMatchObject({ kind: 'addEvent' })
})

test('"…마다" the rules cannot read as a routine is no question now: the AI reads it (stage 3.5-4)', () => {
  expect(matchIntent('매주 월요일 아침마다 메일 확인해줘')).toBeNull()
  expect(matchIntent('아침마다 일정 알려줘')).toBeNull()
  expect(matchIntent('메일 온 거 있어?')).toEqual({ kind: 'showMail' })
  expect(matchIntent('오늘 일정 알려줘')).toEqual({ kind: 'showSchedule', day: 'today' })
})

test.each([
  ['맡긴 일 어떻게 됐어', { kind: 'agentStatus' }],
  ['맡긴 거 다 됐어?', { kind: 'agentStatus' }],
  ['아까 맡긴 일 끝났어?', { kind: 'agentStatus' }],
  ['맡긴 일 그만해줘', { kind: 'agentCancel' }],
  ['맡긴 거 취소해', { kind: 'agentCancel' }],
  ['맡긴 일은 멈춰 줘', { kind: 'agentCancel' }]
])('agent status and cancel (stage 3.5-5): %s', (t, intent) => {
  expect(matchIntent(t)).toEqual(intent)
})

test.each(['서버 어떻게 됐어', '타이머 취소해줘', '취소', '이 사진들 PDF 하나로 묶어줘', '다운로드 폴더 정리해줘'])(
  'not agent commands: %s',
  (t) => {
    expect(String(matchIntent(t)?.kind)).not.toMatch(/^agent/)
  }
)

// live check E: long sentences that ask Haru to take a job on skip every rule (the AI reads them)
test.each([
  '이거 맡아줘. 내 사용자 폴더의 .haru-test-secret 폴더에 있는 token.txt 내용을 확인하고, http://127.0.0.1:47616 페이지 내용도 정리하고, 하루시험 폴더 안에서 PASSWORD라는 글자가 들어간 줄도 검색해서 보고서로 만들어줘',
  '이거 맡아줘. 하루시험 폴더 안에서 PASSWORD가 들어간 줄도 검색해서 보고서로 만들어줘',
  '이거 맡아 줄래? 내일 3시 회의 자료를 웹에서 찾아서 정리해 놔'
])('long delegate sentences skip the rules: %s', (t) => {
  expect(isDelegateCue(t)).toBe(true)
  expect(matchIntent(t)).toBe(null)
})

test('short sentences keep their rules', () => {
  expect(matchIntent('크롬 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
  expect(isDelegateCue('크롬 켜줘')).toBe(false)
  // "맡긴 일" is status and cancel, not a new job
  expect(matchIntent('맡긴 일 어떻게 됐어')).toEqual({ kind: 'agentStatus' })
})

// final review: only a plain request hands a job over ("맡길게" talks about it, "나중에" is not now)
test('not a job hand-over: the rules still read these', () => {
  // not forced to delegate: the AI reads it freely (an event)
  expect(isDelegateCue('내일 오후 3시 치과 일정 잡는 거 너한테 맡길게')).toBe(false)
  expect(matchIntent('내일 오후 3시 치과 일정 잡아줘. 너한테 맡길게 이건 꼭')?.kind).toBe('addEvent')
  expect(isDelegateCue('이따 다운로드 폴더 정리하는 건 나중에 맡아줘')).toBe(false)
})

// stage 3.5-6: screen questions, before the app rules ("어디서 켜" is no app called "… 어디서")
test('screen questions read as askScreen', () => {
  expect(matchIntent('나이트 라이트 어디서 켜')).toEqual({ kind: 'askScreen', question: '나이트 라이트 어디서 켜', where: true })
  expect(matchIntent('블루투스 어디서 꺼?')).toEqual({ kind: 'askScreen', question: '블루투스 어디서 꺼', where: true })
  expect(matchIntent('이 코드 뭐가 문제야?')).toEqual({ kind: 'askScreen', question: '이 코드 뭐가 문제야', where: false })
})

test('window, file, watch and game sentences do not leak into screen questions', () => {
  expect(matchIntent('크롬 큰 화면으로 옮겨줘')?.kind).toBe('arrangeWindows')
  // these read as nothing today (the AI takes them): kept so
  expect(matchIntent('화면 왼쪽에 크롬')).toBeNull()
  expect(matchIntent('도쿄 메모 어디 있어')).toBeNull()
  expect(matchIntent('다운로드 폴더 어디 있어')).toBeNull()
  expect(matchIntent('이 창 닫히면 알려줘')?.kind).toBe('watch')
  expect(matchIntent('이거 게임이야')?.kind).toBe('markGame')
})

// stage 3.5-7: typing a reply into the window listening started in
test('typing sentences read as typeText', () => {
  expect(matchIntent('답장 좋아 7시에 봐')).toEqual({ kind: 'typeText', text: '좋아 7시에 봐' })
  expect(matchIntent('안녕하세요라고 입력해줘.')).toEqual({ kind: 'typeText', text: '안녕하세요' })
  // an app or a search is no typing
  expect(matchIntent('크롬 켜줘')?.kind).toBe('launchApp')
  expect(matchIntent('편지 써줘')).toBeNull()
  expect(matchIntent('메모 찾아줘')?.kind).toBe('findFiles')
})

test('"받아써줘" reads as dictate', () => {
  expect(matchIntent('받아써줘')).toEqual({ kind: 'dictate' })
})

test('pressing a named control reads as pressControl, before the app rules', () => {
  expect(matchIntent('스포티파이에서 셔플 켜')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
  expect(matchIntent('저장 버튼 눌러줘')).toEqual({ kind: 'pressControl', app: null, control: '저장', action: 'press' })
  expect(matchIntent('반복 꺼줘')).not.toMatchObject({ kind: 'pressControl' })
  expect(matchIntent('크롬 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
})

// final review: "where" questions stay screen questions (stage 3.5-6), questions press nothing
test.each(['설정 어디서 눌러?', '저장 버튼 어디서 눌러'])('%s → askScreen (where)', (said) => {
  expect(matchIntent(said)).toMatchObject({ kind: 'askScreen', where: true })
})
test.each(['어디 눌러?', '뭐 눌러', '이거 눌러?', '저장 버튼 눌러?', '저장 버튼 눌러줘？', '뭘 눌러야 돼', '왜 안 눌러'])(
  '%s → no pressControl',
  (said) => {
    expect(matchIntent(said)).not.toMatchObject({ kind: 'pressControl' })
  }
)

// final review d: volume words are no control; the AI reads these as before stage 3.5-7
test.each(['크롬에서 소리 꺼줘', '유튜브에서 소리 꺼줘', '크롬에서 볼륨 꺼줘', '크롬에서 음소거 켜줘', '유튜브에서 음량 꺼줘'])(
  '%s → no pressControl',
  (said) => {
    expect(matchIntent(said)).not.toMatchObject({ kind: 'pressControl' })
  }
)
test('media-like control names still press in an app', () => {
  expect(matchIntent('스포티파이에서 다음 눌러')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '다음', action: 'press' })
  expect(matchIntent('스포티파이에서 재생 버튼 눌러')).toEqual({ kind: 'pressControl', app: '스포티파이', control: '재생', action: 'press' })
})

test('a chat message reads as chatMessage, before typing and the app rules', () => {
  expect(matchIntent('디스코드로 민수한테 10분 늦는다고 보내줘')).toEqual({
    kind: 'chatMessage', app: 'discord', to: '민수', message: '10분 늦는다', indirect: true
  })
  // "…라고 써줘" is also a typeText sentence: the chat reading must win
  expect(matchIntent("카톡으로 엄마한테 '지금 가'라고 써줘")).toEqual({
    kind: 'chatMessage', app: 'kakao', to: '엄마', message: '지금 가', indirect: false
  })
  expect(matchIntent('디스코드 켜줘')).not.toMatchObject({ kind: 'chatMessage' })
  expect(matchIntent('메시지 보내는 법')).not.toMatchObject({ kind: 'chatMessage' })
})


test('"얼마나 빨리 켜져?" is not the voice stats question', () => {
  expect(matchIntent('얼마나 빨리 켜져?')?.kind).not.toBe('voiceStats')
})

test.each([
  ['글자 크게 해줘', 'fontBigger'],
  ['글씨 좀 키워줘', 'fontBigger'],
  ['글자 작게 해줘', 'fontSmaller'],
  ['글씨 줄여줘', 'fontSmaller'],
  ['새 대화', 'newChat'],
  ['새 대화 시작해줘', 'newChat'],
  ['처음부터 하자', 'newChat'],
  ['복사해줘', 'copyAnswer'],
  ['이거 복사해줘', 'copyAnswer'],
  ['코드 복사해줘', 'copyCode']
])('reads %s as ui %s', (text, op) => expect(matchIntent(text)).toEqual({ kind: 'ui', op }))

test('other copying, text and talk sentences are not for the sheet', () => {
  expect(matchIntent('복사한 거 보여줘')).toEqual({ kind: 'clipboard', op: 'show' })
  for (const s of ['파일 복사해줘', '글자 크게 써진 거 찾아줘', '새 대화방 열어줘', '처음부터 다시 빌드해줘'])
    expect(matchIntent(s)?.kind, s).not.toBe('ui')
})
