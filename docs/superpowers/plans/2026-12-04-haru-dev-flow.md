# 하루 3-2단계: 개발 흐름 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude Code가 끝나거나 확인을 기다리면 하루가 알려 주고, 빌드·테스트를 말로 돌려 결과를 보여 주며, 포트를 쓰는 프로세스가 어느 프로젝트인지 말한다.

**Architecture:** Electron 메인에 `claude/` 모듈(훅 설정 편집, 127.0.0.1 수신 창구, 이벤트 해석, 창 앞으로 가져오기)과 `tools/projectParts.ts`(맨 위 + 하위 폴더 한 단계의 npm·pytest 대상 찾기), `tools/taskRunner.ts`(빌드·테스트 실행, 결과 읽기)를 더한다. 표시는 기존 `Presentation`에 "오래 남기기(holdMs)"와 "누르면 할 일(onClick)"을 더하고, Orchestrator가 답을 기다리는 카드가 있으면 알림을 미룬다. 포트 주인은 PowerShell로 부모 프로세스 사슬과 명령줄을 읽어 하루가 켠 서버·프로젝트 폴더와 맞춘다.

**Tech Stack:** 기존(Electron, TypeScript, Vitest, PowerShell 5.1). 새 의존성 없음(Node `http`, Windows `curl.exe`).

**Spec:** `docs/superpowers/specs/2026-12-04-haru-dev-flow-design.md` (상위: `2026-12-01-haru-design.md` 5.5·5.8, `2026-12-04-haru-ai-search-design.md`)

**이 계획에서 빼는 것:** 설계 4번 "프로젝트 한 줄 설명"과 빌드·테스트 실패의 "AI 한두 줄 요약"은 API 키가 있어야 확인할 수 있다. 3-1 Task 5(실제 호출 확인)를 끝낸 뒤 따로 계획 `YYYY-MM-DD-haru-project-descriptions.md`로 쓴다. 로드맵 3-2 아래에 `[추가]`로 적는다(Task 9).

## Global Constraints

- Windows 11, PowerShell 5.1(`powershell.exe -NoProfile -NonInteractive`). OS 호출은 모두 주입 가능한 `Exec`/`Spawner`를 거치고 단위 테스트는 실제 PowerShell·curl·네트워크 밖을 부르지 않는다(수신 창구 테스트는 `127.0.0.1`의 포트 0 사용 가능).
- 화면에 띄우는 것은 모두 `orchestrator.notify()`(또는 이 계획의 `notifyWhenFree()`)를 거친다.
- 훅 표식 문자열 `haru-notify`. 하루는 명령 문자열에 이 표식이 있는 훅만 넣고 뺀다.
- 훅 명령은 `curl.exe`, 연결 1초·전체 2초(`--connect-timeout 1 -m 2`), 실패해도 종료 코드 0. 저장소 경로를 넣지 않는다.
- 수신 창구는 `127.0.0.1`에서만 연다. 토큰 헤더 `X-Haru-Token`이 맞지 않거나 `Origin` 헤더가 있으면 403.
- 알림·빌드·테스트 결과의 표시 유지 시간 `HOLD_MS = 600_000`(10분, 누르면 닫힘).
- 빌드·테스트 제한 시간 `TASK_TIMEOUT_MS = 600_000`. 실행 환경에 `CI=true`, `FORCE_COLOR=0`, `NO_COLOR=1`, `PYTHONIOENCODING=utf-8`.
- 프로젝트 안을 찾는 깊이: 맨 위 + 바로 아래 하위 폴더 한 단계(`node_modules`, `.git`, `.venv`, `dist`, `out`, `build`, 점으로 시작하는 폴더는 건너뜀).
- 처음 실행하는 빌드·테스트 명령은 프로젝트마다 한 번 확인받고 `approvedCommands`에 기억한다. 선택 카드에서 고르는 것이 그 확인이다.
- 포트 주인: 명령줄은 화면에 보여 주지 않는다.
- 검증: `npm test`, `npm run typecheck`, `npx electron-vite build`. `npm run lint`는 기준 아님.

## Review Focus

1. 사용자의 `~\.claude\settings.json`에 다른 훅(같은 `Stop` 이벤트 포함)과 다른 키가 있음 → 켜고 끈 뒤 그대로 남아야 한다. (Task 2 `keeps other hooks and keys`)
2. `settings.json`이 JSON이 아니거나 BOM이 붙어 있음 → 깨진 파일은 손대지 않고 오류, BOM은 읽어야 한다. (Task 2 `invalid json is left alone`, `reads BOM`)
3. 포트 종료 확인 카드가 떠 있을 때 Claude 알림이 옴 → 카드와 대기 중인 확인이 살아 있고, 알림은 답한 뒤에 뜬다. (Task 1 `deferred notice waits for pending confirm`)
4. 하루 저장소처럼 맨 위에 package.json이 없고 `app/`·`voice/`로 나뉜 프로젝트 → 테스트 선택 카드, 서버 켜기도 하위 폴더 후보. (Task 5, Task 6 테스트)
5. vitest가 지켜보기 모드로 남거나 테스트가 멈춤 → `CI=true`로 실행, 10분 뒤 끄고 알림. (Task 6 `passes CI env`, `times out after 10 minutes`)

---

## 파일 구조

```
app/src/main/
  commands/types.ts         # Presentation bubble/card에 holdMs?, onClick?; Intent 추가; ActionId 'showClaude'
  commands/matcher.ts       # 빌드·테스트·테스트 로그·테스트 멈춰·클로드 보여줘
  orchestrator.ts           # notifyWhenFree, 새 Intent 처리, 포트 주인 연결
  claude/hookSettings.ts    # settings.json 읽기·쓰기·훅 넣고 빼기
  claude/events.ts          # 훅 입력 → ClaudeEvent, 알림 문구
  claude/notifyServer.ts    # 127.0.0.1 수신 창구
  claude/window.ts          # Claude 창이 앞인지, 앞으로 가져오기
  tools/projectParts.ts     # 맨 위 + 하위 폴더의 npm/pytest 대상
  tools/taskRunner.ts       # 빌드·테스트 실행 관리
  tools/testOutput.ts       # 출력에서 통과 개수·실패 줄 읽기
  tools/devServer.ts        # 하위 폴더 서버 후보, Spawner env, ownedPids()
  tools/ports.ts            # 포트 주인 프로젝트
  store/jsonStore.ts        # Memory.claudeNotify
  index.ts                  # 수신 창구·트레이 체크·연결
app/src/renderer/main.ts    # holdMs, 말풍선 클릭
```

---

### Task 1: 오래 남는·누를 수 있는 표시와 알림 미루기

**Files:**
- Modify: `src/main/commands/types.ts`, `src/main/orchestrator.ts`, `src/renderer/main.ts`
- Test: `tests/orchestrator.test.ts`, `tests/commands/types.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `Presentation`의 `bubble`과 `card`에 선택 필드 `holdMs?: number`(이 시간 동안 남김, 누르면 닫힘), `bubble`에 `onClick?: ActionId`(누르면 이 action을 보내고 닫힘).
  - `ActionId`에 `'showClaude'`. `isActionId`가 받음.
  - `export const HOLD_MS = 600_000`
- Produces (`orchestrator.ts`):
  - `notifyWhenFree(p: Presentation): void` — 대기 중인 확인·선택(`pending`)이 없거나 시간이 지났으면 바로 `notify(p)`. 있으면 `deferred = p`(마지막 것만)로 들고 있다가, `pending`이 끝나면(답함, 선택함, 다른 표시로 바뀜) `FLUSH_DELAY_MS = 5_000` 뒤에, 끝나지 않으면 TTL이 지나는 시점에 `notify`. 띄우기 직전에 새 `pending`이 생겼으면 다시 미룬다.
  - `Deps.schedule?: (fn: () => void, ms: number) => void`(기본 `setTimeout`).
  - `Deps.showClaude: () => Promise<ToolOutcome>`; `handleAction('showClaude')` → 결과를 `notify`.
- 렌더러: `holdMs`가 있으면 `BUBBLE_MS`/`CARD_MS` 대신 그 시간. `holdMs`나 `onClick`이 있는 말풍선은 마우스를 받고(`syncInteractive`에 포함), 누르면 `onClick`이 있으면 `window.haru.action(onClick)` 후 `clear()`.

- [ ] **Step 1: 실패하는 테스트** (`orchestrator.test.ts`, 가짜 `schedule`이 콜백을 모아 두고 테스트가 직접 부름):
  - `notifyWhenFree shows at once when nothing is pending`
  - `deferred notice waits for pending confirm` (killPort 확인 카드 → `notifyWhenFree(알림)` → presented 그대로, 확인 살아 있음 → "응" → 결과 → schedule된 콜백 실행 → 알림이 뜸)
  - `only the latest deferred notice is shown`
  - `deferred notice shows when the confirm times out` (TTL 시점 콜백)
  - `showClaude action presents the tool outcome`
  - (`types.test.ts`) `isActionId accepts showClaude`
- [ ] **Step 2:** `npx vitest run tests/orchestrator.test.ts tests/commands/types.test.ts` → 실패 확인.
- [ ] **Step 3: 구현.** 렌더러는 테스트 없음(빌드로 확인).
- [ ] **Step 4:** `npm test`, `npm run typecheck` 통과. (index.ts의 `showClaude`는 Task 4 전까지 `async () => ({ present: { kind: 'bubble', text: '아직 준비 중이에요' } })`로 둔다.)
- [ ] **Step 5: Commit** `feat: held and clickable presentations, deferred notices`

---

### Task 2: Claude Code 훅 설정 편집

**Files:**
- Create: `src/main/claude/hookSettings.ts`
- Test: `tests/claude/hookSettings.test.ts`

**Interfaces:**
- Produces:
  - `export const HOOK_MARK = 'haru-notify'`
  - `export type HookEvent = 'Stop' | 'Notification'`
  - `hookCommand(event: HookEvent, port: number, token: string): string` — `curl.exe -s -o NUL --connect-timeout 1 -m 2 -X POST -H "X-Haru-Token: <token>" -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:<port>/haru-notify/<stop|notification> || exit 0`
  - `hasHaruHooks(settings: unknown): boolean`
  - `withHaruHooks(settings: Record<string, unknown>, port: number, token: string): Record<string, unknown>` — 먼저 하루 훅을 빼고, `hooks.Stop`·`hooks.Notification` 배열 끝에 `{ hooks: [{ type: 'command', command }] }`를 하나씩 더한 새 객체.
  - `withoutHaruHooks(settings: Record<string, unknown>): Record<string, unknown>` — 명령에 `HOOK_MARK`가 있는 훅만 빼고, 그래서 빈 그룹·빈 이벤트 배열·빈 `hooks`가 되면 그것도 뺀다.
  - `readClaudeSettings(file: string): { ok: true; settings: Record<string, unknown> } | { ok: false; reason: 'invalid' }` — 없으면 `{ ok: true, settings: {} }`, BOM 허용.
  - `writeClaudeSettings(file: string, settings: Record<string, unknown>): void` — 원본이 있으면 `<file>.haru-bak`으로 복사한 뒤 `.tmp`에 쓰고 rename. 2칸 들여쓰기.
  - `defaultClaudeSettingsPath(home: string): string` = `<home>\.claude\settings.json`

- [ ] **Step 1: 실패하는 테스트:** `hookCommand has mark, port, token and never fails`(`|| exit 0`, `--connect-timeout 1`, `-m 2`, 저장소 경로 없음), `adds Stop and Notification`, `keeps other hooks and keys`(기존 `Stop`의 다른 명령·`permissions` 키 유지), `adding twice keeps one`, `remove takes only haru hooks and empty containers`, `hasHaruHooks`, `missing file → empty settings`, `reads BOM`, `invalid json is left alone`(→ `{ok:false}`, 파일 그대로), `write makes a backup and is atomic`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** 같은 테스트 + `npm run typecheck` 통과.
- [ ] **Step 5: Commit** `feat(claude): add and remove Haru hooks in Claude Code settings`

---

### Task 3: 수신 창구와 이벤트 해석

**Files:**
- Create: `src/main/claude/events.ts`, `src/main/claude/notifyServer.ts`
- Modify: `src/main/store/jsonStore.ts`(`Memory.claudeNotify: { token: string; port: number } | null`, 기본 `null`)
- Test: `tests/claude/events.test.ts`, `tests/claude/notifyServer.test.ts`, `tests/store/jsonStore.test.ts`(기본값 기대값에 추가)

**Interfaces:**
- Produces (`events.ts`):
  - `export type ClaudeEvent = { kind: 'done'; project: string } | { kind: 'permission'; project: string; tool?: string }`
  - `parseClaudeEvent(path: string, body: unknown): ClaudeEvent | null` — `/haru-notify/stop` → done. `/haru-notify/notification`은 `message`에 `permission`이 있을 때만 permission(`/permission to use (\S+)/`로 tool), 그 밖(입력 대기 등)은 null. `project` = `cwd`의 마지막 폴더 이름, `cwd`가 없으면 `'Claude Code'`.
  - `claudeEventText(e: ClaudeEvent): string` — `${project}: Claude Code 작업 끝났어요` / `${project}: Claude Code가 ${tool} 실행 확인을 기다려요`(tool 없으면 `…가 확인을 기다려요`).
- Produces (`notifyServer.ts`):
  - `startNotifyServer(opts: { token: string; port: number; onEvent: (e: ClaudeEvent) => void; tries?: number }): Promise<{ port: number; close: () => Promise<void> }>` — `127.0.0.1`에 연다. `EADDRINUSE`면 `port+1`부터 `tries`(기본 10)번 시도. POST만, 본문 64KB 제한, 토큰 틀림·`Origin` 있음 → 403, 해석 못 함 → 204(무시), 성공 → 204.
  - `newToken(): string` — `crypto.randomBytes(24).toString('hex')`.

- [ ] **Step 1: 실패하는 테스트:** (events) `stop → done with folder name`, `permission notification with tool`, `idle notification ignored`, `no cwd → Claude Code`, `texts`. (server, 포트 0 대신 실제 빈 포트를 쓰려면 `port: 0` 허용) `accepts token and calls onEvent`, `wrong token → 403, no event`, `Origin header → 403`, `GET → 405`, `busy port moves to the next one`, `close stops listening`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** 테스트 + typecheck.
- [ ] **Step 5: Commit** `feat(claude): local notify endpoint and hook event parsing`

---

### Task 4: Claude 창과 알림 연결

**Files:**
- Create: `src/main/claude/window.ts`
- Modify: `src/main/commands/types.ts`(Intent `{ kind: 'showClaude' }`), `src/main/commands/matcher.ts`, `src/main/orchestrator.ts`, `src/main/index.ts`
- Test: `tests/claude/window.test.ts`, `tests/commands/matcher.test.ts`, `tests/orchestrator.test.ts`

**Interfaces:**
- Produces (`window.ts`):
  - `export const CLAUDE_PROCESS = 'claude'`(대소문자 무시. PC 확인 4번에서 실제 이름을 확인하고 고친다)
  - `isClaudeInFront(fg: ForegroundInfo): boolean`
  - `showClaudeTool(exec: Exec): Promise<ToolOutcome>` — PowerShell 한 번: `Get-Process`로 이름이 `CLAUDE_PROCESS`이고 `MainWindowHandle`이 0이 아닌 것을 찾아 user32 `ShowWindowAsync(h, 9)` + `SetForegroundWindow(h)`, 실패하면 `FlashWindow(h, true)`. 출력 `front`/`flash`/`none`. `none` → "Claude 앱이 켜져 있지 않아요", `flash` → "작업표시줄에서 Claude를 눌러 주세요", `front` → "Claude 열었어요".
- Consumes: Task 1 `notifyWhenFree`, `HOLD_MS`, `onClick: 'showClaude'`; Task 2 전부; Task 3 전부.
- matcher: `/^(클로드|claude)\s*(보여|열어|띄워)/i` → `{ kind: 'showClaude' }`. `launchApp` 규칙보다 먼저.
- orchestrator: `dispatch`/`run`에서 `showClaude` → `deps.showClaude()`.
- index.ts:
  - 시작할 때 `memory.claudeNotify`가 없으면 `{ token: newToken(), port: 47615 }`을 저장. `startNotifyServer` 결과 포트가 다르면 저장하고, 훅이 켜져 있으면 `withHaruHooks`로 다시 쓴다. 실패하면 콘솔 오류만.
  - `onEvent`: `foreground()`가 Claude면 무시, 아니면 `orch.notifyWhenFree({ kind: 'bubble', text: claudeEventText(e), holdMs: HOLD_MS, onClick: 'showClaude' })`.
  - 트레이 체크 항목 "Claude Code 알림": 체크 = `hasHaruHooks(읽은 설정)`. 켜기/끄기는 읽기 → 실패면 말풍선 "Claude Code 설정 파일을 읽지 못했어요" → 아니면 `withHaruHooks`/`withoutHaruHooks` 후 쓰기 → 트레이 다시 그림.
  - `showClaude: () => showClaudeTool(exec)`.

- [ ] **Step 1: 실패하는 테스트:** (window, 가짜 exec) `front/flash/none outputs`, `isClaudeInFront is case-insensitive`. (matcher) `클로드 보여줘 → showClaude`, `Claude 열어줘 → showClaude`, `디스코드 켜줘 still launchApp`. (orchestrator) `showClaude intent runs tool`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, `npm run typecheck`, `npx electron-vite build`.
- [ ] **Step 5: Commit** `feat(claude): Claude Code notifications with tray toggle and show window`

---

### Task 5: 프로젝트 안의 대상 찾기와 하위 폴더 서버

**Files:**
- Create: `src/main/tools/projectParts.ts`
- Modify: `src/main/tools/devServer.ts`
- Test: `tests/tools/projectParts.test.ts`, `tests/tools/devServer.test.ts`

**Interfaces:**
- Produces (`projectParts.ts`):
  - `export type Part = { label: string; dir: string; npm?: { scripts: Record<string, string> }; pytest?: { python: string } }` — `label`은 맨 위면 프로젝트 이름, 하위 폴더면 폴더 이름.
  - `findParts(project: Project): Part[]` — 맨 위가 먼저, 하위 폴더는 이름순. npm = `package.json`(읽기 실패하면 npm 아님). pytest = `pyproject.toml`·`pytest.ini`·`tests/` 중 하나, `python`은 `<dir>\.venv\Scripts\python.exe`가 있으면 그것, 아니면 `python`. 둘 다 없으면 Part가 아님. 건너뛰는 폴더는 Global Constraints.
- devServer:
  - `start`: 맨 위 Part의 서버 스크립트가 있으면 지금과 같다. 없으면 하위 Part들의 서버 스크립트를 `${label}: ${name}` 후보로 모아(`MAX_SCRIPTS` 유지) 같은 카드·기억 흐름. 기억하는 명령 문자열은 하위면 `${label}> npm run ${name}`, 맨 위면 지금처럼 `npm run ${name}`(기존 기억과 호환). 실행 cwd는 그 Part의 `dir`.
  - 없을 때 문구는 `${project.name}에 서버를 켤 스크립트가 없어요`.
  - `Spawner`를 `(cmd: string, cwd: string, env?: Record<string, string>) => ChildLike`로 넓히고 `realSpawner`가 `{ ...process.env, ...env }`를 쓴다.
  - `ownedPids(): Map<number, Project>` — 켜 둔 서버의 루트 PID → 프로젝트.
  - 생성자의 `readPkg`는 그대로 두되 하위 폴더도 이것으로 읽는다(테스트 주입용).

- [ ] **Step 1: 실패하는 테스트:** (projectParts, 임시 폴더) `root npm only`, `app and voice subfolders`(app = npm, voice = pytest + .venv python), `skips node_modules and dot folders`, `pytest without venv uses python`, `folder with nothing is not a part`. (devServer) `starts a subfolder server when root has none`(후보 `app: dev`, cwd = app 폴더, 기억 `app> npm run dev`), `root server keeps old remembered command`, `ownedPids`, `spawner receives env`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, typecheck.
- [ ] **Step 5: Commit** `feat: find npm and pytest parts in project subfolders; subfolder dev servers`

---

### Task 6: 빌드·테스트 실행

**Files:**
- Create: `src/main/tools/testOutput.ts`, `src/main/tools/taskRunner.ts`
- Test: `tests/tools/testOutput.test.ts`, `tests/tools/taskRunner.test.ts`

**Interfaces:**
- Consumes: Task 5 `Part`, `findParts`, `Spawner`(env).
- Produces (`testOutput.ts`):
  - `export type TaskResult = { ok: boolean; count?: number; failures: string[] }`
  - `readTestResult(lines: string[], code: number | null): TaskResult` — `ok`는 종료 코드 0. `count`는 vitest `Tests  319 passed (319)`, jest `Tests: … 25 total`, pytest `=== 3 passed in …` / `1 failed, 3 passed`에서 통과 개수. `failures`는 `FAIL`, `×`, `✗`, `FAILED`, `Error`, `AssertionError`가 든 줄(중복 없이, 최대 10줄).
  - `readBuildResult(lines: string[], code: number | null): TaskResult` — 실패 줄은 `/error/i`(최대 10줄).
- Produces (`taskRunner.ts`):
  - `export type TaskKind = 'test' | 'build'`
  - `export function taskCommand(part: Part, kind: TaskKind): string | null` — npm은 `scripts[kind]`가 있으면 `npm run ${kind}`, pytest는 test만 `& '<python>' -m pytest -q`.
  - `class TaskRunner(spawnFn: Spawner, exec: Exec, memory: JsonStore<Memory>, notify: (p: Presentation) => void, findPartsFn = findParts, schedule = setTimeout)`
    - `run(project: Project, kind: TaskKind): ToolOutcome` — 이미 이 프로젝트에서 돌고 있으면 "이미 테스트 중이에요"(빌드면 "이미 빌드 중이에요"). 명령 있는 Part가 0개 → `${project.name}에 테스트가 없어요`(빌드: "빌드할 게 없어요"). 1개이고 기억된 명령 → 바로 실행, "〈label〉 테스트 돌리는 중이에요". 1개이고 처음 → 확인 카드(`yes`/`no`). 2개 이상 → 선택 카드 `1번 app / 2번 voice / 3번 모두`(`pick:i`, 마지막이 모두, `no` 취소, 행에 명령), 고르면 고른 것들의 명령을 기억하고 실행.
    - 기억 형식: `approvedCommands[project.path]`에 `${label}> ${명령}`.
    - 실행: `spawnFn(cmd, part.dir, { CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1', PYTHONIOENCODING: 'utf-8' })`. 여러 Part면 차례로. ANSI 지우고 프로젝트별 로그 500줄.
    - 끝나면 `notify`: 모두 통과 → 말풍선 `app 테스트 통과 (319개) · voice 테스트 통과`(`holdMs: HOLD_MS`). 하나라도 실패 → 카드 제목 `${project.name} 테스트 실패`, 행 = 곳마다 `통과/실패 n개` 한 줄 + 실패 줄들, `holdMs: HOLD_MS`. 빌드는 `빌드 성공`/`빌드 실패`.
    - `TASK_TIMEOUT_MS` 지나면 `killProcessTree` 후 "10분이 넘어서 멈췄어요".
    - `stop(project)` → 돌고 있으면 끄고 "테스트 멈췄어요", 없으면 "돌고 있는 테스트가 없어요".
    - `logs(project)` → `log` 표시(제목 `${project.name} 테스트 로그`), 없으면 "테스트 로그가 아직 없어요".
    - `stopAll()` (종료할 때).

- [ ] **Step 1: 실패하는 테스트:** (testOutput) vitest·jest·pytest 통과/실패 샘플 각각, `failures capped at 10 and deduped`, `build errors`. (taskRunner, 가짜 spawner·schedule·findParts) `no parts → 테스트가 없어요`, `single remembered part runs at once`, `first run asks to confirm`, `several parts show a choice card with 모두`, `choosing 모두 runs each in order and remembers both`, `passes CI env`, `pass bubble is held`, `failure card lists failing lines`, `already running`, `times out after 10 minutes`, `stop kills the tree`, `logs`, `python build → 빌드할 게 없어요`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, typecheck.
- [ ] **Step 5: Commit** `feat: run builds and tests for npm and pytest parts`

---

### Task 7: 빌드·테스트를 말로

**Files:**
- Modify: `src/main/commands/types.ts`, `src/main/commands/matcher.ts`, `src/main/orchestrator.ts`, `src/main/index.ts`
- Test: `tests/commands/matcher.test.ts`, `tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 6 `TaskRunner`.
- Intent 추가: `{ kind: 'runTests'; project?: string }`, `{ kind: 'runBuild'; project?: string }`, `{ kind: 'showTestLogs'; project?: string }`, `{ kind: 'stopTests'; project?: string }`. 프로젝트 해석은 기존 `resolveProject` 흐름(서버 명령과 같은 자리)에 넣는다. `ExecIntent`도 넓어지지만 AI 도구 목록(`buildTools`)은 바꾸지 않는다.
- matcher(기존 `로그` 규칙보다 먼저):
  - `^(?:(.*?)\s*)테스트\s*로그` → showTestLogs
  - `^(?:(.*?)\s*)테스트\s*(멈|중지|그만|꺼)` → stopTests
  - `^(?:(.*?)\s*)테스트\s*(돌려|해|실행|시작|해봐)` → runTests
  - `^(?:(.*?)\s*)빌드\s*(해|돌려|실행)` → runBuild
  - 프로젝트 이름은 기존 `withProject` 규칙대로.
- `Deps.tasks: Pick<TaskRunner, 'run' | 'stop' | 'logs'>`.
- index.ts: `TaskRunner` 생성, 종료할 때 `stopAll()`을 서버와 함께.

- [ ] **Step 1: 실패하는 테스트:** (matcher) `테스트 돌려줘`, `하루 테스트 돌려줘 → project 하루`, `빌드해줘`, `테스트 로그 보여줘 → showTestLogs`(서버 `showLogs` 아님), `로그 보여줘 still showLogs`, `테스트 멈춰`. (orchestrator) `runTests resolves project and calls tasks.run`, `stopTests`, `showTestLogs`, `choice card from tasks works with 2번`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, typecheck, build.
- [ ] **Step 5: Commit** `feat: build and test by voice`

---

### Task 8: 포트 주인 프로젝트

**Files:**
- Modify: `src/main/tools/ports.ts`, `src/main/orchestrator.ts`(필요하면), `src/main/index.ts`
- Test: `tests/tools/ports.test.ts`

**Interfaces:**
- Consumes: Task 5 `ownedPids()`.
- Produces (`ports.ts`):
  - `export type ProcInfo = { pid: number; parentPid: number; commandLine: string }`
  - `processChain(exec: Exec, pid: number, depth = 6): Promise<ProcInfo[]>` — PowerShell 한 번으로 `Get-CimInstance Win32_Process`를 따라 올라가며 JSON 배열. 실패하면 `[]`.
  - `export type PortContext = { owned: Map<number, Project>; projects: Project[] }`
  - `ownerProject(chain: ProcInfo[], ctx: PortContext): { project: Project; owned: boolean } | null` — 사슬의 pid 중 `owned`에 있으면 그 프로젝트(`owned: true`). 아니면 명령줄(소문자, `/`→`\`)에 프로젝트 경로 + `\`가 들어 있는 첫 프로젝트(긴 경로 우선).
  - `checkPortTool(exec, port, ctx?: () => PortContext)`: 찾으면 `${port}번 포트는 ${project.name}의 ${name}가 쓰고 있어요 (PID ${pid})`, 못 찾으면 지금 문구.
  - `killPortTool(exec, port, ctx?, stopServer?: (p: Project) => Promise<ToolOutcome>)`: 카드 행 맨 앞에 `{ label: '프로젝트', value: name }`. `owned`이고 `stopServer`가 있으면 카드 제목 `${project.name} 서버를 끌까요?`, 실행은 `stopServer(project)`의 결과.
- index.ts: `ctx = () => ({ owned: servers.ownedPids(), projects: listProjects(...) })`, `stopServer = (p) => servers.stop(p)`.

- [ ] **Step 1: 실패하는 테스트:** `ownerProject prefers haru-owned`, `ownerProject matches command line path, longest first`, `ownerProject null when nothing matches`, `checkPort says project`, `checkPort without match keeps old text and never shows command line`, `killPort card has project row`, `killPort on haru server stops it through the manager`, `processChain parses json and returns [] on failure`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, typecheck, build.
- [ ] **Step 5: Commit** `feat(ports): name the project that owns a port`

---

### Task 9: PC에서 확인과 문서 (사용자와 함께)

- [ ] **Step 1:** 설계의 "PC에서 확인할 것" 1~7을 `npm run dev`로 사용자와 확인한다. 1번(데스크톱 앱 훅)이 안 되면 멈추고 설계를 다시 본다. 4번 결과로 `CLAUDE_PROCESS`를 고친다. 결과와 고친 것을 이 문서 끝 "기록"에 적는다.
- [ ] **Step 2: 문서.** CLAUDE.md 구조 절에 Claude Code 알림(훅 표식, 수신 창구, 트레이), 빌드·테스트(`TaskRunner`, 하위 폴더 대상), 포트 주인을 더한다. "현재 상태"를 갱신한다. 로드맵 3-2 아래에 `[추가] 한 줄 설명과 테스트 실패 AI 요약은 3-1 Task 5 뒤 별도 계획 (날짜)`.
- [ ] **Step 3: Commit** `docs: phase 3-2 dev flow (notifications, build/test, port owner)`

## 기록

- 2026-12-04: Task 1~8 구현·커밋(`feat/ai-memory`). Task 9 Step 2(문서)도 끝. Step 1(PC 확인)은 사용자와 함께 하기로 미룸(로드맵 3-2 `[추가]`에 확인 목록 8가지). PC 확인 결과와 고친 것은 여기에 이어 적는다.
