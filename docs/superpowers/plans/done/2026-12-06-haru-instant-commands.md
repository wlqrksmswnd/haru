# 하루 즉시 명령 구현 계획 (3.5단계 2번)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 창 배치·앱 끄기, 볼륨·미디어 키, 웹사이트·검색 열기, 계산, 클립보드, Docker를 말로 한다. 자주 하는 말은 AI 없이 1초 안팎에 처리한다.

**Architecture:** 매처에 규칙을 더하고, Orchestrator가 새 도구 묶음(`desktop`·`docker`)을 부른다. 창 이동·앱 끄기·키 보내기·볼륨은 **상주 PowerShell 도우미**(처음 쓸 때 한 번 띄워 C#을 한 번만 `Add-Type`, JSON Lines로 요청)가 하고, 창 목록은 이미 쓰는 `get-windows`의 `openWindows()`로 읽는다. AI에는 새 도구를 **말과 관련 있을 때만** 붙인다(도구 묶음), 기본 크기는 지금 그대로.

**Tech Stack:** TypeScript(Electron main, vitest), Windows PowerShell 5.1 + C#(`Add-Type`, user32·Core Audio), `get-windows`, Docker CLI.

**Spec:** `docs/superpowers/specs/2026-12-06-haru-general-assistant-design.md` 5절 2번, 6절 "해야 할 말"의 (2) 문장들, 2절 예산, 7절 개인정보.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **Spotify는 따로 계획을 쓴다** (`plans/YYYY-MM-DD-haru-spotify.md`). 곡을 골라 트는 일은 사용자가 Spotify 개발자 앱을 만들고(OAuth PKCE, Google과 같은 loopback) Premium이 있어야 해서, 사용자 준비와 질문(Premium 여부)이 필요한 독립된 부분이다. 이 계획의 미디어 키(재생·멈춤·다음·이전)는 Spotify에도 Premium 없이 그대로 듣는다. 로드맵 3.5단계 2번 아래 `[추가]`로 남긴다.
- **창 조작은 도우미 프로그램을 따로 빌드하지 않고 상주 PowerShell**로 한다. 네이티브 npm 모듈(빌드 도구 필요)과 매번 `Add-Type`(1초쯤)을 피한다. 도우미는 주입한 `Spawner`로 띄워 `guardSpawner`의 기록을 그대로 받는다.
- **좌표는 모두 물리 픽셀.** Electron `screen`의 작업 영역은 배율이 적용된 값(DIP)이라 `screen.dipToScreenRect`로 바꾸고, 도우미는 시작하자마자 `SetProcessDpiAwarenessContext(-4)`(모니터별 DPI 인식 v2)로 좌표가 가상화되지 않게 한다. 125%·150% 배율 노트북에서 "왼쪽 반"이 어긋나지 않게.
- **도우미는 미리 띄운다.** PowerShell 5.1에서 C# 컴파일(Core Audio 포함)이 1~3초 걸려 첫 창·볼륨 명령이 "1초 안팎"을 넘으므로, 음성이 준비되고(`voice ready`) 5초 뒤 한 번 띄워 둔다. 첫 시작 시간은 Task 1에서 재서 "기록"에.
- **앱 끄기는 확인하지 않는다.** 창 X 버튼과 같은 `WM_CLOSE`라서 저장 안 한 문서는 앱이 직접 묻는다. 그래서 묶음 단계로 쓸 수 있다(설계 6절의 "'집중 모드'라고 하면 슬랙 끄고 …"). 하루 자신의 창은 건드리지 않는다. 단, **호출어 없이 들린 말로는 앱을 끄지 않는다**(영상 소리, 그리고 받아쓰기가 "켜줘"·"꺼줘"를 바꿔 적는 일이 모든 모델에서 있었다: 로드맵 3단계 `[추가] 받아쓰기 모델 비교` ⑥). 말로 바로 끌 때 확인 카드를 띄울지는 사용자에게 묻는다(아래 "기록"에 답을 적는다).
- **사이트는 설치된 앱이 먼저.** "유튜브 열어줘"는 지금처럼 앱 켜기로 읽고, 그런 바로가기가 없을 때 사이트 표를 보고, 그다음 프로젝트를 본다. "○○ 사이트 열어줘"·"○○ 들어가줘"는 바로 사이트.
- **"○○ 찾아줘"는 검색이 아니다**(3번 파일 찾기 몫). 웹 검색 페이지는 "검색"이라는 말이 있을 때만("○○ 검색해줘", "유튜브에서 ○○ 검색해줘"). "유튜브에서 ○○ 찾아줘"처럼 사이트를 짚으면 검색.
- **계산·클립보드는 호출어 없이 들린 말로는 하지 않는다**(영상 소리 "2 더하기 2"에 말풍선, 클립보드가 AI로 가는 일 방지). 볼륨·미디어·창은 되돌릴 수 있어 지금의 "알아듣는 명령" 규칙대로 받는다.
- **Docker 끄기는 확인**(`askOrRun('system', …)`), 켜기·목록은 바로. 묶음에서 끄기는 거절(`NEEDS_CONFIRM`).

## Global Constraints

- 브랜치 `feat/instant-commands`(main에서). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`.
- OS 호출은 주입한 `Exec`/`Spawner`로만, 단위 테스트는 실제 PowerShell·Docker를 부르지 않는다. 코드 수정은 Edit/Write(셸 heredoc 금지).
- AI 예산(설계 2절): AI가 필요한 말은 최근 50번 중앙값 $0.002·6초 이하, 필요 없는 말은 $0. AI가 필요 없는 말(창 배치, 앱·사이트 열기, 계산, 미디어)은 1초 안팎(설계 6절).
- 프롬프트 크기(`tests/ai/budget.test.ts`): 기본 도구만 29,000자(지금 24,294자), **모든 묶음을 켠 최대 33,000자**(새 한도), strict 선택 속성 24개 그대로(새 도구의 속성은 모두 필수).
- 개인정보(설계 7절): 클립보드 글은 사용자가 그것에 관해 말했을 때 그 한 번만 AI에 보내고 저장하지 않는다. 기록(`history.jsonl`)에 클립보드 글·계산식·검색어를 남기지 않는다(종류만).
- 실패 조건(설계 6절): 평가 세트의 기존 문장 점수가 떨어지면 안 된다. 해석을 바꾸면 `app/eval/cases.ts`에 문장을 더하고 끝에 `EVAL_REPEAT=3 npm run eval`로 기준(계획 `2026-12-06-haru-ai-followups.md` "기록": 평균 99%, rule 174/174, learned 24/24, ai 135/138, 한 번 $0.041)과 비교.
- PC 확인은 Claude가 한다(앞 계획과 같은 방법: `%APPDATA%\Haru` 백업·되돌림, 가짜 음성 `HARU_VOICE_DIR`, CDP 9333, 실제 키는 사용자 환경 변수에서). 창·볼륨은 실제 화면에서 보이는 것이라 스크린샷으로 확인한다.

## Review Focus

1. 창 이름이 엉뚱한 창을 고르는 것: "코드 오른쪽"이 제목에 "code"가 든 크롬 탭을 고르면 안 된다 — 실행 파일 표·바로가기 대상이 먼저, 제목 비교는 둘 다 없을 때만(Task 2 테스트).
2. 하루 자신의 창이 옮겨지거나 닫히는 것: `process.pid`와 Electron 자식, 상주 도우미, 하루가 켠 개발 서버(`DevServerManager.ownedPids()`)의 창은 목록에서 뺀다("터미널 왼쪽으로"가 하루의 숨은 PowerShell을 고르면 안 됨, Task 2 테스트).
3. 새 규칙이 기존 명령을 가로채는 것: "테스트 멈춰"·"서버 꺼줘"·"게임 모드 꺼줘"·"스포티파이 틀어줘"·"포트 3000 꺼줘"·"2번"·"3시에 회의 잡아줘"는 그대로(Task 3·5·7의 테스트, 평가 세트 기존 문장).
4. 클립보드가 말하지 않았는데 AI로 가는 것: 호출어 없는 말, 묶음 단계, 배운 표현으로는 안 된다(Task 6 테스트).
5. 도우미가 죽거나 멈추는 것: 요청은 5초 안에 "창을 다루지 못했어요"로 끝나고, 다음 요청 때 새로 띄운다. 하루가 꺼지면 도우미도 꺼진다(Task 1 테스트).

---

### Task 1: 상주 PowerShell 도우미

**Files:**
- Create: `app/src/main/tools/desktopHost.ts`, `app/src/main/tools/desktopNative.ts`(C# 원본 문자열과 PowerShell 시작 스크립트)
- Test: `app/tests/tools/desktopHost.test.ts`
- Modify: `app/src/main/index.ts`(만들고 앱 종료 때 `dispose`)

**Interfaces:**
- Produces:
  - `type HostRequest = { op: 'move'; hwnd: number; x: number; y: number; w: number; h: number } | { op: 'show'; hwnd: number; state: 'max' | 'min' | 'restore' | 'front' } | { op: 'close'; hwnd: number } | { op: 'key'; vk: number } | { op: 'volume' } | { op: 'setVolume'; level: number } | { op: 'mute'; on: boolean } | { op: 'lnkTarget'; path: string }`
  - `type HostReply = { ok: true; level?: number; muted?: boolean; target?: string } | { ok: false; error: string }`
  - `class DesktopHost { constructor(spawner: Spawner, opts: { scriptPath: string; timeoutMs?: number }); start(): void; request(r: HostRequest): Promise<HostReply>; pid(): number | null; dispose(): void }` — 기본 `timeoutMs` 5,000. `start()`는 미리 띄우기(이미 떠 있으면 아무것도 안 함).

- [ ] **Step 1: 실패하는 테스트** — 가짜 `Spawner`(stdin에 쓴 줄을 모으고 stdout 줄을 흘려 주는 것)로:
  - `request`가 `{"id":1,"op":"close","hwnd":42}` 한 줄을 쓰고, `{"id":1,"ok":true}`가 오면 `{ ok: true }`로 풀림. 순서가 바뀐 답(`id` 2가 먼저)도 맞는 요청에 감.
  - `start()`나 처음 `request` 전에는 띄우지 않음(띄운 횟수 0), `start()` 뒤 요청하거나 두 번 요청해도 한 번만 띄움. 띄운 명령은 `powershell.exe`와 `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File <scriptPath>`.
  - `classifyCommand('powershell.exe', 그 인자)`가 block이 아님(`guardSpawner`가 막지 않게).
  - 5초(가짜 타이머) 안에 답이 없으면 `{ ok: false, error: 'timeout' }`이고 프로세스를 끈 뒤 다음 요청에 새로 띄움.
  - 프로세스가 끝나면 기다리던 요청이 모두 `{ ok: false, error: 'exited' }`.
  - `dispose()` 뒤 `request`는 띄우지 않고 `{ ok: false, error: 'disposed' }`.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/tools/desktopHost.test.ts`.
- [ ] **Step 3: 구현** — `index.ts`가 시작할 때 `desktopNative.ts`의 `HOST_SCRIPT`(C# `NATIVE_CS` 포함)를 `userData\desktop-host.ps1`에 써 두고 그 경로로 `-File` 실행(`-Command -`로 여러 줄 here-string을 넘기면 줄마다 따로 실행돼 깨짐). 스크립트는 `[Console]::InputEncoding`·`OutputEncoding`을 UTF-8로, C#을 `Add-Type` 한 번, `SetProcessDpiAwarenessContext(-4)`, 그 뒤 stdin 한 줄마다 JSON을 읽어 같은 `id`로 JSON 한 줄을 쓴다. 음성 준비 5초 뒤 `start()`. C#에 둘 것: `SetWindowPos`(+최소화·최대화 창은 먼저 `ShowWindow(SW_RESTORE)`), `ShowWindow`, `SetForegroundWindow`(앞으로: `AllowSetForegroundWindow`가 안 되면 `keybd_event` Alt 눌렀다 떼기 뒤 다시), `PostMessage(WM_CLOSE)`, `keybd_event`(가상 키), Core Audio `IAudioEndpointVolume`(GetMasterVolumeLevelScalar·SetMasterVolumeLevelScalar·SetMute·GetMute), `.lnk` 대상은 PowerShell `WScript.Shell`의 `CreateShortcut(path).TargetPath`. 출력 인코딩 UTF-8.
- [ ] **Step 4: 통과 확인.**
- [ ] **Step 5: 손으로 한 번** — `npm run dev` 없이 `node`로 `DesktopHost`를 `realSpawner`로 만들어 `{op:'volume'}`가 `level`을 돌려주는지, `start()`부터 첫 답까지 걸린 시간(C# 컴파일)과 그 뒤 요청 한 번의 시간을 "기록"에. 실패하면 C#을 고친다.
- [ ] **Step 6: 커밋** — `feat(desktop): resident PowerShell helper for windows, keys and volume`

### Task 2: 창 배치·앞으로·최대화·앱 끄기

**Files:**
- Create: `app/src/main/tools/windows.ts`, `app/src/main/commands/windowParse.ts`
- Modify: `app/src/main/commands/types.ts`, `app/src/main/ai/types.ts`(ExecIntent는 Exclude 방식이라 자동 포함), `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`(`run` 분기, deps `desktop`), `app/src/main/learn/phrases.ts`(`valueOf`: `closeApp` → slot `app`, `arrangeWindows` → null), `app/src/main/index.ts`
- Test: `app/tests/tools/windows.test.ts`, `app/tests/commands/windowParse.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 1 `DesktopHost.request`.
- Produces:
  - `type Place = 'left' | 'right' | 'top' | 'bottom' | 'full' | 'min' | 'front'`, `type ScreenWord = 'current' | 'big' | 'laptop' | 'main' | 'other' | 'left' | 'right'`
  - `type Placement = { app: string; place: Place; screen: ScreenWord }`
  - Intent: `{ kind: 'arrangeWindows'; placements: Placement[] }`, `{ kind: 'closeApp'; app: string }`
  - `parseArrange(t: string): Placement[] | null`, `parseCloseApp(t: string): string | null` (windowParse.ts)
  - `type Win = { hwnd: number; pid: number; exe: string; title: string; bounds: Rect }`, `type Display = { id: number; workArea: Rect; internal: boolean; primary: boolean }`, `type Rect = { x: number; y: number; width: number; height: number }`
  - `findWindows(name: string, wins: Win[], lnkExe?: string): Win[]` — 앞에 있는 순서.
  - `pickDisplay(word: ScreenWord, displays: Display[], current: Display): Display`
  - `layoutRects(area: Rect, places: Place[]): (Rect | null)[]` — `min`·`front`는 null(자리 없음).
  - `type VolumeOp = 'up' | 'down' | 'set' | 'mute' | 'unmute'`, `type MediaOp = 'playPause' | 'next' | 'previous'`(쓰는 것은 Task 3)
  - `type DesktopTools = { arrange(p: Placement[]): Promise<ToolOutcome>; closeApp(app: string): Promise<ToolOutcome>; volume(op: VolumeOp, level?: number): Promise<ToolOutcome>; media(op: MediaOp): Promise<ToolOutcome> }` (volume·media 몸체는 Task 3, Task 2에서는 "아직 못 해요" 말풍선) — Orchestrator deps `desktop?: DesktopTools`.
  - `toDisplays(list: { id: number; workArea: Rect; internal: boolean; scaleFactor: number }[], dipToScreen: (r: Rect) => Rect, primaryId: number): Display[]` — 작업 영역을 물리 픽셀로.
  - `createWindowTools(deps: { host: DesktopHost; listWindows: () => Promise<Win[]>; displays: () => Display[]; findShortcut: (name: string) => Promise<string | null>; selfPids: () => number[] })`

- [ ] **Step 1: 실패하는 테스트 (windowParse)**

```ts
expect(parseArrange('크롬 왼쪽, VS Code 오른쪽')).toEqual([
  { app: '크롬', place: 'left', screen: 'current' }, { app: 'VS Code', place: 'right', screen: 'current' }])
expect(parseArrange('터미널 왼쪽으로')).toEqual([{ app: '터미널', place: 'left', screen: 'current' }])
expect(parseArrange('코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에')).toEqual([
  { app: '코드', place: 'full', screen: 'big' },
  { app: '크롬', place: 'left', screen: 'laptop' }, { app: '터미널', place: 'right', screen: 'laptop' }])
expect(parseArrange('크롬 최대화해줘')).toEqual([{ app: '크롬', place: 'full', screen: 'current' }])
expect(parseArrange('디코 최소화')).toEqual([{ app: '디코', place: 'min', screen: 'current' }])
expect(parseArrange('크롬 앞으로 가져와')).toEqual([{ app: '크롬', place: 'front', screen: 'current' }])
expect(parseArrange('크롬 다른 화면으로')).toEqual([{ app: '크롬', place: 'full', screen: 'other' }])
expect(parseArrange('왼쪽 깜빡이 켜줘')).toBeNull()   // 앱 이름 없음
expect(parseCloseApp('슬랙 꺼줘')).toBe('슬랙')
expect(parseCloseApp('크롬 닫아줘')).toBe('크롬')
expect(parseCloseApp('서버 꺼줘')).toBeNull()
```

  route 테스트: `routeTranscript('슬랙 꺼줘', 'wake')`(호출어 없음)는 ignore.
  matcher 테스트: 위 문장들이 `arrangeWindows`/`closeApp`이고, "테스트 멈춰"·"서버 꺼줘"·"게임 모드 꺼줘"·"포트 3000 꺼줘"·"소리 꺼줘"(Task 3까지는 null 또는 그대로)·"크롬 켜줘"는 지금과 같음.
- [ ] **Step 2: 실패하는 테스트 (windows)**
  - `findWindows('코드', wins)`: exe `Code`인 창만, 제목 "code review - Chrome"인 chrome 창은 아님. `findWindows('터미널', …)`은 `WindowsTerminal`, 없으면 `powershell`·`cmd`. 표에 없는 이름은 `lnkExe`(바로가기 대상 실행 파일 이름)로, 그것도 없으면 제목에 이름이 든 창.
  - 표(`WINDOW_EXES`): 크롬 chrome, 엣지 msedge, 코드·vs코드·브이에스코드·visual studio code Code, 터미널 WindowsTerminal·powershell·cmd, 디코·디스코드 Discord, 슬랙 slack, 스포티파이 Spotify, 탐색기 explorer, 메모장 notepad, 카톡·카카오톡 KakaoTalk, 노션 Notion, 옵시디언 Obsidian (비교는 공백 빼고 소문자).
  - `selfPids()`에 든 pid(하루·Electron 자식·도우미·하루가 켠 서버)와 제목이 빈 창은 결과에 없음.
  - `toDisplays`: 배율 1.5인 화면의 작업 영역 DIP (0,0,1280,720)이 `dipToScreen`(가짜: ×1.5)을 거쳐 (0,0,1920,1080)이 되고, 그 화면의 `layoutRects(['left'])`가 (0,0,960,1080).
  - `pickDisplay`: big = 작업 영역 넓이가 가장 큰 것, laptop = `internal`(없으면 `primary`), main = `primary`, other = `current`가 아닌 첫 것(하나뿐이면 `current`), left/right = x가 가장 작은/큰 것.
  - `layoutRects(area 0,0,1920,1080, ['left','right'])` → 왼쪽·오른쪽 반, `['left','right']` 외에 같은 화면에 `full`이 둘 이상이면 같은 폭으로 나란히(위 "크롬이랑 터미널은 노트북 화면에"는 파서가 이미 left/right로 줌), `top`·`bottom`은 위·아래 반.
  - `arrange`: 찾은 창마다 `move`(또는 `show max/min/front`) 요청, 결과 말풍선 "크롬 왼쪽, VS Code 오른쪽으로 놓았어요". 못 찾은 이름은 `miss: true`와 "열린 '○○' 창이 없어요"(하나라도 놓았으면 놓은 것 + 못 찾은 것 한 줄). 도우미 오류면 "창을 다루지 못했어요".
  - `closeApp('슬랙')`: 찾은 창 모두에 `close`, "슬랙을 껐어요"; 없으면 miss "열린 '슬랙' 창이 없어요".
- [ ] **Step 3: 실패 확인.**
- [ ] **Step 4: 구현** — 파서: 쉼표·"그리고"로 절을 나누고, 절마다 이름들(`이랑|랑|하고|과|와|,`로 나눔, 뒤의 `은|는` 뗌) + 자리말(왼쪽·오른쪽·위·위쪽·아래·아래쪽·전체·꽉·최대화·최소화·앞으로) + 화면말(큰·노트북·메인·주·다른·두 번째·왼쪽·오른쪽 + `화면|모니터`). 화면말만 있고 자리말이 없으면 이름 하나는 `full`, 둘은 left/right, 셋 이상은 차례로 같은 폭(`full`을 여러 개 두고 `layoutRects`가 나눔). 매처 자리: 포트·서버·테스트·로그 규칙 뒤, 프로젝트 열기 앞(arrange), 앱 켜기 바로 앞(closeApp: `^(.+?)\s*(?:을|를)?\s*(?:꺼|닫아|종료)` 중 이름이 "서버·포트·테스트·빌드·게임 모드·소리·볼륨·음악·노래·컨테이너"로 끝나지 않을 때). `index.ts`: `openWindows()`를 `Win`으로 바꾸는 함수(소유자 경로에서 exe 이름), `toDisplays(screen.getAllDisplays(), r => screen.dipToScreenRect(null, r), screen.getPrimaryDisplay().id)`, `selfPids = [process.pid, ...app.getAppMetrics().map(m => m.pid), host.pid(), ...servers.ownedPids()]`. `transcriptRoute`: 호출어 없이 들린 `closeApp`은 ignore(route 테스트 하나).
- [ ] **Step 5: 통과 확인**, 전체 `npm test`.
- [ ] **Step 6: 커밋** — `feat(windows): arrange, front, maximize and close app windows by voice`

### Task 3: 볼륨·음소거·미디어 키

**Files:**
- Modify: `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/tools/windows.ts`(DesktopTools의 volume·media, 파일 이름은 그대로 둠), `app/src/main/orchestrator.ts`
- Test: `app/tests/commands/matcher.test.ts`, `app/tests/tools/windows.test.ts`

**Interfaces:**
- Produces: `type VolumeOp = 'up' | 'down' | 'set' | 'mute' | 'unmute'`, `type MediaOp = 'playPause' | 'next' | 'previous'`; Intent `{ kind: 'volume'; op: VolumeOp; level?: number }`, `{ kind: 'media'; op: MediaOp }`. 한 번 올리기·내리기는 10%p. 가상 키: 재생/멈춤 0xB3, 다음 0xB0, 이전 0xB1.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(matchIntent('볼륨 좀 올려줘')).toEqual({ kind: 'volume', op: 'up' })
expect(matchIntent('소리 줄여')).toEqual({ kind: 'volume', op: 'down' })
expect(matchIntent('볼륨 30으로 해줘')).toEqual({ kind: 'volume', op: 'set', level: 30 })
expect(matchIntent('음량 삼십 퍼센트')).toEqual({ kind: 'volume', op: 'set', level: 30 })
expect(matchIntent('소리 꺼줘')).toEqual({ kind: 'volume', op: 'mute' })
expect(matchIntent('음소거 풀어줘')).toEqual({ kind: 'volume', op: 'unmute' })
expect(matchIntent('다음 곡')).toEqual({ kind: 'media', op: 'next' })
expect(matchIntent('이전 노래 틀어줘')).toEqual({ kind: 'media', op: 'previous' })
expect(matchIntent('노래 멈춰')).toEqual({ kind: 'media', op: 'playPause' })
expect(matchIntent('일시정지')).toEqual({ kind: 'media', op: 'playPause' })
expect(matchIntent('음악 다시 틀어줘')).toEqual({ kind: 'media', op: 'playPause' })
// 그대로여야 하는 것
expect(matchIntent('테스트 멈춰')).toEqual({ kind: 'stopTests' })
expect(matchIntent('스포티파이 틀어줘')).toBeNull()   // AI가 launchApp(평가 세트 그대로)
expect(matchIntent('아이유 좋은 날 틀어줘')).toBeNull() // Spotify 계획 몫, 지금은 AI
expect(matchIntent('볼륨 200으로')).toBeNull()       // 0~100 밖
```

  windows 테스트: `volume('up')`은 `volume`으로 지금 값을 읽고 `setVolume` 현재+10(100에서 멈춤), 말풍선 "볼륨 40%"; `mute`는 "음소거했어요"; `media('next')`는 `key` 0xB0, "다음 곡". 도우미 오류면 "소리를 다루지 못했어요".
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 매처 자리: 포트·서버·테스트 규칙 뒤, Task 2 규칙 앞. 볼륨 주어는 `볼륨|소리|음량`, 미디어 주어는 없거나 `노래|음악|곡|영상|동영상`(다른 이름이 앞에 있으면 미디어로 읽지 않음). 숫자는 `parseKoreanNumber`.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(media): volume, mute and media keys by voice`

### Task 4: 웹사이트·검색 열기

**Files:**
- Create: `app/src/main/commands/sites.ts`
- Modify: `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`(앱 miss → 사이트 → 프로젝트)
- Test: `app/tests/commands/sites.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Produces: Intent `{ kind: 'openSite'; url: string; label: string }`; `siteFor(name: string): { url: string; label: string } | null`; `searchUrl(engine: 'google' | 'youtube' | 'naver', query: string): string`; `parseSite(t: string): { url: string; label: string } | null`(matcher가 씀). 실행은 기존 deps `openUrl`.
- 사이트 표(`SITES`, 이름은 공백 빼고 소문자 비교, 끝의 "사이트·홈페이지" 무시): 유튜브 youtube.com, 지메일 mail.google.com, 구글 google.com, 구글 드라이브·드라이브 drive.google.com, 구글 캘린더 calendar.google.com, 네이버 naver.com, 다음 daum.net, 깃허브 github.com, 쿠팡 coupang.com, 넷플릭스 netflix.com, 챗지피티 chatgpt.com, 인스타그램·인스타 instagram.com, 엑스·트위터 x.com, 위키백과 ko.wikipedia.org, 나무위키 namu.wiki, 파파고·번역기 papago.naver.com (모두 `https://`).

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(siteFor('유튜브')).toEqual({ url: 'https://www.youtube.com', label: '유튜브' })
expect(siteFor('깃허브 사이트')).toEqual({ url: 'https://github.com', label: '깃허브' })
expect(searchUrl('youtube', '로파이 음악')).toBe('https://www.youtube.com/results?search_query=%EB%A1%9C%ED%8C%8C%EC%9D%B4%20%EC%9D%8C%EC%95%85')
expect(matchIntent('유튜브 들어가줘')).toEqual({ kind: 'openSite', url: 'https://www.youtube.com', label: '유튜브' })
expect(matchIntent('네이버 사이트 열어줘')).toEqual({ kind: 'openSite', url: 'https://www.naver.com', label: '네이버' })
expect(matchIntent('유튜브에서 로파이 음악 검색해줘')).toMatchObject({ kind: 'openSite', label: '유튜브 검색: 로파이 음악' })
expect(matchIntent('파이썬 데코레이터 검색해줘')).toMatchObject({ kind: 'openSite', label: '구글 검색: 파이썬 데코레이터' })
expect(matchIntent('유튜브 열어줘')).toEqual({ kind: 'launchApp', app: '유튜브' }) // 앱이 먼저
expect(matchIntent('도쿄 여행 메모 찾아줘')).toBeNull()                          // 3번(파일) 몫
```

  orchestrator 테스트: `launchApp('유튜브')`가 miss면 `openUrl('https://www.youtube.com')`과 "유튜브 열었어요"(`by: 'rule'`), 앱이 있으면 앱. 표에 없고 프로젝트도 없으면 지금처럼 AI로.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 검색: `^(?:(유튜브|구글|네이버)에서\s+)?(.+?)\s*(?:을|를)?\s*검색(?:해|좀)?`, 사이트를 짚었으면 `(유튜브|구글|네이버)에서 (.+?) 찾아` 도. 검색어가 비면 null. URL은 `encodeURIComponent`. 앱 miss 사슬은 `launchApp` miss 다음, 지금의 "○○ 열어줘 → 프로젝트" 앞. 기록에는 검색어 없이 종류만(`openSite`, 값 없음).
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(web): open known sites and search pages by voice`

### Task 5: 계산

**Files:**
- Create: `app/src/main/commands/calc.ts`
- Modify: `app/src/main/commands/types.ts`(Intent `calc`, ExecIntent의 Exclude 목록에 더함), `app/src/main/ai/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`, `app/src/main/voice/transcriptRoute.ts`
- Test: `app/tests/commands/calc.test.ts`, `app/tests/voice/transcriptRoute.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Produces: `parseCalc(t: string): { expr: string; value: number } | { expr: string; error: 'divZero' } | null`; Intent `{ kind: 'calc'; expr: string; value: number | null }`.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(parseCalc('16 곱하기 5는?')).toEqual({ expr: '16 × 5', value: 80 })
expect(parseCalc('삼백 더하기 이십 빼기 오')).toEqual({ expr: '300 + 20 − 5', value: 315 })
expect(parseCalc('2 더하기 3 곱하기 4')).toEqual({ expr: '2 + 3 × 4', value: 14 })
expect(parseCalc('10 나누기 4 얼마야')).toEqual({ expr: '10 ÷ 4', value: 2.5 })
expect(parseCalc('1,200의 15퍼센트')).toEqual({ expr: '1200 × 15%', value: 180 })
expect(parseCalc('7 / 0')).toEqual({ expr: '7 ÷ 0', error: 'divZero' })
expect(parseCalc('1 나누기 3')).toEqual({ expr: '1 ÷ 3', value: 0.3333333333 })
for (const t of ['3시에 회의 잡아줘', '2번', '포트 3000 꺼줘', '8081 날려', '16', '테스트 돌려줘']) expect(parseCalc(t)).toBeNull()
```

  route 테스트: `routeTranscript('2 더하기 2', 'wake')`(호출어 없음)는 ignore. orchestrator: `calc`는 카드 "16 × 5 = 80"과 "복사" 버튼(`copy` → "80"), AI 호출 없음, 기록 `by: 'rule'`·문장·식 없이 종류만.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 낱말 단위로 수(숫자·쉼표·소수, 한글 수)와 연산자(더하기·플러스·+ / 빼기·마이너스·- / 곱하기·곱·x·×·* / 나누기·÷·/ / "의 N퍼센트|%")를 읽고 끝말(는·은·얼마야·이야·계산해줘·?·=)을 뗀다. 연산자가 하나도 없거나 읽지 못한 낱말이 남으면 null. 곱셈·나눗셈 먼저, 유효숫자 10자리로 반올림. `eval` 쓰지 않음. 매처 자리: 선택 답(`2번`) 뒤, Google 앞.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(calc): answer spoken arithmetic without the AI`

### Task 6: 클립보드 보기·바꾸기

**Files:**
- Modify: `app/src/main/commands/types.ts`(Intent `clipboard`, ExecIntent Exclude에 더함), `app/src/main/ai/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`(deps `clipboard?: { read(): string }`, `askText?: AskText`), `app/src/main/voice/transcriptRoute.ts`, `app/src/main/index.ts`
- Test: `app/tests/commands/matcher.test.ts`, `app/tests/orchestrator.test.ts`, `app/tests/voice/transcriptRoute.test.ts`

**Interfaces:**
- Consumes: `AskText`(`ai/oneShot.ts`).
- Produces: Intent `{ kind: 'clipboard'; op: 'show' } | { kind: 'clipboard'; op: 'transform'; instruction: string }`. 보내는 글 한도 `CLIPBOARD_MAX_CHARS = 4000`.

- [ ] **Step 1: 실패하는 테스트**
  - matcher: "복사한 거 보여줘"·"클립보드 보여줘" → show, "복사한 거 영어로"·"클립보드에 있는 거 요약해줘" → transform(instruction은 문장 그대로), "복사해줘"·"크롬 켜줘"는 clipboard 아님.
  - orchestrator: transform은 `askText`에 (시스템 지시, `지시: …\n\n글:\n…`) 한 번, 결과 카드(제목 "복사한 글", 결과 글, 버튼 "복사")와 `copy`가 결과를 씀. 클립보드가 비면 "복사한 글이 없어요"(AI 호출 없음). 4,000자 넘으면 앞 4,000자만 보내고 카드에 "앞부분만 봤어요". `askText`가 null이면 "AI가 답하지 못했어요"(키 없음은 지금의 키 없음 말). 기록에는 글·지시 없이 `clipboard`만.
  - `opts.ai === false`(호출어 없는 말)나 묶음 단계·배운 표현으로는 transform을 하지 않음. route: 호출어 없는 "복사한 거 영어로"는 ignore.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 매처 자리: 기억·묶음 말 뒤, 계산 앞. 주어는 `복사한\s*(?:거|것|글|내용)|클립보드(?:에\s*있는\s*(?:거|것|글))?`. show는 카드에 앞 500자. `index.ts`: `clipboard.readText()`와 기존 `askText`를 넘김.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(clipboard): show or rework the copied text on request`

### Task 7: Docker

**Files:**
- Create: `app/src/main/tools/docker.ts`
- Modify: `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`(deps `docker?: DockerTools`), `app/src/main/learn/macros.ts`(`NEEDS_CONFIRM`에 docker stop — kind가 하나라 `isConfirmStep(intent)` 함수로 바꿈), `app/src/main/safety/policy.ts`(`docker stop|kill|rm|restart|rmi` → ask), `app/src/main/index.ts`
- Test: `app/tests/tools/docker.test.ts`, `app/tests/commands/matcher.test.ts`, `app/tests/safety/policy.test.ts`, `app/tests/learn/macros.test.ts`

**Interfaces:**
- Consumes: `askOrRun`, `guessName`.
- Produces: Intent `{ kind: 'docker'; op: 'list' } | { kind: 'docker'; op: 'start' | 'stop'; name: string }`; `type DockerTools = { list(): Promise<ToolOutcome>; start(name: string): Promise<ToolOutcome>; stop(name: string): Promise<ToolOutcome> }`; `createDockerTools(exec: Exec, opts: { safeMode: () => boolean })`; `isConfirmStep(i: ExecIntent): boolean`.

- [ ] **Step 1: 실패하는 테스트**
  - matcher: "컨테이너 뭐 떠 있어?"·"도커 컨테이너 보여줘"·"도커 목록" → list, "postgres 컨테이너 켜줘" → start postgres, "레디스 컨테이너 꺼줘" → stop 레디스, "서버 꺼줘"는 그대로.
  - docker(가짜 exec): `docker ps -a --format {{json .}}` 줄들 → 카드 "컨테이너 2개"(행: 이름 / 상태·포트), 없으면 "컨테이너가 없어요", exec가 ENOENT·code≠0이고 stderr에 daemon이 있으면 "Docker가 없거나 꺼져 있어요". `start('postgres')`는 `docker start postgres`(이름은 목록에서 정확히 → 대소문자 무시 → `guessName`), 없으면 miss "'○○' 컨테이너가 없어요". `stop`은 safeMode면 확인 카드("postgres 컨테이너를 끌까요?"), "응"이면 `docker stop`.
  - policy: `classifyCommand('docker', ['stop','x'])`는 ask, `['ps']`·`['start','x']`는 read.
  - macros: docker stop 단계는 묶을 수 없음.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 매처 자리: 서버 규칙 앞(`컨테이너|도커|docker`가 있을 때만). 이름은 "○○ 컨테이너"의 ○○.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(docker): list, start and stop containers by voice`

### Task 8: AI 도구 묶음

**Files:**
- Create: `app/src/main/ai/toolBundles.ts`
- Modify: `app/src/main/ai/claudeInterpreter.ts`(`buildTools`, `toIntent`, `systemPrompt` 11번 줄), `app/tests/ai/budget.test.ts`
- Test: `app/tests/ai/toolBundles.test.ts`, `app/tests/ai/claudeInterpreter.test.ts`, `app/tests/ai/budget.test.ts`

**Interfaces:**
- Produces: `type Bundle = 'window' | 'media' | 'web' | 'docker'`; `bundlesFor(text: string): Bundle[]`(정한 순서로); `buildTools(ctx, model?, bundles?: Bundle[])`. 도구: window → `arrangeWindows { placements: [{ app, place(enum), screen(enum) }] }`, `closeApp { app }`; media → `setVolume { op(enum), level(integer, 쓰지 않으면 -1) }`, `mediaKey { op(enum) }`; web → `openWebsite { url, label }`; docker → `dockerList {}`, `dockerStart { name }`, `dockerStop { name }`. 모든 속성 필수. 앱·컨테이너 이름은 자유 글(목록 enum 없음: 창 목록은 자주 바뀌어 캐시를 깨므로).
- 낱말: window `창|화면|모니터|왼쪽|오른쪽|위쪽|아래쪽|최대|최소|앞으로|꺼|닫아|종료`, media `볼륨|소리|음량|노래|음악|곡|재생|멈춰|일시정지|틀어`, web `사이트|홈페이지|웹|페이지|검색|주소`, docker `도커|docker|컨테이너`.

- [ ] **Step 1: 실패하는 테스트**
  - `bundlesFor('크롬 오른쪽으로')` = `['window']`, `bundlesFor('서버 켜줘')` = `[]`, `bundlesFor('레디스 컨테이너 꺼줘')` = `['window', 'docker']`.
  - `buildTools(ctx)`의 이름 목록은 지금과 같음(묶음 없음), `buildTools(ctx, MODEL, ['window'])`에는 `arrangeWindows`·`closeApp`이 더해짐.
  - `toIntent`: `openWebsite`의 url이 `https:`·`http:`가 아니면 unknown, `setVolume` level이 0~100 밖이면(set일 때) unknown, `arrangeWindows` placements가 비거나 6개 넘으면 unknown.
  - interpret: 보낸 요청의 tools가 문장의 묶음을 따름.
  - budget: 기본 ≤ 29,000, 모든 묶음 ≤ 33,000(`MAX_PROMPT_CHARS_ALL`), 선택 속성 ≤ 24(모든 묶음 켜고).
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 묶음 도구는 기본 도구 뒤, 웹 검색 앞. 도구는 캐시되는 앞부분이라 묶음 조합마다 캐시를 따로 쓴다(조합마다 첫 호출에 약 $0.002 더). 평가·PC 확인 비용은 캐시 쓰기를 뺀 값도 따로 적는다. 지시문 11번 줄: `'11) 창·앱 끄기·볼륨·미디어·사이트·도커 도구는 말과 관련 있을 때만 주어진다. 그 도구의 app·name에는 사용자가 말한 이름을 그대로 넣는다.'`
- [ ] **Step 4: 통과 확인**, 전체 `npm test`.
- [ ] **Step 5: 커밋** — `feat(ai): send window, media, web and docker tools only when the sentence needs them`

### Task 9: 평가 세트·PC 확인·문서

**Files:**
- Modify: `app/eval/cases.ts`, `app/eval/harness.ts`(가짜 `desktop`·`docker`·`clipboard`·`askText`, `Expect`에 새 `do`), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`, `CLAUDE.md`, 이 계획 "기록"

- [ ] **Step 1: 평가 문장 더하기** — 규칙(`layer: 'rule'`): "크롬 왼쪽, VS Code 오른쪽", "터미널 왼쪽으로", "코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에", "슬랙 꺼줘", "볼륨 30으로", "다음 곡", "유튜브 들어가줘", "지메일 열어줘"(앱 없음 → 사이트), "16 곱하기 5는?", "컨테이너 뭐 떠 있어?", "postgres 컨테이너 꺼줘"(확인 카드), "'집중 모드'라고 하면 슬랙 끄고 크롬 켜줘"(묶음 저장). AI(`layer: 'ai'`): "크롬 창 좀 반으로 나눠서 왼쪽에 둬", "소리 좀 확 줄여줘", "애플 홈페이지 열어줘", "레디스 좀 꺼 줘 도커에 있는 거". `npx vitest run tests/eval` 통과.
- [ ] **Step 2: 평가** — `EVAL_REPEAT=3 npm run eval`, 기준과 비교해 "기록"에(기존 문장 점수가 떨어지면 원인을 고친다). 비용은 묶음 조합마다 캐시 쓰기가 늘어 오를 수 있으니, 캐시 쓰기를 뺀 값과 AI 중앙값으로도 비교한다.
- [ ] **Step 3: PC 확인(Claude)** — 사용자 것을 건드리지 않는다: 끄기는 Claude가 직접 띄운 메모장 창만(사용자의 슬랙·크롬은 끄지 않음), 시작 전 볼륨·음소거를 읽어 두고 끝나면 되돌림, Docker는 목록만(직접 띄운 컨테이너가 있을 때만 끄기, 이미지 내려받기는 허락받고). 실제 창 둘 이상을 띄워 놓고 가짜 음성으로 Task 2~7 문장, 스크린샷으로 창 자리 확인(화면이 하나면 여러 화면 문장은 "사용자 확인 필요"), 볼륨은 도우미의 `volume` 값으로, 미디어 키는 유튜브 영상 재생·멈춤으로, Docker는 설치돼 있으면 실제 컨테이너(없으면 "없거나 꺼져 있어요" 말만), 클립보드 바꾸기는 실제 키로. 각 말의 처리 시간(AI 없는 말 1초 안팎)을 기록. 끝나면 `%APPDATA%\Haru`를 되돌린다.
- [ ] **Step 4: 문서** — 로드맵 3.5단계 2번에 결과 `[추가]`, CLAUDE.md(상주 도우미, 새 명령·도구 묶음, 크기 한도 둘) 고치고 커밋. main에 합치는 것은 사용자에게 묻는다.

## 기록

- Task 1 손 확인(2026-12-06, node로 `realHostSpawner`): `start()`부터 첫 `volume` 답까지 589~876ms(C# 컴파일 포함), 그다음 요청 2ms. 없는 창 `close`는 `{ok:false,error:"no window"}`. 도우미는 dev-server `Spawner`(stdin 없음) 대신 따로 `HostSpawner`(`guardHostSpawner`가 판정·기록, `-File`은 ask로 기록)를 쓴다.
- 실제 키 평가 1차(2026-12-07, `EVAL_REPEAT=3`): 384 중 380(99%), rule 213/213, learned 24/24, ai 143/147. "레디스 좀 꺼 줘 도커에 있는 거"가 0/3 — 창 묶음("꺼")과 도커 묶음이 같이 붙어 strict 도구가 21개가 되고 API가 요청 전체를 거절했다("maximum number of strict tools supported is 20"). 단위 테스트의 크기 검사는 선택 속성 24개만 봤다. 묶음 도구를 strict 없이 보내고(`bundleIntent`가 값을 다시 검사) `budget.test.ts`에 strict 도구 20개 검사를 더해 고쳤다(`fix(ai): send bundle tools without strict…`). "소리 좀 확 줄여줘"는 한 번 `set 20`으로 읽혀 2/3.
- 실제 키 평가 2차(고친 뒤, `EVAL_REPEAT=3`): **384/384(100%)**, 흔들림 0, 잘못 실행 0, AI 오류 0. rule 213/213, learned 24/24, ai 147/147. AI 없이 처리 63%. AI 150번 중앙값 $0.00021·1,739ms(최대 9.7초), 한 번 돌리는 비용 $0.029(기준 $0.041보다 낮음: 1차의 오류 재시도·캐시 쓰기가 빠짐). 기준(평균 99%, rule 174/174, learned 24/24, ai 135/138)보다 떨어진 기존 문장 없음. "스포티파이 틀어줘"(미디어 묶음이 붙음)·"도커 켜줘"(도커 묶음)도 앱 켜기 그대로.
- PC 확인(2026-12-07, Claude, 가짜 음성 + 실제 키, 화면 하나 1536×864 125%): 시간은 가짜 음성의 0.3초 읽기 주기를 포함한 화면이 바뀔 때까지.
  - 계산 "삼백이십 곱하기 십오" → "320 × 15 = 4800" 카드(복사 버튼) 0.3초, "백의 이십 퍼센트" → 20 0.1초.
  - 창: Claude가 띄운 콘솔 창 둘(제목 HaruTestA·B)로 "HaruTestA 왼쪽, HaruTestB 오른쪽" 0.4초(실제 자리 왼쪽 반·오른쪽 반, 보이지 않는 테두리 보정 포함), 최대화·최소화 0.2~0.3초(IsZoomed·IsIconic 확인), "HaruTestA 꺼줘"·"HaruTestB 창 닫아줘" 0.1초에 창이 닫힘. 없는 창 "HaruTestC 꺼줘"는 `miss` → AI까지 가서 "열린 'HaruTestC' 창이 없어요"(Haiku 2초, 90초 안에 되풀이했을 때는 Sonnet까지 약 17초).
  - 볼륨: 시작 전 74%·음소거 아님. "볼륨 30으로 해줘" 30%, "소리 좀 키워줘" 40%, "음소거해줘", "소리 줄여줘" 30%(음소거 유지), 도우미 `volume`으로 값 확인, "볼륨 74로 해줘"로 되돌림(음소거도 풀림). 각 0.3~0.6초.
  - 사이트: "유튜브 들어가줘" 0.1초에 브라우저로 열림. "애플 홈페이지 열어줘"는 AI(웹 묶음)로 apple.com을 열었다(Haiku 8.7초: 새 묶음 조합의 캐시 쓰기, $0.0023).
  - Docker: Docker Desktop이 꺼져 있어 "도커 컨테이너 뭐 떠 있어?" → "Docker가 없거나 꺼져 있어요" 0.5초. 켜고 끄기는 **사용자 확인 필요**(Docker Desktop을 켜지 않았다).
  - **사용자 확인 필요**: 미디어 키(사용자가 듣는 것을 건드리지 않으려고 누르지 않음), 클립보드 보기·바꾸기(사용자 클립보드에 글 말고 다른 형식도 있어 그대로 되돌릴 수 없어서 하지 않음), 여러 화면 문장(화면이 하나).
  - 실행 기록: 도우미 시작이 `actions.jsonl`에 ask로 한 줄, `history.jsonl`의 volume·openSite는 문장 없이(`text: null`). 끝나고 `%APPDATA%\Haru`를 되돌림(파일 18개 해시 같음, 새로 생긴 `desktop-host.ps1` 지움), 볼륨 74%·음소거 아님.
- 최종 리뷰(2026-12-07, 새 리뷰어): Critical 없음. Important 넷을 고침 — ① 끄기가 제목으로만 맞은 창도 닫음("bookdam 꺼줘"가 VS Code 창을 닫을 수 있었음) → 끄기는 제목으로 찾지 않고 "모두·전부·탭·이"는 앱 이름이 아님, 평가에 "Haru 꺼줘"(AI 층) ② 배운 앱 끄기 표현이 호출어 없는 말로 실행됨 → 막음 ③ 시간이 지나 죽인 도우미의 늦은 종료가 새 도우미의 요청을 실패시킴 → 요청마다 보낸 도우미를 기억 ④ 배율이 다른 화면으로 옮기면 창이 스스로 크기를 바꿈 → 모니터가 바뀌면 한 번 더 놓음(C#, 컴파일과 한 화면 이동만 확인, 여러 화면은 사용자 확인). 테스트 1290개. 미룬 것은 로드맵 3.5단계 2번 `[추가] 즉시 명령 다듬기`.
- 실제 키 평가 3차(리뷰 고침 뒤, `EVAL_REPEAT=3`): 387 중 386(평균 100%, 최저 99%), rule 213/213, learned 24/24, ai 149/150, AI 오류 0. 새 문장 "Haru 꺼줘"(창 묶음이 붙어도 서버 끄기) 3/3. 흔들림은 "소리 좀 확 줄여줘" 하나(한 번 `set 20`, 잘못 실행 1로 셈). AI 153번 중앙값 $0.00021·1,687ms(최대 7.1초), 한 번 돌리는 비용 $0.039.
- 사용자 결정(2026-12-07): 말로 바로 앱을 끌 때 확인 카드를 띄우지 않는다(지금처럼 바로 끄기). 비슷한 이름 추측으로 끌 때도 같다.
