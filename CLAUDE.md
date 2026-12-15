# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트

**하루(Haru)**는 Windows 11 화면 구석에 사는 캐릭터형 음성 비서다. 2026-12-06부터 개발 비서에서 Atticus 같은 범용 비서로 넓히는 중이다(로드맵 3.5단계). 단축키(나중에는 호출어 "하루야")를 누르고 한국어로 말하면, 개발 잡일(앱 실행, 포트 확인·종료, VS Code로 프로젝트 열기, 개발 서버 켜기·끄기·로그)을 처리하고 캐릭터의 말풍선·카드·로그 패널로 결과를 보여준다. 목소리(TTS)는 아직 없고 3.6단계 ②-2에서 넣는다(2026-12-14 사용자 결정). 사용자는 지금 한 명(개발자 본인)이지만 다른 사람도 불편 없이 쓸 수 있게 만든다.

- 대화와 문서는 한국어로 쓴다.
- Windows 11 전용. 셸 호출은 Windows PowerShell 5.1(`powershell.exe -NoProfile -NonInteractive`). WSL 비지원.
- GPU: RTX 4050 Laptop(VRAM 6GB). 음성 모델은 GPU, 실패하면 CPU로 내려간다.

## 로드맵과 계획 (규칙)

**로드맵·설계·계획은 모두 `docs/superpowers/`에 있다.**
- `docs/superpowers/specs/` = 설계 문서. `2026-12-01-haru-design.md`(전체 설계), `2026-12-02-haru-settings-design.md`(4~7단계 결정. 게임 모드는 이 문서가 앞 문서보다 우선), `2026-12-06-haru-general-assistant-design.md`(3.5단계 범용 비서. 처음 설계의 "보던 창을 떠나지 않는다" 원칙과 개발 전용 정의를 대체), `2026-12-10-haru-brain-design.md`(3.6단계 뇌), `2026-12-14-haru-conversation-voice-design.md`(3.6단계 ①-2·②-2 계속 듣기·골라 듣기·목소리. 뇌 설계의 이어 듣기를 대체), `2026-12-10-haru-ui-design.md`(화면 전체: 대화 판·진행 카드·별도 설정 창. 설정 설계의 5.3 메뉴·5.5 설정 창과 말풍선을 대체). 화면 색은 `docs/design-colors.md`(토큰만 쓰고 CSS에 색을 직접 적지 않는다)
- `docs/superpowers/plans/` = 단계별 구현 계획. 끝난 계획은 `plans/done/`에 있고 평소에는 읽지 않는다.
- **전체 로드맵(1~7단계)은 `docs/roadmap.md`**다. 단계 목록과 아직 열린 `[추가]`만 둔다. 끝난 기록은 `docs/roadmap-archive.md`(평소에는 읽지 않음).

**새 단계를 시작할 때는 로드맵과 관련 설계 문서를 먼저 읽고, 그 단계의 구체적인 계획을 `docs/superpowers/plans/YYYY-MM-DD-<주제>.md`로 새로 쓴 뒤 구현한다.** 설계 문서에 "(사용자 결정)"으로 적힌 것은 다시 묻거나 바꾸지 않는다.

**작업 중 "나중에 하자"처럼 미룬 일이나 결정은 메모리가 아니라 `docs/roadmap.md`의 해당 단계 아래에 `[추가] … (날짜)`로 적고 커밋한다.** 맞는 단계가 없으면 사용자와 상의해 단계를 정한다.

**단계를 `main`에 합치면 정리한다**: 그 단계의 끝난 `[추가]`(계획·구현·확인·리뷰 고침)는 `docs/roadmap-archive.md`로 옮기고, 남은 일만 로드맵에 둔다. 끝난 계획 문서는 `plans/done/`으로 옮긴다. 읽는 문서를 작게 두려는 규칙이다(2026-12-09).

현재 상태: 1~4단계와 3.5단계 1~8번(안전, 즉시 명령, 파일, 지켜보기·루틴, 맡기는 일, 화면 보기, 앱 안 조작, 연동(MCP)·Spotify)을 `main`에 합쳤다(2026-12-09). 단계별 진행과 그때의 사용자 결정은 `docs/architecture/history.md`에, 미룬 일은 로드맵 각 단계의 `[추가]`에, 사람이 PC 앞에서 확인할 것은 `docs/pc-checklist.md`에 있다. 3.6단계는 ① 귀, ①-2 계속 듣기(마이크 옮기기 제외), ③ 화면까지 합쳤다(2026-12-15).

## 명령어

앱(Electron, `app/`에서 실행):
```powershell
npm run dev          # 개발 실행 (electron-vite dev, 핫 리로드)
npm test             # vitest 전체
npx vitest run tests/tools/devServer.test.ts   # 파일 하나
npx vitest run -t "logLines"                   # 테스트 이름으로
npm run typecheck    # main/preload(tsconfig.node) + renderer(tsconfig.web)
npx electron-vite build   # 번들만 (npm run build = typecheck + build)
npm run eval         # AI 평가 세트를 실제 키로(ANTHROPIC_API_KEY, 한 번 약 8센트, EVAL_REPEAT=3이면 세 번), 결과 eval/results/
```
`npm run lint`는 지금 줄바꿈(CRLF) 관련 경고가 수천 개 나와서 통과 기준으로 쓰지 않는다. 검증은 test + typecheck + build로 한다.

음성(Python, `voice/`에서 실행. 가상환경은 `voice/.venv`):
```powershell
.venv\Scripts\python -m pytest tests -q
.venv\Scripts\python -m haru_voice    # 수동 실행: {"cmd":"listen"} 한 줄 입력 후 말하기
.venv\Scripts\python -m haru_voice.fetch_model       # 호출어 모델 받기(약 160MB, 커밋 안 함)
.venv\Scripts\python -m haru_voice.train.live_wake   # 호출어 실시간 시험(--quiet: 오작동 시험)
.venv\Scripts\python -m haru_voice.train.record bench # 받아쓰기 비교용 63문장 녹음(data/bench, 커밋 안 함)
.venv\Scripts\python -m haru_voice.train.bench_asr  # 받아쓰기 설정 비교(--clips 모은 녹음, --hints "단어 …")
```

## 구조 (요약, 자세한 것은 `docs/architecture/`)

**기능을 고치기 전에 `docs/architecture/README.md`의 목록에서 그 기능의 파일만 읽는다(전부 읽지 않는다). 구조를 바꾸면 그 파일을 같이 고치고, 새 기능은 새 파일과 목록 한 줄을 더한다.** 여기에는 어디서나 지켜야 하는 것만 둔다.

- **두 프로세스**: Electron 앱(`app/`)이 판단·실행·표시를, Python 자식 프로세스(`voice/haru_voice`, faster-whisper·sherpa 호출어)가 녹음·받아쓰기를 맡는다. stdin/stdout JSON Lines(`voice/voiceClient.ts`).
- **명령 흐름**: `transcript` → `commands/matcher.ts`(규칙) → `orchestrator.ts` → 도구(`tools/*`) → `ToolOutcome`(`present`·`confirm`) → 오버레이. 규칙이 못 읽으면 배운 표현 → AI(`ai/claudeInterpreter.ts`, 평소 Haiku, 필요할 때 Sonnet) → 후보 카드.
- **화면에 띄우는 것은 반드시 `orchestrator.notify()`를 거친다**(대기 중인 확인이 같이 버려지게). 묻지 않은 알림은 `notifyWhenFree()`, 도는 일은 `progress()`. 대화 판에 뜰지 작은 카드에 뜰지는 `ui/surfaces.ts`만 정한다.
- **OS 호출은 모두 주입 가능한 `Exec`/`Spawner`를 거친다**(`shell.ts`). 단위 테스트는 가짜 exec로 돌고 실제 PowerShell을 부르지 않는다. 새 도구도 이 방식.
- **안전**: `safety/policy.ts`가 명령을 read/ask/block으로 나누고 `guardExec`·`guardSpawner`가 감싼다. 지우기는 `recycle.ts`(휴지통)로만. 새로 "먼저 묻기"가 필요하면 `askOrRun`.
- **개인정보**: 메일·일정·파일 내용·화면 사진·클립보드·맡긴 일 문장은 AI 해석기나 실행 기록에 넣지 않는다(기록은 종류만, `text: null`). 사진은 어디에도 저장하지 않는다.
- **AI 요청 한도**: `tests/ai/budget.test.ts`가 프롬프트+도구 크기와 strict 도구·선택 속성 수(API 한도)를 지킨다. 해석을 바꾸면 `app/eval/cases.ts`에 문장을 더하고 `npm run eval`로 기준 점수와 비교한다.
- **저장소**: `%APPDATA%\Haru\config.json`(사용자 설정)과 `memory.json`(하루가 쌓는 것), `store/jsonStore.ts`가 기본값 위에 덮어 읽는다.

## 작업 시 주의

- 이 셸(Claude Code의 Bash)에서 `%APPDATA%\Haru`에 쓴 파일은 사용자가 띄운 하루에 반영되지 않을 수 있다. 사용자 설정을 바꿔야 하면 코드 기본값을 바꾸거나 사용자에게 파일 수정을 부탁한다.
- 셸 heredoc은 코드 속 `\x1b`, `\n` 같은 백슬래시를 바꿔 버릴 수 있다. 코드 수정은 Edit/Write 도구로 한다.
- 전역 단축키로 등록한 키는 다른 프로그램에 전달되지 않는다(VS Code·크롬 디버거 키 F5, F9~F12 주의). 듣기는 F8(`hotkey`)이다. 숨기기/보이기 키(`hideHotkey`)는 기본값이 빈 값이라 등록하지 않고, 숨기기는 우클릭·트레이 메뉴로 한다. 4단계 첫 빌드가 F7 듣기·F8 숨기기로 옮긴 config는 시작할 때 되돌린다(`migrateHotkeys`). F7은 이 PC에서 다른 프로그램과 겹쳤다(2026-12-06 사용자 결정으로 원래대로).
- 커밋 메시지는 영어 conventional 형식(`feat(scope): …`, `fix(…)`, `docs(…)`)을 써 왔다.
