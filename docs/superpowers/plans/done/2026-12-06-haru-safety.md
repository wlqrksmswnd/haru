# 하루 3.5-1 안전 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 범용 기능(파일·보내기·앱 조작·에이전트)이 들어오기 전에, 하루가 실행하는 명령을 거르고(항상 막기·먼저 묻기), 정확한 명령을 기록하고, 지우기는 휴지통으로 보내는 공통 장치를 만든다.

**Architecture:** 새 폴더 `app/src/main/safety/`에 순수 판정(`policy.ts`), 실행 기록(`actionLog.ts`), 주입된 `Exec`/`Spawner`를 감싸 막고 기록하는 래퍼(`guard.ts`), 휴지통(`recycle.ts`)을 둔다. 지금 있는 도구는 바꾸지 않고, `index.ts`에서 도구에 넘기는 `exec`·`spawner`를 감싼다. 새 기능의 "먼저 묻기"는 `askOrRun()` 하나로 판정해 기존 확인 카드(`ToolOutcome.confirm`)를 돌려준다. 3단계까지 있던 확인 카드는 건드리지 않는다.

**Tech Stack:** TypeScript, Electron(`shell.trashItem`, `shell.openPath`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-haru-general-assistant-design.md` 4절(안전), 7절(개인정보).

**브랜치:** `feat/ai-improvements`에서 새 브랜치 `feat/safety`.

## Global Constraints

- 묻는 일: 지우기, 보내기, 사기(결제), 파일 바꾸기·옮기기, 시스템 명령(설정 변경·프로세스 종료 등), "보내기·삭제·결제" 같은 이름의 버튼 누르기, 연동에서 무언가를 바꾸는 일.
- 항상 막는 일: 포맷, 종료·재시작, 디스크·시스템 폴더 지우기 같은 명령(에이전트 포함). 이 계획에서는 **휴지통을 거치지 않는 지우기 명령 전부**(`Remove-Item`·`del`·`rm` 등)도 막는다. 지우기는 휴지통으로만(Atticus Windows판과 같음).
- 안전 모드: 기본 켬. 끄면 이 단계에서 새로 생긴 "묻는 일" 질문만 사라진다. 3단계까지의 확인 카드와 "항상 막는 일"은 안전 모드와 상관없이 그대로.
- 실행 기록: `%APPDATA%\Haru\actions.jsonl`(`app.getPath('userData')`), 하루·에이전트가 실행한 정확한 명령. PC 밖으로 안 보냄. 트레이에서 열 수 있게.
- 안전 모드 스위치는 5단계 설정 창 전까지 `config.json`의 `safeMode`.
- OS 호출은 주입 가능한 `Exec`/`Spawner`로만(`shell.ts`). 테스트는 실제 PowerShell을 부르지 않는다.
- 커밋 메시지는 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: `npm test`, `npm run typecheck`, `npx electron-vite build`(`app/`에서). AI 해석은 바꾸지 않으므로 `npm run eval`은 돌리지 않는다.

## Review Focus

1. **명령 위치가 아닌 낱말로 막기:** `Get-Date -Format yyyy`, `Write-Output "format"`, `git log --format=%H`, `npm run format`은 읽기로 지나가야 한다(포맷 막기가 `-Format` 매개변수를 잡으면 기존 도구가 깨짐). → Task 1 테스트.
2. **우회 표기:** 대소문자(`REMOVE-ITEM`), 별칭(`ri`, `rd`, `rmdir`, `erase`, `del`), `cmd /c del …`, 세미콜론으로 이은 두 번째 명령(`Get-Process; Remove-Item x`)도 막혀야 한다. → Task 1 테스트.
3. **하루 자신의 `taskkill`은 막히지 않음:** 포트 끄기·서버 끄기가 쓰는 `taskkill /PID 123 /T /F`는 `ask`(기록)로 분류되고 실행된다. 막히면 지금 되는 서버 끄기가 깨진다. → Task 1·3 테스트.
4. **기록 실패가 명령을 막지 않음:** `actions.jsonl`에 쓸 수 없어도(권한·디스크) 명령은 그대로 실행되고 결과도 그대로다. → Task 3 테스트.
5. **옛 `config.json`:** `safeMode` 키가 없는 기존 파일은 `true`로 읽힌다(`jsonStore`가 기본값을 덮어 읽음). → Task 4 테스트.

---

### Task 1: 판정 — `safety/policy.ts`

**Files:**
- Create: `app/src/main/safety/policy.ts`
- Test: `app/tests/safety/policy.test.ts`

**Interfaces:**
- Produces:
  - `export type Risk = 'delete' | 'send' | 'purchase' | 'fileChange' | 'system' | 'pressButton' | 'integrationChange'`
  - `export type CommandClass = 'read' | 'ask' | 'block'`
  - `export function classifyCommand(file: string, args: string[]): { class: CommandClass; reason?: string }` — `reason`은 막거나 묻는 까닭의 한국어 짧은 말("포맷", "종료·재시작", "휴지통을 거치지 않는 지우기", "프로세스 종료", "파일 바꾸기", "시스템 설정").
  - `export function askOrRun(risk: Risk, safeMode: boolean, prompt: Presentation, run: () => Promise<Presentation | ToolOutcome>): Promise<ToolOutcome>` — 안전 모드면 `{ confirm: { prompt, run } }`, 아니면 `run()`을 실행해 `Presentation`이면 `{ present }`로 감싸 돌려준다.
  - `export const RISK_LABEL: Record<Risk, string>` — 카드 문구용("지우기", "보내기", "결제", "파일 바꾸기", "시스템 명령", "버튼 누르기", "연동 바꾸기").

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, test } from 'vitest'
import { askOrRun, classifyCommand } from '../../src/main/safety/policy'

const ps = (script: string) => classifyCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])

describe('classifyCommand', () => {
  test.each([
    ['Format-Volume -DriveLetter D', 'block'],
    ['format D: /q', 'block'],
    ['Stop-Computer', 'block'],
    ['Restart-Computer -Force', 'block'],
    ['shutdown /s /t 0', 'block'],
    ['Clear-Disk -Number 1', 'block'],
    ['Remove-Item C:\\x -Recurse', 'block'],
    ['REMOVE-ITEM x', 'block'],
    ['ri x', 'block'],
    ['Get-Process; Remove-Item x', 'block'],
    ['cmd /c del x', 'block'],
    ['Stop-Process -Id 12', 'ask'],
    ['Move-Item a b', 'ask'],
    ['Set-Content a.txt hi', 'ask'],
    ['Set-ItemProperty HKCU:\\x -Name y -Value 1', 'ask'],
    ['Get-Date -Format yyyy', 'read'],
    ['Write-Output "format"', 'read'],
    ['Get-NetTCPConnection -LocalPort 3000', 'read']
  ])('powershell %s → %s', (script, want) => {
    expect(ps(script).class).toBe(want)
  })

  test.each([
    ['taskkill', ['/PID', '123', '/T', '/F'], 'ask'],
    ['shutdown', ['/r'], 'block'],
    ['cmd.exe', ['/c', 'rd', '/s', '/q', 'C:\\x'], 'block'],
    ['git', ['log', '--format=%H'], 'read'],
    ['npm', ['run', 'format'], 'read'],
    ['code', ['C:\\proj'], 'read']
  ])('%s %j → %s', (file, args, want) => {
    expect(classifyCommand(file, args).class).toBe(want)
  })

  test('a blocked command says why', () => {
    expect(ps('Stop-Computer').reason).toBe('종료·재시작')
  })
})

describe('askOrRun', () => {
  const prompt = { kind: 'card' as const, title: '지울까요?', rows: [] }
  test('safe mode: a confirm card, nothing run yet', async () => {
    let ran = false
    const o = await askOrRun('delete', true, prompt, async () => ((ran = true), { kind: 'bubble', text: '지웠어요' }))
    expect(ran).toBe(false)
    expect('confirm' in o && o.confirm.prompt).toEqual(prompt)
  })
  test('safe mode off: runs at once', async () => {
    const o = await askOrRun('delete', false, prompt, async () => ({ kind: 'bubble', text: '지웠어요' }))
    expect(o).toEqual({ present: { kind: 'bubble', text: '지웠어요' } })
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/safety/policy.test.ts` (in `app/`)
Expected: FAIL, cannot find module `../../src/main/safety/policy`.

- [ ] **Step 3: Implement `classifyCommand`, `askOrRun`, `RISK_LABEL` in `app/src/main/safety/policy.ts`**

`classifyCommand`: 셸(`powershell(.exe)`/`pwsh`의 `-Command` 뒤, `cmd(.exe)`의 `/c` 뒤)이면 그 글을 `;`·`&&`·`||`·`|`·줄바꿈으로 나눈 **각 명령의 첫 낱말**(앞 공백·`&`·`.` 제거, 소문자)로 판정하고, 셸이 아니면 `file`의 이름(경로·`.exe` 뗀 소문자)을 첫 낱말로 본다. 결과는 나눈 조각 중 가장 센 것(block > ask > read). 첫 낱말 표:
- block: `format`(뒤에 `X:`가 올 때만), `format-volume`, `clear-disk`, `initialize-disk`, `diskpart`, `stop-computer`, `restart-computer`, `shutdown`, `bcdedit`, `remove-item`, `ri`, `rm`, `rmdir`, `rd`, `del`, `erase`, `remove-itemproperty`.
- ask: `taskkill`, `stop-process`, `kill`, `spps`, `move-item`, `mi`, `move`, `rename-item`, `ren`, `copy-item`, `set-content`, `add-content`, `out-file`, `new-item`, `set-itemproperty`, `new-itemproperty`, `reg`, `sc`, `net`, `start-process`(`-Verb RunAs`일 때만, 아니면 read), `set-executionpolicy`.
- 나머지는 read. 낱말이 매개변수(`-Format`)나 따옴표 안에 있으면 첫 낱말이 아니므로 자연히 read.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/safety/policy.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/src/main/safety/policy.ts app/tests/safety/policy.test.ts
git commit -m "feat(safety): classify commands (read/ask/block) and askOrRun for risky actions"
```

### Task 2: 실행 기록 — `safety/actionLog.ts`

**Files:**
- Create: `app/src/main/safety/actionLog.ts`
- Test: `app/tests/safety/actionLog.test.ts`

**Interfaces:**
- Consumes: `CommandClass` (Task 1).
- Produces:
  - `export type ActionEntry = { at: number; by: 'haru' | 'agent'; command: string; cwd?: string; class: CommandClass; result: 'ok' | 'fail' | 'blocked'; code?: number }`
  - `export class ActionLog { constructor(file: string, now?: () => number); record(e: Omit<ActionEntry, 'at'>): void; recent(n?: number): ActionEntry[]; readonly file: string }`
  - `export const ACTION_LOG_MAX = 2000`

- [ ] **Step 1: Write the failing tests** (`os.tmpdir()` 아래 임시 폴더)
  - `record` 두 번 → `recent()`가 최신이 앞에 오는 두 항목, `at`은 주입한 `now()` 값.
  - 2,000줄을 넘기면 파일이 최근 2,000줄로 줄어든다(`ACTION_LOG_MAX + 50`번 기록 후 줄 수 `<= ACTION_LOG_MAX`, 마지막 항목이 남아 있음).
  - 깨진 줄이 섞인 파일에서 `recent()`가 깨진 줄만 건너뛴다.
  - 폴더가 없는 경로에서 `record`는 폴더를 만들고 쓴다.

- [ ] **Step 2: Run to verify it fails** — `npx vitest run tests/safety/actionLog.test.ts`, FAIL(모듈 없음).

- [ ] **Step 3: Implement `ActionLog`** — `learn/history.ts`의 `HistoryLog`와 같은 방식(`appendFileSync`, 줄 수를 세다가 넘치면 최근 것만 남겨 다시 씀). `record`는 실패하면 던진다(삼키는 것은 Task 3의 래퍼 몫).

- [ ] **Step 4: Run to verify it passes** — PASS.

- [ ] **Step 5: Commit** — `feat(safety): actions.jsonl log of the exact commands Haru runs`

### Task 3: 래퍼 — `safety/guard.ts`와 연결

**Files:**
- Create: `app/src/main/safety/guard.ts`
- Modify: `app/src/main/index.ts` (369행 `const exec = realExec` 근처, 455행 `new DevServerManager(realSpawner, …)`, 465행 `new TaskRunner(realSpawner, …)`)
- Test: `app/tests/safety/guard.test.ts`

**Interfaces:**
- Consumes: `classifyCommand` (Task 1), `ActionLog` (Task 2), `Exec`/`ExecResult` (`shell.ts`), `Spawner` (`tools/devServer.ts`).
- Produces:
  - `export type Recorder = Pick<ActionLog, 'record'>`
  - `export function guardExec(exec: Exec, log: Recorder, by: 'haru' | 'agent'): Exec` — `block`이면 실행하지 않고 `{ stdout: '', stderr: '막힌 명령이라 실행하지 않았어요: <reason>', code: 126 }`를 돌려주고 `result: 'blocked'`로 기록. `ask`면 실행하고 `ok`/`fail`(code ≠ 0)과 `code`를 기록. `read`는 기록하지 않음(포트·창 조회가 5초마다 돌아 기록이 넘침).
  - `export function guardSpawner(spawn: Spawner, log: Recorder, by: 'haru' | 'agent'): Spawner` — 띄우는 명령은 모두 `class: 'ask'`, `result: 'ok'`, `cwd`와 함께 기록(서버·빌드·테스트를 켠 기록). `classifyCommand('powershell.exe', ['-Command', cmd])`가 `block`이면 띄우지 않고 던진다(`Error('막힌 명령이라 실행하지 않았어요: …')`).
  - `command` 문자열은 `[file, ...args].join(' ')`이되 powershell의 UTF-8 앞말(`[Console]::OutputEncoding=…;`)은 뗀다.

- [ ] **Step 1: Write the failing tests** (가짜 exec는 부른 인수를 모음, 가짜 log는 배열에 push)
  - `guardExec`: `taskkill /PID 123 /T /F` → 가짜 exec가 불리고, 기록 하나 `{ by: 'haru', command: 'taskkill /PID 123 /T /F', class: 'ask', result: 'ok', code: 0 }`.
  - `runPowerShell(guarded, 'Remove-Item x')` → 가짜 exec가 **안** 불리고, 결과 `code: 126`, 기록 `result: 'blocked'`, `command`에 UTF-8 앞말이 없음.
  - `runPowerShell(guarded, 'Get-NetTCPConnection -LocalPort 3000')` → 실행되고 기록 없음.
  - exit code 1인 `ask` 명령 → `result: 'fail'`, `code: 1`.
  - 기록이 던져도(`record`가 `throw`) `ask` 명령은 실행되고 결과가 그대로 돌아온다(Review Focus 4).
  - `guardSpawner`: `npm run dev`, cwd `C:\p` → 가짜 spawner가 불리고 기록 `{ command: 'npm run dev', cwd: 'C:\\p', class: 'ask', result: 'ok' }`. `Remove-Item x` → 던지고 spawner 안 불림.

- [ ] **Step 2: Run to verify it fails** — `npx vitest run tests/safety/guard.test.ts`, FAIL.

- [ ] **Step 3: Implement `guardExec`, `guardSpawner`** — 기록 호출은 `try/catch`로 감싸 실패 시 `console.warn('[haru] action log', e)`만.

- [ ] **Step 4: Wire in `index.ts`** — `const actionLog = new ActionLog(path.join(app.getPath('userData'), 'actions.jsonl'))`, `const exec = guardExec(realExec, actionLog, 'haru')`, `const spawner = guardSpawner(realSpawner, actionLog, 'haru')`를 `DevServerManager`·`TaskRunner`에 넘긴다. `exec`를 쓰는 다른 곳은 그대로 이 `exec`를 받는다(조회는 기록되지 않으므로 바꿀 필요 없음).

- [ ] **Step 5: Run all tests** — `npx vitest run`, 전부 PASS(기존 도구 테스트는 가짜 exec를 직접 받으므로 영향 없음).

- [ ] **Step 6: Commit** — `feat(safety): guard Haru's exec and spawner — block, and log what changes things`

### Task 4: 휴지통·안전 모드 설정·트레이

**Files:**
- Create: `app/src/main/safety/recycle.ts`
- Modify: `app/src/main/store/jsonStore.ts` (`Config`, `DEFAULT_CONFIG`), `app/src/main/index.ts` (트레이 메뉴 667행 근처)
- Test: `app/tests/safety/recycle.test.ts`, `app/tests/store/jsonStore.test.ts`

**Interfaces:**
- Consumes: `ActionLog` (Task 2).
- Produces:
  - `export async function recycle(trash: (p: string) => Promise<void>, paths: string[], log: Recorder, by: 'haru' | 'agent'): Promise<{ done: string[]; failed: { path: string; error: string }[] }>` — 하나씩 `trash`, 실패해도 나머지 계속. 각각 `command: 'recycle <path>'`, `class: 'ask'`, `ok`/`fail`로 기록. (이 계획에서는 부르는 곳이 없다. 3번 파일·5번 맡기는 일 계획이 쓴다. `index.ts`에서는 `shell.trashItem`을 넘긴다.)
  - `Config.safeMode: boolean`, 기본 `true`.

- [ ] **Step 1: Write the failing tests**
  - `recycle`: 경로 `['C:\\a.txt', 'C:\\한글 파일.txt', 'C:\\b.txt']`, 가짜 `trash`가 두 번째에서 던짐 → `done`은 첫째·셋째, `failed[0].path`는 둘째, 기록 3개(둘째는 `fail`).
  - `jsonStore.test.ts`: `safeMode` 키가 없는 config 파일을 읽으면 `safeMode === true`(Review Focus 5), 기본값 비교에 `safeMode: true` 추가.

- [ ] **Step 2: Run to verify it fails.**

- [ ] **Step 3: Implement** `recycle`, `Config.safeMode`.

- [ ] **Step 4: Tray item** — `index.ts` 트레이 템플릿의 "Claude Code 알림" 아래에 `{ label: '실행 기록 열기', click }`: 파일이 없으면 빈 파일을 만들고 `shell.openPath(actionLog.file)`.

- [ ] **Step 5: Verify** — `npx vitest run`, `npm run typecheck`, `npx electron-vite build` 모두 통과.

- [ ] **Step 6: Commit** — `feat(safety): recycle bin helper, safeMode setting, tray "실행 기록 열기"`

### Task 5: 문서

**Files:**
- Modify: `CLAUDE.md`, `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`(3.5단계 1번 줄), 이 계획의 "기록"

- [ ] **Step 1: CLAUDE.md** — "구조"에 **안전**(`safety/`) 단락: 분류(read/ask/block)와 첫 낱말 판정, 막는 것(포맷·종료·휴지통 없는 지우기), `guardExec`/`guardSpawner`가 `index.ts`에서 감싸는 것(조회는 기록 안 함), `actions.jsonl`(최근 2,000줄, 트레이 "실행 기록 열기"), `askOrRun`(새 기능의 묻는 일은 이걸로, 기존 확인 카드는 그대로), `recycle`, `config.json`의 `safeMode`. "저장소"의 `config.json` 목록에 `safeMode`.
- [ ] **Step 2: 로드맵** — 3.5단계 "1. 안전" 줄 끝에 `계획 plans/done/2026-12-06-haru-safety.md, (완료 날짜)`.
- [ ] **Step 3: Commit** — `docs: safety in CLAUDE.md and the roadmap`

## 다음 계획에 넘기는 것

- 에이전트(5번)의 명령 거르기: Claude Code 권한 훅이 `classifyCommand`로 `block`·`ask`를 거절하고, 결과에 "하지 않은 일"로 남긴다. 훅 연결은 5번 계획에서.
- `askOrRun`을 실제로 쓰는 첫 도구는 2번(즉시 명령)의 Docker 컨테이너 끄기다.

## 기록

- **구현 (2026-12-06, `feat/safety`):** Task 1~5 커밋. 테스트 1078개, 타입 검사, 빌드 통과. AI 해석은 바꾸지 않아 평가는 돌리지 않음. 띄우는 명령이 막히면 `guardSpawner`는 시작하지 못한 자식(`pid` 없음, 막힌 까닭 한 줄, 종료 126)을 돌려준다(처음엔 던졌는데, 빌드·테스트 실행기가 멈춰 리뷰에서 바꿈).
- **전체 리뷰 (2026-12-06) 뒤 고친 것:** 첫 낱말만 보던 판정이 감싼 명령을 놓침 → 따옴표 밖의 `{ } ( ) =`에서도 명령을 나눠 봄(`$null = Remove-Item x`, `% { ri $_ }`), `iex`·`Invoke-Expression`·`[IO.File]::Delete`·`Clear-RecycleBin`·`git clean` 막기, `Start-Process`는 실행 대상을 판정, 빠진 별칭(`mv`·`cp`·`ni`·`sp`·`rp`·`clc` 등). `powershell`을 `-Command` 없이 부르거나 `-Com`처럼 줄여 쓴 것도 스크립트로 보고, `-EncodedCommand`는 막음. cmd에서는 `&`마다 명령을 나눔. `format`은 드라이브가 어느 자리에 있든 막음. 따옴표 안의 `;`·`|`로는 나누지 않음. 하루 도구가 실제로 보내는 스크립트가 모두 read(포트 종료만 ask)인지 `tests/safety/realScripts.test.ts`가 지킨다.
- **미룬 작은 것:** 띄운 명령이 시작하지 못해도(`pid` 없음) 기록은 `ok`. 빌드·테스트 실행기의 명령 기록에 PowerShell UTF-8 앞말이 남을 수 있음. 에이전트(5번)에는 "모르는 명령은 묻기"(아는 읽기만 통과)로 바꾸는 것을 그 계획에서 검토.
- **PC 확인 (2026-12-06):** Claude가 `feat/safety`(AI 개선 포함)로 `npm run dev`를 띄워 확인(2026-12-06). 마이크 대신 받아쓴 글을 넣는 시험용 음성 프로세스(`HARU_VOICE_DIR`)를 쓰고, 오버레이 글은 원격 디버깅으로 읽음. 실제 도구·실제 API 키, 사용자의 `%APPDATA%\Haru` 그대로(시험 전에 memory·config·history를 백업하고 끝나고 되돌림, 시험 중 생긴 actions.jsonl은 지움). 포트 끄기의 `taskkill /PID … /T /F`(ok, code 0), 서버 켜기의 `npm run dev`와 폴더, 테스트 실행의 pytest 명령이 `actions.jsonl`에 남음. 앱 켜기(크롬)·프로젝트 열기(VS Code)·포트 확인·Claude 창·voice 테스트(153개 통과)·서버 로그가 예전처럼 동작. 테스트 실행 기록에 PowerShell UTF-8 앞말이 남는 것(미룬 작은 것)을 실제로 봄. 트레이 "실행 기록 열기"는 누르지 못함(작업표시줄 조작 권한이 따로 필요), 사용자가 한 번 눌러 보면 됨.
