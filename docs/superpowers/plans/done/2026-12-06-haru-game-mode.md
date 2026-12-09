# 하루 4단계: 게임 모드 + 오버레이 조작 구현 계획 (2026-12-06)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (또는 subagent-driven-development). 각 Task는 테스트 먼저(TDD), 단계는 `- [ ]` 체크박스로 추적한다.

**목표:** 게임 중에는 하루가 음성 모델을 내려 자원을 거의 쓰지 않고(캐릭터는 회색으로 남음), 캐릭터 우클릭·트레이 메뉴로 게임 모드·숨기기·크기·불투명도·재시작을 조작한다. 듣기는 F7, 숨기기는 F8.

**설계(결정은 다시 묻지 않음):** `specs/2026-12-02-haru-settings-design.md` 5.2(오버레이 조작), 5.3(우클릭 메뉴), 5.4(게임 모드, 기존 설계 5.9보다 우선), 5.7(로드맵 배치·단축키 이전). 로드맵 `plans/done/2026-12-01-haru-core-loop.md` 4단계.

**브랜치:** `feat/game-mode` (main에서).

**검증 기준:** 각 Task 끝에 `npm test`, 마지막에 `npm run typecheck`, `npx electron-vite build`, PC 확인(Task 9).

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **모델 내리기 = 음성 프로세스를 끈다.** Python에 "모델만 내리기" 명령을 새로 만드는 대신 `VoiceClient.pause()`가 프로세스를 정상 종료(`shutdown`)하고, `resume()`이 다시 띄운다. 프로세스가 사라지면 VRAM·RAM·마이크가 확실히 반납된다. 다시 켤 때 약 5초는 지금처럼 "준비 중이에요". 일부러 끈 종료는 충돌로 세지 않는다(재시작·포기 안 함).
- **"게임이 끝남" = 감지한 게임 프로세스가 끝남.** 게임이 앞에 있을 때(또는 전체 화면일 때) 게임 모드를 켜고, 그 프로세스 id가 살아 있는 동안 유지한다. 게임에서 잠깐 Alt+Tab 해도 꺼지지 않는다(모델을 매번 내렸다 올리지 않게). 프로세스 확인은 `process.kill(pid, 0)`.
- **감지 신호와 순서:** ① 사용자가 "이건 게임 아니야"라고 한 프로그램 → 게임 아님 ② "이것도 게임이야"라고 한 프로그램 → 게임 ③ 경로에 `\steamapps\common\` ④ 윈도우 게임 바 목록(`HKCU\System\GameConfigStore\Children\*`의 `MatchedExeFullPath`, 시작할 때와 30분마다 PowerShell로 읽어 캐시. 정확한 값 이름은 Task 9에서 PC로 확인) ⑤ 앞 창이 그 모니터 전체를 덮음(전체 화면), 단 작업용 프로그램 제외 목록(브라우저, VS Code, 탐색기, 영상 플레이어, Office, Haru 자신 등)에 없을 때.
- **감지 주기:** 지금 5초마다 앞 창을 보는 `recentProjects` 샘플링(`get-windows`, PowerShell 아님)에 같이 태운다. 창 경로·`processId`·`bounds`를 함께 넘긴다.
- **말로 고치기 기억:** `memory.json`의 `games: { include: string[]; exclude: string[] }`(실행 파일 이름 소문자, 경로 없음). 게임 모드 중엔 음성이 꺼져 있으므로 "이건 게임 아니야"는 메뉴로 게임 모드를 끈 뒤(그 게임 동안 다시 안 켜짐) 말한다. 게임 목록 화면은 만들지 않는다(사용자 결정).
- **게임 중 알림:** Claude Code·메일·일정 알림 말풍선은 그대로 띄운다(캐릭터가 남는 설계와 맞춤). 실제로 방해되면 PC 확인 뒤 다시 정한다.
- **설정 값:** `config.json`에 `hotkey`(듣기, 그대로 이름 유지), 새 `hideHotkey`(기본 `F8`), `characterSize`(기본 140), `characterOpacity`(기본 1). 기존 `hotkey`가 `F8`이고 `hideHotkey`와 같으면 시작할 때 `F7`로 바꿔 저장한다(설계 5.7). 기본값도 `F7`.
- **"캐릭터 이미지 바꾸기"는 5단계 설정 창이 생길 때까지 트레이에 남긴다**(설계는 트레이에서 빼라고 했지만 대신할 곳이 아직 없음). "음성 다시 켜기"는 음성이 포기 상태일 때만 보인다(설계 5.3).

## 파일

- 새로 만들기: `src/main/game/detect.ts`(신호로 게임인지 판정, 순수 함수), `src/main/game/gameMode.ts`(자동·수동 우선순위 상태 기계, 순수), `src/main/game/gameBar.ts`(레지스트리 읽기, 주입한 `Exec`), `src/main/menu.ts`(우클릭·트레이가 함께 쓰는 메뉴 목록), 테스트 `tests/game/*.test.ts`, `tests/menu.test.ts`.
- 고치기: `voice/voiceClient.ts`(pause/resume), `overlay.ts`(크기를 인수로), `overlayWindow.ts`, `store/jsonStore.ts`(설정·기억 키), `commands/matcher.ts`·`commands/types.ts`(게임 고치기 말), `orchestrator.ts`(새 Intent), `index.ts`(연결), `preload/index.ts`·`index.d.ts`(채널), `renderer/main.ts`·`overlay.css`(회색, 불투명도, 크기, 우클릭), `eval/cases.ts`(문장 2개).

## Task 1: 설정 키와 단축키 이전

- [ ] 테스트(`tests/store/jsonStore.test.ts`): 기본값에 `hotkey: 'F7'`, `hideHotkey: 'F8'`, `characterSize: 140`, `characterOpacity: 1`; 기억 기본값에 `games: { include: [], exclude: [] }`. 기존 테스트의 기대 기본값도 고친다.
- [ ] 테스트: `migrateHotkeys(c)` — `hotkey: 'F8'`이고 `hideHotkey: 'F8'`이면 `hotkey`를 `F7`로, 다른 값(`Alt+H`)은 그대로, 이미 옮긴 것은 그대로. `clampSize`(80~240, 숫자 아니면 140), `clampOpacity`(0.2~1, 숫자 아니면 1).
- [ ] 구현, `index.ts` 시작에서 `config.update(migrateHotkeys)`.

## Task 2: 음성 일시 중지·재개

- [ ] 테스트(`tests/voice/voiceClient.test.ts`, 가짜 `ProcLike`): `pause()`는 `shutdown`을 쓰고 kill, 그 뒤 종료는 `crashed`/재시작을 일으키지 않음, `isReady` false, `listen()` false. `isPaused` true. `resume()`은 새 프로세스를 띄우고 `ready` 뒤 wake 설정·힌트를 다시 보냄. 두 번 pause/resume해도 안전. 포기 상태에서 resume은 `retry`와 같게 동작.
- [ ] 구현.

## Task 3: 게임 판정 (순수)

- [ ] 테스트(`tests/game/detect.test.ts`): `isGame(win, lists)` — `win = { exe, path, bounds, display }`, `lists = { include, exclude, gameBar: Set<string> }`. exclude가 모든 것보다 먼저, include, `steamapps\common`(대소문자 무시), 게임 바 목록(경로 비교, 대소문자 무시), 전체 화면(bounds가 display 전체와 같거나 덮음)이고 작업용 목록 밖, 작업용 프로그램은 전체 화면이어도 아님(chrome, msedge, firefox, code, explorer, vlc, potplayer 등 — 목록은 상수 `WORK_APPS`), Haru 자신(`electron`/`haru`)은 아님. 창 정보가 없으면 아님.
- [ ] 구현 `src/main/game/detect.ts`.

## Task 4: 게임 바 목록 읽기

- [ ] 테스트(`tests/game/gameBar.test.ts`, 가짜 exec): PowerShell 출력(경로 한 줄씩)을 소문자 Set으로, 빈 출력·오류는 빈 Set(알림 없음, 콘솔에만), 따옴표·빈 줄 무시.
- [ ] 구현: `Get-ChildItem 'HKCU:\System\GameConfigStore\Children' | ForEach-Object { (Get-ItemProperty $_.PSPath).MatchedExeFullPath }` (값 이름은 Task 9에서 확인, 다르면 고침).

## Task 5: 게임 모드 상태 기계 (순수)

- [ ] 테스트(`tests/game/gameMode.test.ts`): `GameMode.sample(game: { pid, exe } | null, alive: (pid) => boolean)`과 `manual(on)`이 `on` 상태와 변화(`'on' | 'off' | null`)를 돌려줌.
  - 게임이 보이면 켜짐, 그 pid가 살아 있는 동안 앞 창이 바뀌어도 켜짐, pid가 끝나면 꺼짐.
  - 손으로 켜면 게임이 없어도 손으로 끌 때까지 켜짐(감지가 끄지 않음).
  - 게임 중 손으로 끄면 그 pid가 끝날 때까지 다시 안 켜짐, 그 뒤 다른 게임은 다시 자동으로 켜짐.
  - 같은 게임을 다시 실행(새 pid)하면 다시 자동.
  - 새로 만든 객체는 손으로 정한 것이 없음(재시작하면 자동 감지로, 설계 5.4).
- [ ] 구현 `src/main/game/gameMode.ts`.

## Task 6: 말로 게임 고치기

- [ ] 테스트(`tests/commands/matcher.test.ts`): "이것도 게임이야"·"이거 게임이야" → `{ kind: 'markGame', game: true }`, "이건 게임 아니야"·"이거 게임 아니야" → `{ kind: 'markGame', game: false }`. "게임 모드 켜줘/꺼줘" → `{ kind: 'gameMode', on }`(말로는 켜기만 의미 있음: 켜면 음성도 꺼진다는 말풍선 후 끔).
- [ ] 테스트(`tests/orchestrator.test.ts`): `deps.games.mark(true|false)`가 앞 창 실행 파일 이름을 받아 기억하고 "'○○'을 게임으로 기억할게요"/"'○○'은 게임이 아니라고 기억할게요", 앞 창을 모르면 "어떤 프로그램인지 모르겠어요". 두 Intent는 말투 학습·AI 도구 대상이 아님(`ExecIntent`에서 빼거나 `NOT_LEARNED`).
- [ ] 구현: `Intent`, 매처, `Orchestrator` 분기, `Deps.games`.
- [ ] `eval/cases.ts`에 두 문장(`layer: 'rule'`, 하네스 가짜 `games` 추가).

## Task 7: 오버레이 크기·불투명도·숨기기·회색

- [ ] 테스트(`tests/overlay.test.ts`): `overlayLayout(pos, workArea, size)`·`characterPos(bounds, side, size)`·`defaultCharacterPos(workArea, size)`가 크기 100/140/180에서 캐릭터를 작업 영역 안에 두고, 창 크기(700×440)는 그대로. 기본 인수 140이면 기존 결과와 같음.
- [ ] 구현: `CHAR_SIZE` 상수를 인수로(기본 140), `OverlayMover`가 현재 크기를 씀. 크기가 바뀌면 지금 캐릭터 위치를 그대로 두고 레이아웃을 다시 계산.
- [ ] preload 채널: `haru:look`(`{ size, opacity, resting }`) 메인→렌더러, `haru:menu` 렌더러→메인(우클릭), `haru:panels`(`open: boolean`) 렌더러→메인(말풍선·카드·로그가 모두 닫혔는지, 숨김 중 다시 숨기기용).
- [ ] 렌더러: `.character`의 너비·높이를 `--char-size`로, 불투명도는 캐릭터에만(`--char-opacity`), `resting` 클래스는 `filter: grayscale(1)` + 불투명도 0.5배. 캐릭터 `contextmenu` → `window.haru.menu()`. 드래그(왼쪽 버튼)와 겹치지 않음.
- [ ] 숨기기(메인): `overlay.hide()`/`showInactive()`. 숨긴 동안 `notify`가 오면 보였다가 렌더러가 `panels: false`를 보내면 다시 숨김(설계 5.2). 숨김은 저장하지 않음(켜면 항상 보임).

## Task 8: 메뉴와 연결

- [ ] 테스트(`tests/menu.test.ts`): `menuTemplate(state, actions)`이 순서대로 게임 모드 켜기/끄기(글자가 상태 따라), 하루 숨기기/보이기, 캐릭터 크기 ▸ 작게/보통/크게(지금 값에 체크), 불투명도 ▸ 100/80/60/40%(체크), 재시작, 종료. 트레이용은 그 앞에 호출어·Claude Code 알림·Google·캐릭터 이미지 바꾸기, 음성 포기 상태일 때만 "음성 다시 켜기". 순수 템플릿(Electron `Menu` 없이 검사).
- [ ] `index.ts` 연결:
  - 단축키: `hotkey`(듣기) — 게임 모드면 "게임 모드라 쉬는 중이에요", 아니면 지금처럼. `hideHotkey` — 숨기기/보이기. 각각 등록 실패를 말풍선으로(설계 실패 조건).
  - 게임 모드 변화: 켜짐 → `voice.pause()`, 렌더러 `resting: true`, 말풍선 "게임 모드: 쉬는 중이에요"(짧게). 꺼짐 → `voice.resume()`, `resting: false`, "다시 듣고 있어요"는 `ready` 뒤.
  - 5초 샘플링: `foreground()`를 넓혀 `{ title, processName, path, pid, bounds }`와 그 모니터 bounds를 돌려주게 하고, `recentProjects`와 `GameMode.sample`에 함께 넘김.
  - 게임 바 목록: 시작할 때와 30분마다 읽음.
  - 우클릭: `ipcMain.on('haru:menu')` → `Menu.buildFromTemplate(menuTemplate(...)).popup({ window: overlay })`. 트레이도 같은 함수로.
  - 크기·불투명도: `config`에 저장하고 `haru:look`으로 바로 반영, 레이아웃 다시 계산.
  - 재시작: 개발 모드(`is.dev`)면 "개발 중에는 터미널에서 다시 켜 주세요", 아니면 `app.relaunch(); app.quit()`.
- [ ] CLAUDE.md(단축키, 게임 모드, 메뉴, 새 설정 키), 로드맵 4단계에 계획 링크.

## Task 9: PC 확인 (사용자와)

1. 기존 config의 F8이 F7로 바뀌고 F7=듣기, F8=숨기기/보이기. VS Code·크롬에서 평소 F7/F8을 쓰는 기능이 막히지 않는지(막히면 5단계 설정 창에서 키를 바꿀 수 있게 됨, 그 전엔 `config.json`).
2. 숨긴 동안 F7·호출어 → 하루가 잠깐 보였다가 결과 뒤 다시 숨음.
3. 캐릭터 우클릭 메뉴가 포커스를 뺏지 않고 뜨는지(포커스 없는 창에서 `Menu.popup`), 트레이 메뉴와 같은 목록.
4. 크기 작게/보통/크게, 불투명도 4단계가 바로 바뀌고 재시작 뒤에도 유지, 화면 가장자리에서 크게 해도 캐릭터가 화면 안.
5. Steam 게임 실행 → 5초 안에 회색, 작업 관리자에서 Python 프로세스가 사라지고 GPU 메모리가 줄어드는지, F7 → "쉬는 중". 게임 종료 → 원래 색, 약 5초 뒤 듣기 가능.
6. 게임 바 레지스트리 값 이름 확인(`MatchedExeFullPath`가 맞는지), Steam 밖 게임(예: 런처 게임)이 목록으로 잡히는지.
7. 전체 화면 영상(크롬·플레이어)은 게임으로 안 잡히는지.
8. 게임 중 메뉴로 끄기 → 그 게임 동안 안 켜짐, 게임을 껐다 다시 켜면 자동. 메뉴로 켜기 → 게임 없이도 유지.
9. "이것도 게임이야"(게임 아닌 창에서) → 다음 샘플부터 게임 모드. 메뉴로 끈 뒤 "이건 게임 아니야" → 다시 안 켜짐.
10. 재시작 메뉴(설치판이 아니면 `npm run build` 결과로 확인하거나 개발 모드 말풍선).

결과는 이 문서 끝 "기록"과 로드맵 4단계 `[추가]`에 적는다.

## 기록

- 2026-12-06: Task 1~8 구현(`5f52d81`), 리뷰 수정(`7843d6a`). `npm test` 977개, typecheck, build 통과. 실제 키 평가 91/92(새 두 문장 맞음, 틀린 "하루 열어줘"는 오전 기준 커밋에서도 똑같이 틀려 AI 답 변화).
- 이 PC 레지스트리에 `GameConfigStore\Children\*\MatchedExeFullPath`가 있음을 확인(값이 없는 키도 있어 빈 값은 거름).
- 계획과 달라진 것: 게임 말풍선은 조사 없이 "게임으로 기억할게요: hades"(영어 실행 파일 이름에 을/를을 맞출 수 없어서). 게임 말은 기록에 문장 없이 `by: rule`로 남김. 전체 화면은 "덮음"이 아니라 "모니터와 2px 안"(최대화 창 제외). 호출어 없이 들린 게임 말은 무시.
- 2026-12-06 main(AI 개선·안전)을 이 브랜치에 합침. 충돌은 양쪽 모두 살림(게임 말과 기억·묶음 말을 매처·오케스트레이터에 나란히, 트레이 "실행 기록 열기"는 `menu.ts`로 옮김).
- **PC 확인 (2026-12-06, Claude가 함):** `npm run dev`로 띄워 실제 음성 프로세스(1차)와 받아쓴 글을 넣는 시험용 음성 프로세스(2차)로 확인. 사용자의 `%APPDATA%\Haru`는 시험 전에 백업하고 끝나고 되돌림.
  - ① 기존 config의 `hotkey: F8`이 `F7`로 바뀌고 `hideHotkey: F8`이 생김. **F7 등록 실패**: 이 PC에서 다른 프로그램이 F7을 잡고 있음(관리자 권한으로 도는 Wuwa Tappo로 보이나 확인 못 함). 시작할 때 "단축키를 등록하지 못했어요: 듣기 F7" 말풍선이 뜸. F8 숨기기/보이기는 정상이고 포커스를 바꾸지 않음.
  - ② 숨긴 동안 호출어 명령 → 결과 말풍선 동안 보였다가 약 4초 뒤 다시 숨음. (F7로는 확인 못 함)
  - ③ 우클릭 메뉴가 트레이와 같은 목록으로 뜸. **포커스:** 캐릭터를 누르면(왼쪽·오른쪽 모두) 키보드 포커스가 하루 창으로 옮겨 가고 메뉴를 닫아도 돌아오지 않음. 1단계부터 있던 동작(드래그·카드 버튼도 같음)이라 이 단계 문제는 아니지만 "포커스를 뺏지 않는다"와 어긋남 → 로드맵 4단계 `[추가]`.
  - ④ 크기 "크게"(180)·불투명도 40%가 바로 바뀌고 `config.json`에 저장, 화면 오른쪽 아래 구석에서 크게 해도 캐릭터가 작업 영역 안(1517×815 < 1536×816).
  - ⑤ Stardew Valley(Steam) 실행 → 앞에 온 지 2초 안에 회색, 음성 프로세스(python 2개) 사라짐, GPU 메모리 1181 → 151MiB, "게임 모드: 쉬는 중이에요". 다른 창으로 옮겨도 유지. 게임 종료 → 4.4초 뒤 원래 색, 12.2초 뒤 "다시 듣고 있어요"(모델 다시 올리는 시간, 계획의 약 5초보다 김).
  - ⑥ 게임 바 목록 44개, Steam 밖 게임(VALORANT, Endfield, Minecraft `javaw`, Google Play Games)도 들어 있음.
  - ⑦ 전체 화면 영상은 실제로 틀어 보지 않음(사용자 크롬을 건드리지 않으려고). 브라우저 제외는 단위 테스트로만.
  - ⑧ 게임 중 메뉴로 끄기 → 게임이 앞에 있어도 다시 안 켜짐, 게임을 껐다 다시 켜면 자동으로 켜짐. 게임 없이 메뉴로 켜기 → 18초 동안 유지.
  - ⑨ 메모장 앞에서 "이것도 게임이야" → "게임으로 기억할게요: notepad", 다음 샘플에서 게임 모드. 메뉴로 끈 뒤 "하루야 이건 게임 아니야" → `exclude`로 옮기고 다시 안 켜짐. 호출어 없이 들린 게임 말은 무시(계획대로). "하루야 게임 모드 켜줘"도 동작.
  - ⑩ 개발 모드에서 "다시 시작" → "개발 중에는 터미널에서 다시 켜 주세요". 설치판의 실제 재시작은 6단계에서.
  - 함께 고친 것(이 단계 밖, main에도 있던 버그): 빈 포트 확인이 "확인하지 못했어요"로 나옴. PowerShell 5.1은 `-ErrorAction SilentlyContinue`로 아무것도 못 찾아도 종료 코드 1을 내는데, `realExec`가 빈 stderr를 Node의 "Command failed" 글로 채워서 실패로 읽음. `realExec`는 프로그램이 돌았으면 stderr를 그대로 두고(시작 못 했을 때만 이유를 넣음), `findPortOwner`는 출력·stderr가 모두 비면 빈 포트로 본다. 고친 뒤 3000·8081 "비어 있어요" 확인.
- **단축키 되돌림 (2026-12-06, 사용자 결정):** PC 확인에서 F7이 다른 프로그램과 겹쳐서 듣기는 F8 그대로, 숨기기 키는 기본으로 없음(`hideHotkey: ""`면 등록 안 함). `migrateHotkeys`는 이제 F7 듣기·F8 숨기기로 옮긴 config를 F8 듣기·숨기기 없음으로 되돌린다. 실제로 띄워 F8 등록·듣기 시작 확인.
