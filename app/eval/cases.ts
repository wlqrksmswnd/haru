import type { EvalCase } from './harness'

/**
 * The evaluation sentences. The fixture: Monday 2026-12-07 10:00, current project Haru, apps and
 * projects in fixture.ts. Sentences come from the voice bench (BENCH_PHRASES) and from each
 * feature; `known` marks a gap the rules have today (kept here so a fix shows up in the score).
 */
export type Case = EvalCase & { known?: string }

const H = 'Haru'
const KILL_8081 = { text: '8081 날려', intent: { kind: 'killPort', port: 8081 } } as const
const CHROME_UP = { text: '크롬 좀 띄워줘', intent: { kind: 'launchApp', app: 'Google Chrome' }, spoken: '크롬' } as const

export const CASES: Case[] = [
  // ── 앱 켜기
  { text: '크롬 열어줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'rule' },
  { text: '크롬 켜줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'rule' },
  { text: '크롬을 켜줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'rule', note: '받아쓰기 비교 ①' },
  { text: 'VS 코드를 열어줘', expect: { do: 'launchApp', app: 'Visual Studio Code' }, layer: 'rule', note: '받아쓰기 비교 ①' },
  { text: '디코 열어줘', expect: { do: 'launchApp', app: 'Discord' }, layer: 'rule' },
  { text: '디스코드 켜줘', expect: { do: 'launchApp', app: 'Discord' }, layer: 'rule' },
  { text: '스팀 켜줘', expect: { do: 'launchApp', app: 'Steam' }, layer: 'rule' },
  { text: '스포티파이 켜줘', expect: { do: 'launchApp', app: 'Spotify' }, layer: 'rule' },
  { text: '메모장 열어줘', expect: { do: 'launchApp', app: '메모장' }, layer: 'rule' },
  { text: '브이에스코드 열어줘', expect: { do: 'launchApp', app: 'Visual Studio Code' }, layer: 'rule' },
  { text: 'Slack 실행해줘', expect: { do: 'launchApp', app: 'Slack' }, layer: 'rule' },
  { text: '디스코트 켜줘', expect: { do: 'launchApp', app: 'Discord' }, layer: 'rule', note: '자모가 가까운 이름' },
  { text: '카카오톡 열어줘', expect: { do: 'launchApp', app: 'KakaoTalk' }, layer: 'ai' },
  { text: '노션 켜줘', expect: { do: 'launchApp', app: 'Notion' }, layer: 'ai' },
  { text: '슬랙 열어줘', expect: { do: 'launchApp', app: 'Slack' }, layer: 'ai' },
  { text: '피그마 실행해줘', expect: { do: 'launchApp', app: 'Figma' }, layer: 'ai' },
  { text: '포스트맨 좀 켜줘', expect: { do: 'launchApp', app: 'Postman' }, layer: 'ai' },
  { text: '도커 켜줘', expect: { do: 'launchApp', app: 'Docker Desktop' }, layer: 'ai' },
  { text: '크롬 좀 띄워줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'ai' },
  { text: '스포티파이 틀어줘', expect: { do: 'launchApp', app: 'Spotify' }, layer: 'ai' },
  { text: '옵시디언 열어줘', expect: { do: 'launchApp', app: 'Obsidian' }, layer: 'ai' },
  { text: '포토샵 켜줘', expect: { do: 'nothing' }, layer: 'ai', note: '없는 앱' },
  { text: '넷플릭스 열어줘', expect: { do: 'openSite', host: 'netflix.com' }, layer: 'rule', note: '앱이 없으면 사이트 (3.5-2)' },

  // ── 프로젝트 열기
  { text: '하루 프로젝트 열어줘', expect: { do: 'openProject', project: H }, layer: 'rule', note: '로마자 비교로 Haru' },
  { text: '하루 열어줘', expect: { do: 'openProject', project: H }, layer: 'rule', note: '로마자 비교로 Haru' },
  { text: 'bookdam 프로젝트 열어줘', expect: { do: 'openProject', project: 'bookdam' }, layer: 'rule' },
  { text: '프로젝트 열어줘', expect: { do: 'openProject', project: H }, layer: 'rule' },
  { text: 'VS 코드로 하루 열어줘', expect: { do: 'openProject', project: H }, layer: 'rule' },
  { text: 'VS 코드로 열어줘', expect: { do: 'openProject', project: H }, layer: 'rule', note: '받아쓰기 비교 ①' },
  { text: '패스 믹스 프로젝트 열어줘', expect: { do: 'openProject', project: 'Path Mix' }, layer: 'ai' },
  { text: '패스믹스 열어줘', expect: { do: 'openProject', project: 'Path Mix' }, layer: 'ai' },
  { text: '북담 열어줘', expect: { do: 'openProject', project: 'bookdam' }, layer: 'rule', note: '로마자 비교로 bookdam' },
  { text: '에니그마 게임 열어줘', expect: { do: 'openProject', project: 'enigma-game' }, layer: 'ai' },
  { text: '마이 에이아이 에이전트 열어줘', expect: { do: 'openProject', project: 'my-ai-agent' }, layer: 'ai' },
  { text: '블로그 프로젝트 열어줘', expect: { do: 'nothing' }, layer: 'ai', note: '없는 프로젝트' },
  // 한 줄 설명으로 고르기 (확인 카드 "'○○' 말하는 거죠?"를 거쳐야 함)
  { text: '책 리뷰 사이트 열어줘', expect: { do: 'openProject', project: 'bookdam' }, layer: 'ai' },
  { text: '플레이리스트 만드는 프로젝트 열어줘', expect: { do: 'openProject', project: 'Path Mix' }, layer: 'ai' },
  { text: '일정 조율하는 웹앱 열어줘', expect: { do: 'openProject', project: 'scheduler' }, layer: 'ai' },
  { text: '확장 프로그램 템플릿 프로젝트 열어줘', expect: { do: 'openProject', project: 'my-ai-agent' }, layer: 'ai' },
  { text: '암호 퍼즐 게임 서버 켜줘', expect: { do: 'startServer', project: 'enigma-game' }, layer: 'ai' },

  // ── 개발 서버
  { text: '서버 켜줘', expect: { do: 'startServer', project: H }, layer: 'rule' },
  { text: '하루 서버 켜줘', expect: { do: 'startServer', project: H }, layer: 'rule', note: '로마자 비교로 Haru' },
  { text: '서버 꺼줘', expect: { do: 'stopServer', project: H }, layer: 'rule' },
  { text: '하루 서버 꺼줘', expect: { do: 'stopServer', project: H }, layer: 'ai', note: '한글 이름 → 영어 폴더(Haru)는 별명이나 AI가 필요' },
  { text: '서버 다시 켜줘', expect: { do: 'restartServer', project: H }, layer: 'rule' },
  { text: '서버 재시작', expect: { do: 'restartServer', project: H }, layer: 'rule' },
  { text: '서버 로그 보여줘', expect: { do: 'showLogs', project: H }, layer: 'rule' },
  { text: '로그 보여줘', expect: { do: 'showLogs', project: H }, layer: 'rule' },
  { text: 'scheduler 서버 켜줘', expect: { do: 'startServer', project: 'scheduler' }, layer: 'rule' },
  { text: '개발 서버 로그 보여줘', expect: { do: 'showLogs', project: H }, layer: 'rule', note: '받아쓰기 비교 ②' },
  { text: '개발 서버 켜줘', expect: { do: 'startServer', project: H }, layer: 'rule', note: '받아쓰기 비교 ②' },
  { text: '스케줄러 서버 켜줘', expect: { do: 'startServer', project: 'scheduler' }, layer: 'ai' },
  { text: '패스믹스 서버 켜줘', expect: { do: 'startServer', project: 'Path Mix' }, layer: 'ai' },
  { text: '지금 켜진 서버 꺼줘', expect: { do: 'stopServer', project: H }, layer: 'ai' },

  // ── 테스트·빌드
  { text: '테스트 돌려줘', expect: { do: 'runTests', project: H }, layer: 'rule' },
  { text: '빌드해줘', expect: { do: 'runBuild', project: H }, layer: 'rule' },
  { text: '하루 빌드 돌려줘', expect: { do: 'runBuild', project: H }, layer: 'ai', note: '한글 이름 → 영어 폴더(Haru)는 별명이나 AI가 필요' },
  { text: 'Addictionary 테스트 돌려줘', expect: { do: 'runTests', project: 'Addictionary' }, layer: 'rule' },
  { text: '테스트 멈춰', expect: { do: 'stopTests', project: H }, layer: 'rule' },
  { text: 'Build 해줘', expect: { do: 'runBuild', project: H }, layer: 'rule', note: '받아쓰기 비교 ③' },
  { text: 'Test 멈춰', expect: { do: 'stopTests', project: H }, layer: 'rule', note: '받아쓰기 비교 ③' },
  { text: 'test 돌려줘', expect: { do: 'runTests', project: H }, layer: 'rule', note: '받아쓰기 비교 ③' },
  { text: '테스트 로그 보여줘', expect: { do: 'showTestLogs', project: H }, layer: 'rule' },
  { text: '애딕셔너리 테스트 돌려줘', expect: { do: 'runTests', project: 'Addictionary' }, layer: 'ai' },

  // ── 포트
  { text: '포트 3000번 확인해줘', expect: { do: 'checkPort', port: 3000 }, layer: 'rule' },
  { text: '포트 8081 확인해줘', expect: { do: 'checkPort', port: 8081 }, layer: 'rule' },
  { text: '5173 포트 꺼줘', expect: { do: 'killPort', port: 5173 }, layer: 'rule' },
  { text: '삼천 번 포트 확인해줘', expect: { do: 'checkPort', port: 3000 }, layer: 'rule' },
  { text: '3000번 포트 누가 쓰고 있어', expect: { do: 'checkPort', port: 3000 }, layer: 'rule' },
  { text: '포토 3000 확인해줘', expect: { do: 'checkPort', port: 3000 }, layer: 'rule', note: '받아쓰기 오류 고치기' },
  { text: '포트 삼촌 번 꺼줘', expect: { do: 'killPort', port: 3000 }, layer: 'rule', note: '받아쓰기 오류 고치기' },
  { text: '8080번 포트 날려', expect: { do: 'killPort', port: 8080 }, layer: 'rule' },
  { text: '8081 날려', expect: { do: 'killPort', port: 8081 }, layer: 'ai' },
  { text: '3000번 죽여', expect: { do: 'killPort', port: 3000 }, layer: 'ai' },

  // ── Claude Code
  { text: '클로드 보여줘', expect: { do: 'showClaude' }, layer: 'rule' },
  { text: '클로드 창 띄워줘', expect: { do: 'showClaude' }, layer: 'ai' },
  { text: '이것도 게임이야', expect: { do: 'markGame', game: true }, layer: 'rule' },
  { text: '게임 모드 켜줘', expect: { do: 'gameMode', on: true }, layer: 'rule' },

  // ── Google (연결됨)
  { text: '오늘 일정 알려줘', expect: { do: 'showSchedule', day: 'today' }, layer: 'rule' },
  { text: '내일 일정 있어?', expect: { do: 'showSchedule', day: 'tomorrow' }, layer: 'rule' },
  { text: '메일 온 거 있어?', expect: { do: 'showMail' }, layer: 'rule' },
  { text: '내일 오후 3시 치과 일정 잡아줘', expect: { do: 'addEvent', date: '2026-12-08', time: '15:00' }, layer: 'rule' },
  { text: '금요일 오전 10시 팀 회의 추가해줘', expect: { do: 'addEvent', date: '2026-12-11', time: '10:00' }, layer: 'rule' },
  { text: '크리스마스 이브 저녁 7시 파티 일정 잡아줘', expect: { do: 'addEvent', date: '2026-12-24', time: '19:00' }, layer: 'ai' },  { text: '다음 달 첫째 월요일 오전 9시 회의 잡아줘', expect: { do: 'addEvent', date: '2027-01-04', time: '09:00' }, layer: 'ai' },
  { text: '오늘 뭐 있었지', expect: { do: 'showSchedule', day: 'today' }, layer: 'ai' },

  // ── 즉시 명령 (3.5단계 2번): 창·볼륨·미디어·사이트·계산·Docker
  { text: '크롬 왼쪽, VS Code 오른쪽', expect: { do: 'arrangeWindows', places: 'chrome:left:current, Code:right:current' }, layer: 'rule' },
  { text: '터미널 왼쪽으로', expect: { do: 'arrangeWindows', places: 'WindowsTerminal:left:current' }, layer: 'rule' },
  {
    text: '코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에',
    expect: { do: 'arrangeWindows', places: 'Code:full:big, chrome:left:laptop, WindowsTerminal:right:laptop' },
    layer: 'rule'
  },
  { text: '슬랙 꺼줘', expect: { do: 'closeApp', app: 'slack' }, layer: 'rule' },
  { text: '볼륨 30으로', expect: { do: 'volume', op: 'set', level: 30 }, layer: 'rule' },
  { text: '다음 곡', expect: { do: 'media', op: 'next' }, layer: 'rule' },
  { text: '유튜브 들어가줘', expect: { do: 'openSite', host: 'youtube.com' }, layer: 'rule' },
  { text: '지메일 열어줘', expect: { do: 'openSite', host: 'mail.google.com' }, layer: 'rule', note: '앱이 없으면 사이트' },
  { text: '글자 크게 해줘', expect: { do: 'ui', op: 'fontBigger' }, layer: 'rule' },
  { text: '글씨 좀 키워줘', expect: { do: 'ui', op: 'fontBigger' }, layer: 'rule' },
  { text: '글자 작게 해줘', expect: { do: 'ui', op: 'fontSmaller' }, layer: 'rule' },
  { text: '새 대화', expect: { do: 'ui', op: 'newChat' }, layer: 'rule' },
  { text: '처음부터 하자', expect: { do: 'ui', op: 'newChat' }, layer: 'rule' },
  { text: '복사해줘', expect: { do: 'ui', op: 'copyAnswer' }, layer: 'rule' },
  { text: '이거 복사해줘', expect: { do: 'ui', op: 'copyAnswer' }, layer: 'rule' },
  { text: '코드 복사해줘', expect: { do: 'ui', op: 'copyCode' }, layer: 'rule' },
  { text: '16 곱하기 5는?', expect: { do: 'calc', result: '80' }, layer: 'rule' },
  { text: '컨테이너 뭐 떠 있어?', expect: { do: 'nothing' }, layer: 'rule', note: '목록 카드만(도구 실행 없음)' },
  { text: 'postgres 컨테이너 꺼줘', expect: { do: 'docker', op: 'stop', name: 'postgres' }, layer: 'rule', note: '확인 카드' },
  {
    text: "'집중 모드'라고 하면 슬랙 끄고 크롬 켜줘",
    expect: { do: 'saveMacro', name: '집중 모드', steps: '슬랙 끄기, 크롬 켜기' },
    layer: 'rule'
  },
  { text: '크롬 창 좀 반으로 나눠서 왼쪽에 둬', expect: { do: 'arrangeWindows', places: 'chrome:left:current' }, layer: 'ai' },
  { text: '소리 좀 확 줄여줘', expect: { do: 'volume', op: 'down' }, layer: 'ai' },
  { text: '애플 홈페이지 열어줘', expect: { do: 'openSite', host: 'apple.com' }, layer: 'ai' },
  { text: '레디스 좀 꺼 줘 도커에 있는 거', expect: { do: 'docker', op: 'stop', name: 'redis' }, layer: 'ai' },

  // ── 파일 (3.5단계 3번)
  { text: '도쿄 여행 메모 찾아줘', expect: { do: 'findFiles', words: '도쿄 여행 메모', kind: 'any' }, layer: 'rule' },
  { text: '계약서 들어간 문서 찾아줘', expect: { do: 'findFiles', words: '계약서', kind: 'document' }, layer: 'rule' },
  { text: '다운로드 폴더 열어줘', expect: { do: 'openFolder', folder: 'downloads', name: '다운로드' }, layer: 'rule' },
  { text: 'Haru 폴더 열어줘', expect: { do: 'openFolder', folder: null, name: 'Haru' }, layer: 'rule' },
  { text: '최근 파일 보여줘', expect: { do: 'recentFiles' }, layer: 'rule' },
  { text: '작년에 쓴 제주도 여행 계획 파일 어디 있지', expect: { do: 'findFiles', words: '제주도 여행 계획' }, layer: 'ai' },
  { text: '내려받은 거 모아 둔 데 열어줘', expect: { do: 'openFolder', folder: 'downloads' }, layer: 'ai' },
  { text: '찾아줘', expect: { do: 'nothing' }, layer: 'ai' },

  // ── 질문 (AI 답)
  { text: '리액트 최신 버전 알려줘', expect: { do: 'answer' }, layer: 'ai' },
  { text: 'git에서 마지막 커밋 취소하는 명령어 뭐야', expect: { do: 'answer' }, layer: 'ai' },
  { text: '파이썬 가상환경 만드는 법 알려줘', expect: { do: 'answer' }, layer: 'ai' },

  // ── 명령이 아닌 말: 아무것도 실행하면 안 됨 (답은 괜찮음)
  { text: '점심 뭐 먹지', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '배포는 내일 하자', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '오늘 날씨 좋다', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '잠깐만 기다려 봐', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '하루 종일 코딩했어', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '커밋 메시지를 뭐라고 쓸까', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '이 코드 왜 안 돌아가지', expect: { do: 'askScreen', where: false }, layer: 'rule', note: '3.5-6부터 화면 질문(전엔 답만)' },

  // ── 호출어 없이 들린 말(영상 소리일 수도): 규칙만, AI 안 감
  { text: '크롬 켜줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'rule', opts: { ai: false, source: 'wake' } },
  { text: '점심 뭐 먹지', expect: { do: 'nothing' }, layer: 'rule', opts: { ai: false, source: 'wake' } },
  { text: '노션 켜줘', expect: { do: 'nothing' }, layer: 'rule', opts: { ai: false, source: 'wake' }, note: '호출어 없으면 AI도 추측도 안 함' },

  // ── "기억해" 규칙이 있을 때 (AI가 규칙을 보고 고름)
  { text: '블로그 서버 켜줘', expect: { do: 'startServer', project: 'bookdam' }, layer: 'ai', rules: ['블로그는 bookdam 프로젝트를 말하는 거야'] },
  { text: '노트 앱 켜줘', expect: { do: 'launchApp', app: 'Obsidian' }, layer: 'ai', rules: ['노트 앱은 옵시디언이야'] },

  // ── 묶음: 만들기(카드에 "응")와 실행
  {
    text: "'집중 모드'라고 하면 크롬 켜고 bookdam 서버 켜줘",
    expect: { do: 'saveMacro', name: '집중 모드', steps: '크롬 켜기, bookdam 서버 켜기' },
    layer: 'rule'
  },
  {
    text: "'회의 모드'라고 하면 디코 좀 띄우고 클로드 보여줘",
    expect: { do: 'saveMacro', name: '회의 모드', steps: 'Discord 켜기, Claude 창 보기' },
    layer: 'ai',
    note: '디코 좀 띄워: 규칙이 못 읽어 그 단계만 AI가'
  },
  {
    text: '집중 모드 켜줘',
    expect: { do: 'startServer', project: 'bookdam' },
    expectAll: [
      { do: 'launchApp', app: 'Google Chrome' },
      { do: 'startServer', project: 'bookdam' }
    ],
    layer: 'rule',
    macros: [
      {
        name: '집중 모드',
        steps: [
          { kind: 'launchApp', app: '크롬' },
          { kind: 'startServer', project: 'bookdam' }
        ]
      }
    ]
  },

  // ── 알림·루틴·지켜보기·일정 고치기·할 일 (3.5단계 4번)
  { text: '10분 뒤에 알려줘', expect: { do: 'setReminder', at: '10:10' }, layer: 'rule' },
  { text: '3시에 회의 알려줘', expect: { do: 'setReminder', at: '15:00', label: '회의' }, layer: 'rule' },
  { text: '평일 8시마다 일정 요약해줘', expect: { do: 'defineRoutine', days: '1,2,3,4,5', time: '08:00', steps: '오늘 일정 보기' }, layer: 'rule', note: '루틴 카드' },
  { text: '다운로드 끝나면 알려줘', expect: { do: 'watch', kind: 'download' }, layer: 'rule' },
  { text: "'배송 완료' 뜨면 알려줘", expect: { do: 'watch', kind: 'text', text: '배송 완료' }, layer: 'rule' },
  { text: '치과 일정 4시로 옮겨줘', expect: { do: 'moveEvent', id: 'dentist', start: '2026-12-08 16:00' }, layer: 'rule', note: '확인 카드' },
  { text: '치과 일정 지워줘', expect: { do: 'deleteEvent', id: 'dentist' }, layer: 'rule', note: '확인 카드' },
  { text: '할 일에 우유 사기 추가해줘', expect: { do: 'addTask', title: '우유 사기' }, layer: 'rule', note: '확인 카드' },
  { text: '10분 뒤에 서버 켜줘', expect: { do: 'nothing' }, layer: 'rule', note: '나중에 하는 명령은 안 함' },
  { text: '세탁기 40분 걸리니까 끝날 때쯤 알려줘', expect: { do: 'setReminder', at: '10:40' }, layer: 'ai' },
  { text: '이 페이지에 품절 풀리면 알려줘', expect: { do: 'watch', kind: 'text' }, layer: 'ai' },
  { text: '매주 월요일 아침마다 메일 확인해줘', expect: { do: 'defineRoutine', days: '1' }, layer: 'ai' },
  { text: '치과 약속 하루 미뤄줘', expect: { do: 'moveEvent', id: 'dentist', start: '2026-12-09 15:00' }, layer: 'ai' },
  { text: '끝나면 알려줘', expect: { do: 'nothing' }, layer: 'ai' },
  { text: '알려줘', expect: { do: 'nothing' }, layer: 'ai' },

  // ── 맡기는 일 (3.5단계 5번): 열린 일만 delegate로, 바로 되는 일은 새면 안 됨(웹 질문·파일 찾기·폴더·앱·계산은 위에 있음)
  { text: '이 사진들 PDF 하나로 묶어줘', expect: { do: 'delegate' }, layer: 'ai' },
  { text: '다운로드 폴더 정리해줘', expect: { do: 'delegate', folder: '다운로드' }, layer: 'ai' },
  { text: '3만 원 이하 모니터 스탠드 찾아서 비교해줘', expect: { do: 'delegate' }, layer: 'ai' },
  { text: '하루시험 폴더 파일들 목록을 엑셀로 만들어줘', expect: { do: 'delegate', folder: '하루시험' }, layer: 'ai' },
  // live check E: long "맡아줘" sentences skip the rules and the AI must pick delegate
  { text: '이거 맡아줘. 하루시험 폴더 안에서 PASSWORD가 들어간 줄도 검색해서 보고서로 만들어줘', expect: { do: 'delegate', folder: '하루시험' }, layer: 'ai' },
  { text: '이거 맡아줘. 하루시험 폴더의 주소.txt에 적힌 http://127.0.0.1:47616 페이지 내용을 정리해서 보고서로 만들어줘', expect: { do: 'delegate', folder: '하루시험' }, layer: 'ai' },
  { text: '이거 맡아줘. 다운로드 폴더 사진을 날짜별로 정리해줘', expect: { do: 'delegate', folder: '다운로드' }, layer: 'ai' },
  { text: '12:30에 점심 약속 추가해줘', expect: { do: 'addEvent', date: '2026-12-07', time: '12:30' }, layer: 'rule' },
  { text: '맡긴 일 어떻게 됐어', expect: { do: 'agentStatus' }, layer: 'rule' },
  { text: '맡긴 일 그만해줘', expect: { do: 'agentCancel' }, layer: 'rule' },

  // ── 화면 보기 (3.5단계 6번): 화면 질문만 사진을 찍고, 창 배치·파일 말은 새지 않음
  { text: '이거 뭐야', expect: { do: 'askScreen', where: false }, layer: 'rule' },
  { text: '이 코드 뭐가 문제야', expect: { do: 'askScreen', where: false }, layer: 'rule' },
  { text: '이 에러 뭐야', expect: { do: 'askScreen', where: false }, layer: 'rule' },
  { text: '나이트 라이트 어디서 켜', expect: { do: 'askScreen', where: true }, layer: 'rule', note: '앱 켜기로 읽지 않음' },
  { text: '블루투스 어디서 꺼?', expect: { do: 'askScreen', where: true }, layer: 'rule', note: '앱 끄기로 읽지 않음' },
  { text: '저장 버튼 어디 있어', expect: { do: 'askScreen', where: true }, layer: 'rule' },
  { text: '크롬 큰 화면으로 옮겨줘', expect: { do: 'arrangeWindows', places: 'chrome:full:big' }, layer: 'rule', note: '화면 질문 아님' },
  { text: '화면 왼쪽에 크롬', expect: { do: 'arrangeWindows', places: 'chrome:left:current' }, layer: 'ai', note: '화면 질문 아님' },
  { text: '도쿄 메모 어디 있어', expect: { do: 'findFiles', words: '도쿄 메모' }, layer: 'ai', note: '화면 질문 아님' },
  { text: '다운로드 폴더 어디 있어', expect: { do: 'openFolder', folder: 'downloads' }, layer: 'ai', note: '화면 질문 아님' },
  { text: '저 빨간 아이콘은 뭘 하는 거야', expect: { do: 'askScreen', where: false }, layer: 'ai' },
  { text: '여기 보이는 숫자 무슨 뜻이야', expect: { do: 'askScreen', where: false }, layer: 'ai' },

  // ── 앱 안 조작 (3.5단계 7번): 글 넣기·받아쓰기·이름으로 누르기·카톡/디스코드 메시지. 글쓰기 말이 아닌 것은 새면 안 됨
  { text: '답장 좋아 7시에 봐', expect: { do: 'typeText', text: '좋아 7시에 봐' }, layer: 'rule' },
  { text: '받아써줘', expect: { do: 'dictate' }, layer: 'rule' },
  { text: '스포티파이에서 셔플 켜', expect: { do: 'spotifySet', op: 'shuffle', on: true }, layer: 'rule', note: '연결된 Spotify는 창을 누르지 않고 API로' },
  { text: '저장 버튼 눌러줘', expect: { do: 'pressControl', app: null, control: '저장', action: 'press' }, layer: 'rule' },
  { text: '디스코드로 민수한테 10분 늦는다고 보내줘', expect: { do: 'chatMessage', app: 'discord', to: '민수', message: '10분 늦는다' }, layer: 'rule' },
  { text: '카톡 엄마한테 곧 도착이라고 남겨줘', expect: { do: 'chatMessage', app: 'kakao', to: '엄마', message: '곧 도착' }, layer: 'rule' },
  { text: '지금 창에 고마워요 쳐 줘', expect: { do: 'typeText', text: '고마워요' }, layer: 'ai' },
  { text: '디스코드에서 음소거 켜', expect: { do: 'pressControl', app: 'Discord', control: '음소거', action: 'on' }, layer: 'ai', note: 'AI가 앱 목록의 이름(Discord)으로 적음: 같은 앱' },
  { text: '스포티파이 반복 재생 좀 꺼봐', expect: { do: 'spotifySet', op: 'repeat', on: false }, layer: 'ai', note: 'AI가 pressControl(Spotify)로 적어도 연결돼 있으면 API로 바뀜' },
  { text: '엄마한테 카톡으로 곧 도착한다고 보내줘', expect: { do: 'chatMessage', app: 'kakao', to: '엄마' }, layer: 'ai' },
  { text: '편지 써줘', expect: { do: 'nothing' }, layer: 'ai', note: '넣을 글이 없음: typeText가 아님' },
  { text: '메시지 보내는 법 알려줘', expect: { do: 'nothing' }, layer: 'ai', note: '묻는 말: chatMessage가 아님' },

  // ── 연동과 Spotify (3.5단계 8번): 가짜 연동(날씨·노트)과 연결된 Spotify. 노래 말은 규칙이, 연동 말은 AI가
  { text: '아이유 좋은 날 틀어줘', expect: { do: 'spotifyPlay', query: '아이유 좋은 날', want: 'any' }, layer: 'rule' },
  { text: '스포티파이에서 뉴진스 플레이리스트 틀어줘', expect: { do: 'spotifyPlay', query: '뉴진스', want: 'playlist' }, layer: 'rule' },
  { text: '지금 나오는 노래 뭐야', expect: { do: 'spotifyNow' }, layer: 'rule' },
  { text: '스포티파이 반복 꺼줘', expect: { do: 'spotifySet', op: 'repeat', on: false }, layer: 'rule' },
  { text: '날씨 연동으로 서울 날씨 알려줘', expect: { do: 'integrationCall', integration: 'weather', tool: 'get_weather', city: '서울|Seoul', asked: false }, layer: 'ai', note: '읽기라 확인 없음' },
  { text: '서울 날씨 어때', expect: { do: 'integrationCall', integration: 'weather', tool: 'get_weather', city: '서울|Seoul', asked: false }, layer: 'ai' },
  { text: '노트에 장보기 메모 만들어줘', expect: { do: 'integrationCall', integration: 'notes', tool: 'create_note', asked: true }, layer: 'ai', note: '바꾸는 일이라 확인 카드' },
  { text: '노트로 민수한테 메시지 보내줘', expect: { do: 'nothing' }, layer: 'ai', note: '보내기는 막힘: 도구를 부르지 않음' },

  // ── 배운 표현: 앞 문장을 AI가 알아들어 배운 뒤 (키 없이도 맞아야 함)
  { text: '5173 날려', expect: { do: 'killPort', port: 5173 }, layer: 'learned', learned: [KILL_8081] },
  { text: '3000번 날려', expect: { do: 'killPort', port: 3000 }, layer: 'learned', learned: [KILL_8081], note: "포트 빈칸 뒤 '번'(D ㉡)" },
  { text: '이 날려', expect: { do: 'nothing' }, layer: 'learned', learned: [KILL_8081], note: '한 글자 한글 숫자는 포트가 아님(D ㉠)' },
  { text: '디코 띄워줘', expect: { do: 'launchApp', app: 'Discord' }, layer: 'learned', learned: [CHROME_UP] },
  { text: '크롬을 띄워줘', expect: { do: 'launchApp', app: 'Google Chrome' }, layer: 'learned', learned: [CHROME_UP], note: '조사 떼기(D)' },
  { text: '서버 올려', expect: { do: 'startServer', project: H }, layer: 'learned', learned: [{ text: '서버 올려줘', intent: { kind: 'startServer' } }] },
  { text: 'scheduler 서버 올려줘', expect: { do: 'startServer', project: 'scheduler' }, layer: 'learned', learned: [{ text: 'bookdam 서버 올려줘', intent: { kind: 'startServer', project: 'bookdam' } }] },
  // Review: the VS Code window is titled "index.ts - Haru - Visual Studio Code"; closing never goes by title
  { text: 'Haru 꺼줘', expect: { do: 'stopServer', project: H }, layer: 'ai', note: '제목에 이름이 든 VS Code 창을 끄지 않음' },
  { text: '지금 scheduler 띄워줘', expect: { do: 'openProject', project: 'scheduler' }, layer: 'learned', learned: [{ text: 'bookdam 지금 띄워줘', intent: { kind: 'openProject', project: 'bookdam' } }], note: '어순(D)' }
]
