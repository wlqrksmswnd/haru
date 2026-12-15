# 하루 구조

여러 파일을 읽어야 보이는 큰 그림이다. 2026-12-09에 기능별 파일로 나눴다(한 번에 읽는 양을 줄이려고). **기능을 고치기 전에 아래 목록에서 그 기능의 파일만 읽고, 구조를 바꾸면 그 파일을 같이 고친다.** 새 기능은 새 파일을 만들고 이 목록에 한 줄을 더한다.

## 어디서나 지키는 것

**OS 호출은 모두 주입 가능한 `Exec`/`Spawner`를 거친다** (`shell.ts`). 단위 테스트는 가짜 exec로 돌고 실제 PowerShell을 부르지 않는다. 새 도구도 이 방식을 따른다.

**저장소**: `%APPDATA%\Haru\config.json`(사용자 설정: 단축키 `hotkey`·`hideHotkey`, 프로젝트 폴더, 캐릭터 이미지·크기 `characterSize`·불투명도 `characterOpacity`, 바로가기 폴더, 안전 모드 `safeMode` 기본 true, 연동 `integrations`, Spotify `spotifyClientId`)과 `memory.json`(하루가 쌓는 것: 마지막 프로젝트, 승인한 스크립트, 캐릭터 위치, 별명, Claude Code 알림 토큰·포트, 프로젝트 한 줄 설명 `projectDescriptions`, 배운 표현 `learnedPhrases`, 기억 `rules`, 묶음 `macros`, 게임 고치기 `games`, 연동 도구 목록 `integrationTools`). 비밀은 `safeStorage`(DPAPI)로 암호화한 파일에만: `google-token.bin`, 연동 키 `integration-keys.bin`, Spotify 토큰 `spotify-token.bin`(키·토큰은 위 두 JSON·기록·로그·명령줄에 나오지 않는다). `store/jsonStore.ts`가 기본값 위에 파일 값을 덮어 읽어서 새 키는 자동으로 기본값을 갖는다. 깨진 파일은 `.bad-<시각>`으로 옮겨 두고 기본값으로 시작한다.

## 기능별 문서

- [음성](voice.md) — 두 프로세스와 JSON Lines, 호출어, 후속 듣기, 마이크, 환각 거르기·잡음 기준·미리 실행·두 귀·음성 기록
- [명령 흐름과 AI](commands.md) — 해석 순서, 모델 올리기, 도구 묶음, 연동 도구, 기억·묶음·말투 학습, 프로젝트 설명, 실행 기록, ToolOutcome, 개발 서버, 빌드·테스트, 포트 주인
- [Claude Code 알림](claude-notify.md) — 훅 설치, 수신 창구, 말풍선
- [Google 연결](google.md) — OAuth, Gmail·캘린더 지켜보기, 일정 말
- [AI 평가 세트](eval.md) — app/eval, npm run eval, 녹음 평가 npm run eval:voice
- [연동(MCP)](integrations.md) — config, 연결, 관리자, 판정, 결과, 트레이·키 창
- [Spotify](spotify.md) — 연결, 클라이언트, 서비스, Spotify 말
- [안전](safety.md) — read/ask/block, guardExec, askOrRun, 휴지통
- [즉시 명령](instant-commands.md) — 상주 도우미, 창, 볼륨·미디어, 사이트, 계산, 클립보드, Docker
- [앱 안 조작](app-control.md) — UI Automation 누르기, 답장 입력, 카톡·디스코드
- [파일](files.md) — 찾기·열기
- [지켜보기·루틴](watch-routines.md) — 끝나면 알려줘, 타이머, 루틴
- [맡기는 일](delegate.md) — delegate 에이전트
- [화면 보기](screen.md) — 이거 뭐야, 가리키기
- [화면](overlay.md) — 캐릭터·대화 판·카드 창, 무엇이 어디에 뜨는지, IPC 채널
- [게임 모드와 메뉴](game-mode.md) — 게임 감지, 우클릭·트레이 메뉴
- [진행 기록](history.md) — 단계별 진행과 그때의 사용자 결정
