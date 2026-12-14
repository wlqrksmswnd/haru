# 하루 화면 다시 만들기 (대화 판 · 진행 카드 · 캐릭터) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **시작 전에 고칠 것 (2026-12-14):** 듣는 방식이 "답마다 6초 이어 듣기"에서 "돌려보낼 때까지 계속 듣기"로 바뀌었다. Task 6의 `LISTEN_MS`와 6초 막대는 만들지 않고 `specs/2026-12-14-haru-conversation-voice-design.md` 6.8대로 바꾼다. "됐어"는 판을 닫지만 하루를 돌려보내지는 않는다(같은 문서 6.2 표). 순서는 ②-2 뒤를 추천한다. 먼저 하게 되면 "말하는 중 · ■ 멈춤" 자리만 비워 둔다.

**Goal:** 말풍선·카드·로그를 한 투명 창에 그리던 오버레이를, 캐릭터 창 + 화면 끝 대화 판 + 위쪽 진행 카드 창으로 나누고 모든 표시를 새 규칙으로 보낸다.

**Architecture:** 메인 프로세스의 `ui/` 아래 순수 모듈(배치 계산 `layout.ts`, 판 내용 `sheetModel.ts`, 카드 쌓기 `cardStack.ts`)과 이들을 묶는 조정자 `Surfaces`(창을 인터페이스로 받아 가짜 창으로 시험)가 "무엇을 어디에"를 정한다. 렌더러는 판(`sheet.html`)·카드(`cards.html`)·캐릭터(`index.html`) 세 화면이 받은 상태를 그리기만 한다. 오케스트레이터는 그대로 모든 표시의 입구이고, `present`에 "누가 시킨 것인지"(`PresentMeta`)를 더해 넘긴다.

**Tech Stack:** Electron 44(`BrowserWindow.setBackgroundMaterial`, `focusable: false`), TypeScript, electron-vite(렌더러 입력 셋), vitest(node 환경, DOM 없음).

**Spec:** `docs/superpowers/specs/2026-12-10-haru-ui-design.md` (이 계획은 3.6단계 ③ "대화 창" 몫: 5.1~5.6, 5.6.1, 5.6.2, 5.9). 5.7 설정 창·5.8 트레이는 5단계 계획에서 따로 한다.

**브랜치:** `main`에서 `feat/ui-surfaces`를 만들어 일한다. 끝나면 사용자 PC 확인 뒤 사용자가 합친다.

**실행 방식 (추천):** 서브에이전트 방식(superpowers:subagent-driven-development). Task 3~6의 모듈이 서로의 이름·타입에 기대므로 태스크마다 새 리뷰어가 확인하고 넘어가는 쪽이 실수를 일찍 잡는다. 실행은 아직 정하지 않았다(2026-12-10).

## Global Constraints

- Windows 11 전용. OS 호출은 주입 가능한 `Exec`/`Spawner`/`DesktopHost`를 거친다. 단위 테스트는 Electron·PowerShell을 부르지 않는다.
- 화면에 띄우는 것은 모두 `orchestrator.notify()`/`notifyWhenFree()`(이번에 더하는 `orchestrator.progress()` 포함)를 거친다. `deps.present`를 다른 곳에서 부르지 않는다.
- 캐릭터·판·카드 창은 `focusable: false`, `showInactive()`. 마우스가 올라간 영역만 `setIgnoreMouseEvents(false)`. 설정 창은 이 계획에 없다.
- 판 너비 **380px**, 글자 기본 **14px**(config `sheetFontSize`, 12~20), 판 높이는 글만큼 자라 작업 영역 높이에서 멈춤, 읽는 동안 줄지 않음.
- 판·카드는 캐릭터가 있는 그 화면, 캐릭터 가까운 쪽 끝(캐릭터 중심이 작업 영역 가운데보다 왼쪽이면 왼쪽).
- 판 비우기: 마지막 항목에서 **10분**(`SESSION_MS = 600_000`, 3.6단계 세션과 같음), "새 대화".
- 짧은 결과 카드 **4초**(config `resultCardSeconds` 기본 4, 3~30), 확인 **30초**(`CONFIRM_TTL_MS`), 알림은 `holdMs` 또는 10초, 진행은 끝날 때까지. 카드는 최대 **5장** + "그 밖 N개".
- 모양 B: 바탕 `rgb(32 28 34 / 0.82)`(유리) 또는 `rgb(32 28 34 / 0.94)`(단색 대체), 글 `#efe6ea`, 보조 `#b9a4ae`, 강조 `#f6a5c4`, 테두리 흰색 8%. 글꼴 'Malgun Gothic', 'Segoe UI', 코드 Consolas.
- 움직임: 판 0.15초 미끄러짐, `prefers-reduced-motion`이면 없음.
- 답 서식은 문단·목록·굵게·인라인 코드·코드 블록·링크만. HTML을 그대로 넣지 않는다(`innerHTML` 금지, `textContent`로만). 링크는 `http:`/`https:`만.
- 개인정보: 판·카드의 글은 어디에도 저장하지 않는다(실행 기록은 지금처럼 종류만).
- 커밋 메시지는 영어 conventional(`feat(ui): …`), 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: `npm test`, `npm run typecheck`, `npx electron-vite build` (`app/`에서). `npm run lint`는 기준이 아니다.

## Review Focus

1. **확인 카드가 판에 떠 있는 동안 판이 닫힘** → 확인은 사라지지 않고 위쪽 카드로 옮겨 남은 시간만큼 남아야 한다. (Task 6 테스트 `moves a waiting confirm to the stack when the sheet closes`)
2. **판 버튼을 누른 순간 앞 창이 하루로 바뀜**(로드맵 4단계 `[추가] 캐릭터를 누르면 포커스가 하루로`) → 하루 자신의 pid로 바뀐 것은 판을 닫지 않아야 한다. (Task 6 `ignores Haru's own windows in front`)
3. **숨긴 동안 알림이 와서 판·카드만 뜸** → 다 닫히면 아무것도 보이지 않아야 하고, 캐릭터가 같이 나타나면 안 된다. (Task 6 `keeps the character hidden while hidden`)
4. **답 글 속 `[x](javascript:…)`·`<img onerror>`** → 그대로 글자로 보이고 실행되거나 링크가 되면 안 된다. (Task 7 `never turns a non-web link into a link`, `keeps html as text`)
5. **캐릭터를 다른 화면으로 끌어 놓았는데 판이 예전 화면에 남음** → 놓은 화면 끝에 다시 열려야 한다. (Task 6 `reopens on the new screen after a drag`)

---

## 파일 구조

| 파일 | 할 일 |
|---|---|
| `app/src/main/commands/types.ts` (고침) | `Presentation`에 `progress`, `ActionId`에 `agentCancel`, `PresentMeta` |
| `app/src/main/orchestrator.ts` (고침) | `deps.present(p, meta)`, `progress()`, 확인 없을 때 "됐어" → 판 닫기, ui 말 처리 |
| `app/src/main/store/config.ts`(지금 Config가 있는 파일) (고침) | `sheetFontSize`, `resultCardSeconds`, `sheetGlass` |
| `app/src/main/ui/layout.ts` (새) | 판·카드 자리, 캐릭터 비켜 서기, 어느 쪽 |
| `app/src/main/ui/sheetModel.ts` (새) | 판 항목, 판으로 갈지, 세션 비우기, 복사할 글 |
| `app/src/main/ui/cardStack.ts` (새) | 카드 종류·순서·시간·5장 |
| `app/src/main/ui/surfaces.ts` (새) | 위 셋을 묶어 창에 보내는 조정자 |
| `app/src/main/ui/surfaceWindows.ts` (새) | 판·카드 `BrowserWindow` 만들기(Electron, 시험 없음) |
| `app/src/main/overlay.ts`, `overlayWindow.ts` (고침) | 캐릭터 창으로 줄이기, 비켜 서기 |
| `app/src/main/index.ts` (고침) | 연결: present → Surfaces, 앞 창 감시, 전체 화면, 하루 창 목록 |
| `app/src/main/agent/agentService.ts` (고침) | 맡긴 일 진행 카드·취소 |
| `app/src/main/commands/matcher.ts` (고침) | `ui` 말("글자 크게", "새 대화", "복사해 줘", "코드 복사해 줘") |
| `app/src/main/game/detect.ts` (고침) | `isFullscreen` 내보내기 |
| `app/src/preload/index.ts`, `index.d.ts` (고침) | 판·카드 채널 |
| `app/src/renderer/ui/markdown.ts` (새) | 답 글 → 블록(순수) |
| `app/src/renderer/ui/render.ts` (새) | 블록 → DOM(`textContent`만) |
| `app/src/renderer/ui/theme.css` (새) | B 모양 공통 |
| `app/src/renderer/sheet.html`, `sheet.ts` (새) | 판 그리기 |
| `app/src/renderer/cards.html`, `cards.ts` (새) | 카드 그리기 |
| `app/src/renderer/main.ts`, `index.html`, `overlay.css` (고침) | 캐릭터와 받아 적는 글만 남김 |
| `app/electron.vite.config.ts` (고침) | 렌더러 입력에 `sheet`, `cards` |
| `docs/architecture/overlay.md` (고침), `docs/roadmap.md` (고침) | 구조 문서, PC 확인 `[추가]` |

---

### Task 1: 유리·휠·속도 시험 (버리는 시험, PC 확인)

설계 5.6·7절의 첫 일. 이 결과로 `sheetGlass` 기본값을 정한다. 코드는 커밋하지 않는다(시험 파일은 지움).

**Files:**
- Create (커밋 안 함): `app/scripts/glass-spike.cjs`
- Modify: `docs/roadmap.md` (결과 한 줄)

- [ ] **Step 1: 시험 창 스크립트 작성**

`npx electron app/scripts/glass-spike.cjs`로 뜨는 창 하나: 380×500, 화면 오른쪽 아래, `frame: false`, `focusable: false`, `alwaysOnTop: true`, `skipTaskbar: true`, `backgroundMaterial: 'acrylic'`(생성 뒤 `win.setBackgroundMaterial('acrylic')`도 한 번), `showInactive()`. 안의 HTML은 바탕 `rgb(32 28 34 / 0.6)`에 긴 글(스크롤 생김) 200줄, `body` 높이 100%, `overflow:auto`. 2초 뒤 `console.log`로 `win.isFocused()`.

- [ ] **Step 2: 확인 (사용자 또는 Claude의 화면 캡처)**

확인할 것과 통과 기준:
1. 다른 창(VS Code)을 눌러 앞에 둔 상태에서도 창 뒤가 흐리게 비치는가 → 비치면 `acrylic`, 단색이면 `solid`.
2. 다른 창이 앞인 채로 시험 창 위에서 마우스 휠을 굴리면 글이 스크롤되는가.
3. `focusable: false`인데 창 안을 눌렀을 때 앞 창이 바뀌는가(작업 표시줄의 앞 창 표시로).

- [ ] **Step 3: 결과 적기**

`docs/roadmap.md` 3.6단계 아래에 `[추가] 화면 시험 결과 (날짜)`: 1·2·3의 결과와 고른 `sheetGlass` 기본값. 휠이 안 되면 Task 8 Step 4의 "휠 대체"(판 위·아래 끝에 마우스를 올리면 천천히 스크롤)를 한다고 적는다. 시험 파일은 지운다.

- [ ] **Step 4: Commit**

```bash
git add docs/roadmap.md
git commit -m "docs(roadmap): record glass, wheel and focus spike results"
```

---

### Task 2: 표시의 출처와 진행 카드 (types, config, orchestrator)

**Files:**
- Modify: `app/src/main/commands/types.ts`, `app/src/main/orchestrator.ts`, Config가 정의된 store 파일(`characterOpacity`가 있는 곳)
- Test: `app/tests/orchestrator.test.ts`, `app/tests/commands/types.test.ts`

**Interfaces:**
- Produces:
  - `Presentation`에 `| { kind: 'progress'; id: string; title: string; detail?: string; cancel?: ActionId; done?: boolean }`
  - `ActionId`에 `'agentCancel'` (`isActionId`도)
  - `export type PresentMeta = { from: 'reply' | 'notice'; priority?: boolean }` (types.ts)
  - Orchestrator `Deps.present: (p: Presentation, meta: PresentMeta) => void`
  - `Orchestrator.progress(p: Extract<Presentation, { kind: 'progress' }>): void` — 대기 확인을 버리지 않고 `present(p, { from: 'notice' })`
  - `Deps.ui?: { closeSheet(): boolean; newChat(): void; font(step: 1 | -1): number; copy(which: 'answer' | 'code'): string | null }` (Task 11이 씀)
  - Config: `sheetFontSize: number`(14), `resultCardSeconds: number`(4), `sheetGlass: 'acrylic' | 'solid'`(Task 1 결과, 모르면 `'acrylic'`)

- [ ] **Step 1: 실패하는 테스트 쓰기** (`tests/orchestrator.test.ts`, 기존 가짜 deps 도우미에 `present`가 meta를 받도록)

```ts
it('marks a reply and a notice', async () => {
  const { orch, presented } = make()
  orch.notify({ kind: 'bubble', text: 'a' })
  orch.notifyWhenFree({ kind: 'bubble', text: 'b' }, { priority: true })
  expect(presented.map((x) => x.meta)).toEqual([{ from: 'reply' }, { from: 'notice', priority: true }])
})
it('keeps the meta of a deferred notice', async () => {
  // 확인 카드를 띄운 뒤 notifyWhenFree → 30초 뒤 흘러나온 것의 meta가 notice
})
it('shows progress without dropping the waiting confirm', async () => {
  // 확인 카드 → orch.progress({kind:'progress', id:'agent', title:'t'}) → "응"이 여전히 그 확인을 실행
})
```
`tests/commands/types.test.ts`: `expect(isActionId('agentCancel')).toBe(true)`.

- [ ] **Step 2: 실행해서 실패 확인** — `npx vitest run tests/orchestrator.test.ts tests/commands/types.test.ts` → FAIL(meta 없음, progress 없음).

- [ ] **Step 3: 구현**

`notify(p)`는 내부 `emit(p, { from: 'reply' })`, `notifyWhenFree`는 바로 보일 때 `emit(p, { from: 'notice', priority })`, 미뤘다가 `flushDeferred`에서 보일 때도 저장해 둔 meta로. 기존 "대기 확인 버리기" 규칙은 `emit` 안 그대로(진행 카드만 예외). `handleAction('agentCancel')` → `deps.agent?.cancel()` 결과를 notify. Config 기본값 셋과 범위 고정 함수 `clampFontPx(v) → 12..20`, `clampCardSeconds(v) → 3..30`(store 파일, 기존 `clampOpacity` 옆).

- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `npm run typecheck`(index.ts의 `present`가 아직 meta를 안 받아도 타입상 되도록 `present`를 `(p, _meta) =>`로 맞춤).

- [ ] **Step 5: Commit** — `feat(ui): tag presentations as reply or notice and add progress cards`

---

### Task 3: 자리 계산 (`ui/layout.ts`)와 캐릭터 창 줄이기

**Files:**
- Create: `app/src/main/ui/layout.ts`
- Modify: `app/src/main/overlay.ts` (WIDTH 700→420, HEIGHT 440→320), `app/src/main/overlayWindow.ts`
- Test: `app/tests/ui/layout.test.ts`, `app/tests/overlay.test.ts`(상수 바뀐 기대값)

**Interfaces:**
- Consumes: `Rect`, `Point` (overlay.ts)
- Produces (layout.ts):
  - `export const SHEET_WIDTH = 380`, `CARDS_WIDTH = 320`, `EDGE = 12`, `SHEET_MIN_H = 120`
  - `export type Edge = 'left' | 'right'`
  - `edgeFor(character: Point, size: number, work: Rect): Edge`
  - `sheetRect(work: Rect, edge: Edge, contentH: number): Rect` — 아래쪽 `work.y + work.height - EDGE`에 붙음, 높이 `clamp(contentH, SHEET_MIN_H, work.height - 2*EDGE)`
  - `cardsRect(work: Rect, edge: Edge, sheetOpen: boolean): Rect` — 위 `work.y + EDGE`, 높이 `Math.round(work.height / 2)`, 판이 열리면 판 바깥쪽으로 `SHEET_WIDTH + EDGE` 더 들어감
  - `asideOf(character: Point, size: number, sheet: Rect, edge: Edge): Point | null` — 캐릭터가 판과 겹치면 판 바깥쪽 옆(`EDGE` 띄움)으로 옮긴 자리, 안 겹치면 null
  - `OverlayMover.aside(p: Point | null): void` — 저장하지 않는 임시 이동(null이면 원래 자리)

- [ ] **Step 1: 실패하는 테스트** (`tests/ui/layout.test.ts`)

```ts
const work = { x: 0, y: 0, width: 1920, height: 1040 }
it('picks the near edge', () => {
  expect(edgeFor({ x: 1700, y: 880 }, 140, work)).toBe('right')
  expect(edgeFor({ x: 100, y: 880 }, 140, work)).toBe('left')
})
it('grows the sheet from the bottom and stops at the work area', () => {
  expect(sheetRect(work, 'right', 200)).toEqual({ x: 1920 - 12 - 380, y: 1040 - 12 - 200, width: 380, height: 200 })
  expect(sheetRect(work, 'right', 5000).height).toBe(1040 - 24)
  expect(sheetRect(work, 'left', 50)).toEqual({ x: 12, y: 1040 - 12 - 120, width: 380, height: 120 })
})
it('puts the cards at the top, outside an open sheet', () => {
  expect(cardsRect(work, 'right', false)).toEqual({ x: 1920 - 12 - 320, y: 12, width: 320, height: 520 })
  expect(cardsRect(work, 'right', true).x).toBe(1920 - 12 - 380 - 12 - 320)
})
it('moves the character beside the sheet', () => {
  const s = sheetRect(work, 'right', 600)
  expect(asideOf({ x: 1760, y: 880 }, 140, s, 'right')).toEqual({ x: s.x - 12 - 140, y: 880 })
  expect(asideOf({ x: 900, y: 100 }, 140, s, 'right')).toBeNull()
})
it('works on a second screen', () => {
  const w2 = { x: 1920, y: 0, width: 2560, height: 1400 }
  expect(sheetRect(w2, 'right', 300).x).toBe(1920 + 2560 - 12 - 380)
})
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ui/layout.test.ts` → FAIL(모듈 없음).

- [ ] **Step 3: 구현** — 위 함수들. `overlay.ts` WIDTH/HEIGHT 바꾸고(받아 적는 글 한 줄 너비 ~400px, 캐릭터 최대 240px + 글 한 줄) `tests/overlay.test.ts` 기대값을 새 상수로. `OverlayMover.aside`는 지금 자리를 기억하고 `win.setBounds`만(저장 콜백 안 부름).

- [ ] **Step 4: 통과 확인** — `npx vitest run tests/ui/layout.test.ts tests/overlay.test.ts` → PASS.

- [ ] **Step 5: Commit** — `feat(ui): add sheet and card placement and shrink the character window`

---

### Task 4: 판 내용 (`ui/sheetModel.ts`)

**Files:**
- Create: `app/src/main/ui/sheetModel.ts`
- Test: `app/tests/ui/sheetModel.test.ts`

**Interfaces:**
- Consumes: `Presentation`, `CONFIRM_TTL_MS` (types.ts)
- Produces:
  - `export const SESSION_MS = 600_000`, `SHORT_MAX = 44`(카드 두 줄에 드는 글자 수)
  - `type CardP = Extract<Presentation, { kind: 'card' }>`, `type LogP = Extract<Presentation, { kind: 'log' }>`
  - `export type SheetItem = { id: number; at: number } & ({ type: 'me'; text: string } | { type: 'line'; text: string } | { type: 'answer'; text: string } | { type: 'card'; card: CardP; waiting: boolean } | { type: 'log'; log: LogP })`
  - `isConfirm(p: Presentation): p is CardP` — 버튼에 `'yes'`가 있는 카드
  - `isSheetWorthy(p: Presentation): boolean`
  - `class SheetModel { constructor(now: () => number); me(text: string): void; add(p: Presentation): void; items(): readonly SheetItem[]; clear(): void; clearIfStale(): boolean; resolveWaiting(): void; takeWaiting(): { card: CardP; leftMs: number }[]; copyText(which: 'answer' | 'code'): string | null }`

- [ ] **Step 1: 실패하는 테스트**

```ts
it('sends long, multi-line, choice and log presentations to the sheet', () => {
  expect(isSheetWorthy({ kind: 'bubble', text: '크롬을 열었어요' })).toBe(false)
  expect(isSheetWorthy({ kind: 'bubble', text: 'x'.repeat(45) })).toBe(true)
  expect(isSheetWorthy({ kind: 'bubble', text: '한 줄\n두 줄' })).toBe(true)
  expect(isSheetWorthy({ kind: 'card', title: '파일', rows: [], actions: [{ id: 'pick:0', label: '1' }] })).toBe(true)
  expect(isSheetWorthy({ kind: 'card', title: '포트 끌까요?', rows: [{ label: '', value: '3000' }], actions: [{ id: 'yes', label: '끄기' }, { id: 'no', label: '아니' }] })).toBe(false)
  expect(isSheetWorthy({ kind: 'card', title: 't', rows: [1, 2, 3].map((n) => ({ label: '', value: String(n) })) })).toBe(true)
  expect(isSheetWorthy({ kind: 'log', title: 'dev', lines: [], running: true })).toBe(true)
  expect(isSheetWorthy({ kind: 'progress', id: 'a', title: 't' })).toBe(false)
})
it('adds a short bubble as a line and a long one as an answer', () => { /* add → items()[0].type */ })
it('replaces a log with the same title instead of adding another', () => {})
it('clears after ten quiet minutes', () => {
  // now=0 add; now=600_000 → clearIfStale() true, items() []; now=599_999 → false
})
it('marks a confirm as waiting and hands it over with the time left', () => {
  // now=0 add(confirm) → waiting true; now=10_000 takeWaiting() → [{card, leftMs: 20_000}], 그 뒤 waiting false
})
it('resolves waiting cards when something else is shown', () => {})
it('copies the last answer and the last code block', () => {
  // add bubble '설치는\n```\nnpm i\n```\n끝' → copyText('code') === 'npm i', copyText('answer') === 전체 글
  // 답이 없으면 null
})
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ui/sheetModel.test.ts` → FAIL.

- [ ] **Step 3: 구현** — 위 규칙(`SHORT_MAX` 초과, `\n` 포함, `pick:`/`open:`/`reveal:` 버튼, 행 3개 이상 또는 값 하나가 `SHORT_MAX` 초과, `log`). `add`: bubble → 짧으면 `line` 길면 `answer`(글 그대로, 마크다운으로 그려짐), card → `card`(확인이면 `waiting: true`), log → 같은 제목 교체. 코드 블록은 마지막 ```` ``` ```` 짝 사이.

- [ ] **Step 4: 통과 확인** → PASS.

- [ ] **Step 5: Commit** — `feat(ui): add the sheet model`

---

### Task 5: 카드 쌓기 (`ui/cardStack.ts`)

**Files:**
- Create: `app/src/main/ui/cardStack.ts`
- Test: `app/tests/ui/cardStack.test.ts`

**Interfaces:**
- Consumes: `Presentation`, `ActionId`, `CONFIRM_TTL_MS`, `CardP` (Task 4)
- Produces:
  - `export const NOTICE_MS = 10_000`, `MAX_CARDS = 5`
  - `export type StackCard = { n: number; kind: 'confirm' | 'progress' | 'notice' | 'result' | 'collapsed'; title: string; detail?: string; heard?: string; actions: { id: ActionId | \`expand:${number}\` | \`dismiss:${number}\`; label: string }[]; expiresAt: number | null }`
  - `class CardStack { constructor(now: () => number, resultMs: () => number); confirm(card: CardP, leftMs: number, heard?: string): void; progress(p: Extract<Presentation, { kind: 'progress' }>): void; notice(p: Presentation): void; result(p: Presentation, heard?: string): void; collapsed(title: string, full: Presentation): number; full(n: number): Presentation | null; remove(n: number): void; dropConfirms(): void; hover(on: boolean): void; expire(): boolean; view(): { cards: StackCard[]; more: number } }`

- [ ] **Step 1: 실패하는 테스트**

```ts
it('orders confirm, progress, notices, results', () => {
  // result, notice, progress, confirm 순으로 넣어도 view().cards.map(k=>k.kind) = ['confirm','progress','notice','result']
})
it('shows five and counts the rest', () => { /* notice 7개 → cards.length 5, more 2 */ })
it('updates a progress card by id and removes it when done', () => {
  // progress {id:'agent', title:'a'} 다음 {id:'agent', title:'b'} → 한 장, title 'b'; done:true → 없음
})
it('expires results after the result time, notices after holdMs or ten seconds, confirms after their time left', () => {
  // resultMs=4000: now 3999 남음, 4000 사라짐. notice holdMs 600_000 유지. confirm leftMs 20_000.
})
it('never expires progress or collapsed cards', () => {})
it('pauses while hovered', () => {
  // result at 0, hover(true) at 1000, now 9000 hover(false) → expiresAt 12000
})
it('keeps the full presentation behind a collapsed card', () => {
  // const n = collapsed('✓ 스크린샷 정리 끝났어요', p) → full(n) === p, actions에 `expand:${n}`
})
it('adds cancel to a progress card that has one', () => { /* cancel:'agentCancel' → actions [{id:'agentCancel', label:'취소'}] */ })
it('drops confirm cards', () => {})
```

- [ ] **Step 2: 실패 확인** → FAIL.

- [ ] **Step 3: 구현** — 카드 글: bubble → title=text; card → title=card.title, detail=첫 행 값(있으면), actions=card.actions(확인), 알림의 `onClick`이 있는 bubble은 `actions: [{ id: onClick, label: '보기' }]`. 모든 카드에 버튼이 없으면 카드를 누르면 `dismiss:n`.

- [ ] **Step 4: 통과 확인** → PASS.

- [ ] **Step 5: Commit** — `feat(ui): add the card stack`

---

### Task 6: 조정자 (`ui/surfaces.ts`)

**Files:**
- Create: `app/src/main/ui/surfaces.ts`
- Test: `app/tests/ui/surfaces.test.ts`

**Interfaces:**
- Consumes: Task 2 `PresentMeta`, Task 3 layout 함수, Task 4 `SheetModel`/`isSheetWorthy`/`isConfirm`, Task 5 `CardStack`, `Heard`(`voice/heard.ts`), `HaruState`
- Produces:
  - `export type SurfaceWindow = { show(): void; hide(): void; visible(): boolean; send(channel: string, payload: unknown): void; setBounds(r: Rect): void }`
  - `export type SheetView = { items: readonly SheetItem[]; pinned: boolean; working: boolean; canStop: boolean; listeningUntil: number | null; fontPx: number }`
  - `export type CardsView = { cards: StackCard[]; more: number }`
  - 채널: 판 `'haru:sheet'`(SheetView), 카드 `'haru:cards'`(CardsView)
  - `export type SurfacesDeps = { sheet: SurfaceWindow; cards: SurfaceWindow; character: { show(): void; hide(): void; aside(p: Point | null): void; pos(): Point; size(): number }; work: () => Rect; now: () => number; fontPx: () => number; resultMs: () => number; stop?: () => void }`
  - `class Surfaces { constructor(d: SurfacesDeps); present(p: Presentation, meta: PresentMeta): void; heard(h: Heard | null): void; state(s: HaruState): void; foreground(pid: number, own: readonly number[]): void; fullscreen(on: boolean): void; setHidden(on: boolean): void; dragStart(): void; dragEnd(): void; pin(on: boolean): void; closeSheet(): boolean; openSheet(): void; newChat(): void; sheetHeight(px: number): void; expand(n: number): void; dismiss(n: number): void; cardsHover(on: boolean): void; tick(): void; copyText(which: 'answer' | 'code'): string | null; refresh(): void }`
  - `export const LISTEN_MS = 6_000` (이어 듣기 표시)

규칙(설계 5.2~5.5를 그대로 코드로):
- `present(p, meta)`:
  - `progress` → 카드.
  - `meta.from === 'reply'`: 먼저 `sheet.resolveWaiting()`·`stack.dropConfirms()`(오케스트레이터가 대기 확인을 버린 것과 맞춤, 단 `p`가 확인 카드 자신이면 그대로). 그다음 판이 열려 있으면 판에 `add`(받아 적은 말이 있으면 `me` 먼저). 판이 닫혀 있으면: `isSheetWorthy(p)`면 판을 열고(`clearIfStale` 먼저) `me` + `add`; 확인 카드면 카드 `confirm(p, CONFIRM_TTL_MS, heard)`; 아니면 카드 `result(p, heard)`.
  - `meta.from === 'notice'`: 전체 화면이고 `!meta.priority`면 모아 두고(`fullscreen(false)` 때 차례로 다시 `present`) 끝. `isSheetWorthy(p)`면 카드 `collapsed(제목, p)`(제목: card는 title, bubble은 앞 `SHORT_MAX`자 + "…"), 확인 카드면 `confirm`, 아니면 `notice`.
- `heard(h)`: `h.final`이면 다음 reply에 붙일 글로 기억(한 번 쓰면 지움). `null`이면 지움.
- `closeSheet()`: 열려 있지 않으면 false. `takeWaiting()`을 카드 `confirm(card, leftMs)`로 옮기고, 판 숨김, `pinned=false`, `character.aside(null)`, true.
- `foreground(pid, own)`: 판이 열려 있고, 고정 아님, `working` 아님, `own`에 pid 없음 → `closeSheet()`.
- `state(s)`: `working = s === 'working'`; `s === 'listening'`이고 판이 열려 있으면 `listeningUntil = now + LISTEN_MS`, 아니면 null.
- `setHidden(on)`: 숨김이면 캐릭터 `hide()`; 판·카드는 내용이 있을 때만 보이고, 숨김 동안 캐릭터는 다시 보이지 않음. 숨김 해제면 캐릭터 `show()`.
- `dragStart()`: 판·카드 창 `hide()`(상태는 유지). `dragEnd()`: 새 `work()`·`edgeFor`로 자리 다시 잡고, 열려 있던 것을 다시 `show()`.
- `sheetHeight(px)`: 판이 열린 동안 커지기만 함(지금 높이보다 작으면 무시), `sheetRect`로 `setBounds`, 캐릭터 `aside`.
- `openSheet()`(캐릭터 누름): `clearIfStale()` 뒤 열기(비어 있으면 열지 않음).
- `expand(n)`: `stack.full(n)`을 판에 `add`하고 판 열기, 카드 `remove(n)`.
- 창 보이기: 판은 열림 상태일 때만, 카드 창은 `view().cards.length > 0`일 때만 `show()`. 바뀔 때마다 `send`.

- [ ] **Step 1: 실패하는 테스트** (가짜 창: `{ shown: boolean, sent: [channel, payload][], bounds }`, `now` 조절)

```ts
it('opens the sheet for a long reply with what was heard', () => {
  s.heard({ text: '포트 3000 누가 써?', final: true })
  s.present({ kind: 'bubble', text: 'x'.repeat(60) }, { from: 'reply' })
  expect(sheet.shown).toBe(true)
  expect(lastSheet().items.map((i) => i.type)).toEqual(['me', 'answer'])
})
it('shows a short reply as a result card with what was heard', () => {
  s.heard({ text: '크롬 켜줘', final: true })
  s.present({ kind: 'bubble', text: '크롬을 열었어요' }, { from: 'reply' })
  expect(sheet.shown).toBe(false)
  expect(lastCards().cards[0]).toMatchObject({ kind: 'result', title: '크롬을 열었어요', heard: '크롬 켜줘' })
})
it('adds a short reply as a line while the sheet is open', () => {})
it('collapses a long notice into a card and opens it on expand', () => {
  s.present(longCard, { from: 'notice' })
  const c = lastCards().cards[0]
  expect(c.kind).toBe('collapsed')
  s.expand(c.n)
  expect(sheet.shown).toBe(true)
  expect(lastCards().cards).toHaveLength(0)
})
it('moves a waiting confirm to the stack when the sheet closes', () => {
  // 판 열림(긴 답) → reply 확인 카드(판 안 waiting) → now += 10_000 → foreground(999, [1]) → 카드 confirm, expiresAt === now + 20_000
})
it('ignores Haru\'s own windows in front', () => { /* foreground(1, [1]) → 판 그대로 */ })
it('does not close on foreground changes while pinned or working', () => {})
it('closes on a foreground change otherwise and unpins', () => {})
it('keeps the character hidden while hidden', () => {
  // setHidden(true) → present(notice) → cards.shown true, character.hidden 유지; 카드 만료 tick → cards.shown false, character 여전히 숨김
})
it('holds back plain notices during full screen but not priority ones or replies', () => {
  // fullscreen(true) → notice bubble → 카드 없음; notice priority → 카드; reply → 카드; fullscreen(false) → 미뤘던 notice 나타남
})
it('reopens on the new screen after a drag', () => {
  // 판 열림 → dragStart: sheet.shown false → character.pos를 다른 화면으로, work()가 그 화면 → dragEnd: sheet.shown true, bounds.x가 새 화면 안
})
it('only grows the sheet while it is open', () => { /* sheetHeight 300 → 200 무시 → 닫고 다시 열면 200 허용 */ })
it('shows the listening bar only with the sheet open', () => {})
it('clears a stale conversation when the sheet opens again', () => {})
it('sends the font size and pin state with the sheet', () => {})
```

- [ ] **Step 2: 실패 확인** → FAIL.

- [ ] **Step 3: 구현** — 위 규칙. `tick()`은 `stack.expire()`가 바뀌었으면 다시 보냄(1초마다 index.ts가 부름).

- [ ] **Step 4: 통과 확인** — `npx vitest run tests/ui` → PASS.

- [ ] **Step 5: Commit** — `feat(ui): route presentations to the sheet and the card stack`

---

### Task 7: 답 서식 (`renderer/ui/markdown.ts`, `render.ts`)

**Files:**
- Create: `app/src/renderer/ui/markdown.ts`, `app/src/renderer/ui/render.ts`
- Test: `app/tests/renderer/markdown.test.ts`

**Interfaces:**
- Produces:
  - `export type Inline = { t: 'text' | 'bold' | 'code'; s: string } | { t: 'link'; s: string; href: string }`
  - `export type Block = { t: 'p'; inl: Inline[] } | { t: 'ul' | 'ol'; items: Inline[][] } | { t: 'code'; s: string }`
  - `parseMarkdown(src: string): Block[]`
  - `safeHref(href: string): string | null` — `http:`/`https:` URL이면 그대로, 아니면 null
  - `renderBlocks(blocks: Block[], onCopy: (s: string) => void, onLink: (href: string) => void): HTMLElement` (render.ts, `document.createElement`·`textContent`만; 코드 블록마다 "복사" 버튼)

- [ ] **Step 1: 실패하는 테스트**

```ts
it('reads paragraphs, lists, bold, inline code and code blocks', () => {
  expect(parseMarkdown('세 개예요.\n\n1. **카멜** 2만\n2. 이케아\n\n```\nnpm i\n```')).toEqual([
    { t: 'p', inl: [{ t: 'text', s: '세 개예요.' }] },
    { t: 'ol', items: [[{ t: 'bold', s: '카멜' }, { t: 'text', s: ' 2만' }], [{ t: 'text', s: '이케아' }]] },
    { t: 'code', s: 'npm i' }
  ])
  expect(parseMarkdown('- a\n- `b`')).toEqual([{ t: 'ul', items: [[{ t: 'text', s: 'a' }], [{ t: 'code', s: 'b' }]] }])
})
it('makes web links', () => {
  expect(parseMarkdown('[문서](https://a.b/c)')[0]).toEqual({ t: 'p', inl: [{ t: 'link', s: '문서', href: 'https://a.b/c' }] })
})
it('never turns a non-web link into a link', () => {
  expect(parseMarkdown('[x](javascript:alert(1))')[0]).toEqual({ t: 'p', inl: [{ t: 'text', s: '[x](javascript:alert(1))' }] })
  expect(safeHref('file:///C:/a')).toBeNull()
})
it('keeps html as text', () => {
  expect(parseMarkdown('<img src=x onerror=alert(1)>')[0]).toEqual({ t: 'p', inl: [{ t: 'text', s: '<img src=x onerror=alert(1)>' }] })
})
it('treats a table as plain lines', () => { /* '| a | b |' → p 텍스트 그대로 (표 안 그림) */ })
it('keeps an unclosed code fence as a code block to the end (streamed text)', () => {})
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/renderer/markdown.test.ts` → FAIL. (`vitest.config.ts`의 include가 `tests/**/*.test.ts`라 그대로 잡힌다.)

- [ ] **Step 3: 구현** — 줄 단위 파서(제목 `#`은 굵은 문단으로). `render.ts`는 시험하지 않지만 `innerHTML`·`insertAdjacentHTML`을 쓰지 않는다(리뷰에서 grep).

- [ ] **Step 4: 통과 확인** → PASS.

- [ ] **Step 5: Commit** — `feat(ui): add a safe markdown renderer for answers`

---

### Task 8: 판 창과 판 화면

**Files:**
- Create: `app/src/main/ui/surfaceWindows.ts`, `app/src/renderer/sheet.html`, `app/src/renderer/sheet.ts`, `app/src/renderer/ui/theme.css`
- Modify: `app/electron.vite.config.ts`(input에 `sheet`), `app/src/preload/index.ts`, `app/src/preload/index.d.ts`

**Interfaces:**
- Consumes: Task 6 `SheetView`, `'haru:sheet'`; Task 7 `parseMarkdown`, `renderBlocks`
- Produces:
  - `createSheetWindow(glass: 'acrylic' | 'solid'): BrowserWindow` — `frame: false`, `focusable: false`, `alwaysOnTop`(`'floating'`), `skipTaskbar`, `resizable: false`, `show: false`, 유리면 `backgroundMaterial: 'acrylic'`·`transparent: false`, 단색이면 `transparent: true`; 처음 크기 380×120; 로드 후 숨긴 채 대기(다시 씀)
  - `asSurface(win: BrowserWindow): SurfaceWindow` — `show = showInactive`, `send`는 로딩 중이면 `did-finish-load` 뒤
  - preload `haru.sheet = { onView(cb: (v: SheetView) => void): void; height(px: number): void; pin(on: boolean): void; close(): void; stop(): void; copy(text: string): void; openUrl(href: string): void }` (채널 `haru:sheet`, `haru:sheet:height`, `haru:sheet:pin`, `haru:sheet:close`, `haru:sheet:stop`, `haru:copy`, `haru:open-url`); 판 안 카드 버튼은 기존 `haru.action(id)`

- [ ] **Step 1: 판 화면 만들기** (`sheet.ts`)

그리는 것(설계 5.3, 시안 `2026-12-10-haru-ui-mockups/4-sheet-details.html`):
머리줄 "하루"·📌·✕ / 항목들: `me`(오른쪽 작은 말칸), `line`("✓ …" 보조색), `answer`(`renderBlocks`, 마우스 올리면 "복사"), `card`(제목·행·버튼, `waiting`이면 테두리 강조 + "\"응\"이라고 말해도 돼요"), `log`(지금 로그 패널 모양: 제목·상태·줄, `logLine.ts` 재사용) / 아래: `working`이면 "● ● ●"와 `canStop`이면 "■ 멈춤", `listeningUntil`이면 "듣고 있어요…"와 줄어드는 막대.
`--font-px`로 글자 크기. 새 항목이 오면 맨 아래로 스크롤, 사용자가 위로 올려 두었으면 따라가지 않고 "↓ 새 글". 내용 높이(`document.body.scrollHeight`)가 바뀌면 `haru.sheet.height(px)`. 마우스가 판 위면 `haru.setInteractive(true)`. 링크는 `haru.sheet.openUrl`, 복사는 `haru.sheet.copy`.
`theme.css`: Global Constraints의 색·글꼴, 판 들어오기 `transform: translateX` 0.15초, `@media (prefers-reduced-motion: reduce)`에서 없음. `body.solid`면 바탕 0.94.

- [ ] **Step 2: 휠 대체 (Task 1에서 휠이 안 됐을 때만)** — 판 위·아래 24px 띠에 마우스가 머무르면 초당 300px 스크롤.

- [ ] **Step 3: 확인** — `npm run typecheck` PASS, `npx electron-vite build` PASS(출력에 `sheet.html`).

- [ ] **Step 4: Commit** — `feat(ui): add the sheet window`

---

### Task 9: 카드 창과 카드 화면

**Files:**
- Create: `app/src/renderer/cards.html`, `app/src/renderer/cards.ts`
- Modify: `app/src/main/ui/surfaceWindows.ts`(`createCardsWindow()`: 투명, 320×520, 나머지는 판과 같음), `electron.vite.config.ts`(input `cards`), preload

**Interfaces:**
- Consumes: Task 6 `CardsView`, `'haru:cards'`
- Produces: preload `haru.cards = { onView(cb: (v: CardsView) => void): void; act(id: string): void; hover(on: boolean): void }` (채널 `haru:cards`, `haru:cards:act`, `haru:cards:hover`). `act`는 `expand:n`·`dismiss:n`이면 Surfaces로, 그 밖은 `isActionId` 확인 뒤 오케스트레이터 `handleAction`으로(main 쪽, Task 10).

- [ ] **Step 1: 카드 화면** — 카드마다 제목(굵게), 부제(`heard`가 있으면 "“…”", 아니면 `detail`), 진행이면 흐르는 막대, 버튼(첫 버튼 강조), 3줄 넘지 않게 말줄임. 위에서 아래로, 맨 아래 "그 밖 N개". 카드가 살짝 내려오며 나타남(줄인 움직임 설정 존중). 마우스가 카드 위면 `setInteractive(true)`·`haru.cards.hover(true)`. 확인 카드는 "\"응\"이라고 말해도 돼요 · N초".

- [ ] **Step 2: 확인** — typecheck·build PASS.

- [ ] **Step 3: Commit** — `feat(ui): add the card window`

---

### Task 10: 연결 (index.ts, 캐릭터 화면 정리, 앞 창·전체 화면)

**Files:**
- Modify: `app/src/main/index.ts`, `app/src/renderer/main.ts`, `app/src/renderer/index.html`, `app/src/renderer/overlay.css`, `app/src/main/game/detect.ts`
- Test: `app/tests/game/detect.test.ts`(있는 파일에 `isFullscreen`)

**Interfaces:**
- Consumes: Task 2 `present(p, meta)`, Task 6 `Surfaces`, Task 8·9 창과 채널
- Produces: `export function isFullscreen(w: WindowInfo): boolean` (detect.ts, 지금 `coversDisplay && !WORK_APPS`와 같은 판정)

- [ ] **Step 1: 실패하는 테스트** — `isFullscreen`: 모니터를 덮는 `chrome.exe`(WORK_APPS가 아님)면 true, `Code.exe`면 false, 창이 작으면 false.

- [ ] **Step 2: 실패 확인 → 구현 → 통과** (`npx vitest run tests/game`).

- [ ] **Step 3: index.ts 연결**
  - `present = (p, meta) => surfaces.present(p, meta)`; `send('haru:present')`와 렌더러의 말풍선·카드·로그를 없앤다. `haru:panels` 숨김 처리는 Surfaces `setHidden`으로 옮긴다(메뉴·트레이의 숨기기도 `surfaces.setHidden`).
  - 상태: `setState`가 캐릭터에 보내고 `surfaces.state(s)`도 부름. 받아 적는 글: `heardFor` 결과를 캐릭터에 보내고 `surfaces.heard(h)`도.
  - 캐릭터 화면(`main.ts`): 말풍선·카드·로그와 그 DOM·CSS를 지운다. 남는 것: 캐릭터, 받아 적는 글(지금 `HeardLine`, 결과가 뜨면 닫는 규칙 그대로), 우클릭, 드래그, 모양. 캐릭터를 누르면(드래그 아님) 새 채널 `haru:open-sheet` → `surfaces.openSheet()`. 드래그 시작·끝에 `surfaces.dragStart()/dragEnd()`.
  - 판·카드 IPC: 보낸 창이 그 창일 때만 받음(`e.sender` 확인). `haru:interactive`는 보낸 창(`BrowserWindow.fromWebContents`)이 하루 창이면 그 창에 적용. `haru:copy` → `clipboard.writeText`, `haru:open-url` → 지금 `openWebUrl`. `haru:sheet:stop` → `surfaces`의 `stop`(지금은 맡긴 일 취소만 있으므로 `canStop`은 false로 두고, 3.6단계 ② 뇌가 연결).
  - 앞 창 감시: 판이 열려 있는 동안만 300ms마다 `host` `{ op: 'front' }`의 `front.pid`로 `surfaces.foreground(pid, [process.pid, host.pid()])`. 판이 닫히면 멈춘다.
  - 전체 화면: 지금 5초 앞 창 샘플(게임 판정을 하는 곳)에서 `surfaces.fullscreen(isFullscreen(...))`.
  - 1초마다 `surfaces.tick()`(지금 scheduler tasks에 추가).
  - 하루 창 목록: 화면 캡처의 `ownWindows`에 판·카드 창을 더한다(설계 5.6.1). 게임 판정의 "하루 자신 제외"는 pid로 이미 되는지 확인하고 안 되면 더한다.
  - config `sheetFontSize`·`resultCardSeconds`·`sheetGlass`를 deps로.

- [ ] **Step 4: 확인** — `npm test` 전체 PASS, `npm run typecheck` PASS, `npx electron-vite build` PASS.

- [ ] **Step 5: 개발 앱 확인 (Claude, 가짜 음성)** — `npm run dev`로 띄우고 트레이·우클릭과 기존 시험 경로로 다음을 화면 캡처로 확인: 짧은 결과 카드가 오른쪽 위에 4초, 긴 답(예: 클립보드 요약처럼 긴 bubble)이 판으로 아래에서 자람, 판이 열리면 캐릭터가 비켜 섬, 다른 창을 누르면 판이 닫힘, 📌이면 안 닫힘, 숨긴 동안 카드만. 말 끝(가짜 받아쓰기 입력)에서 판·카드가 처음 보이기까지 걸린 시간을 `console.time`으로 재서 0.1초 안인지(설계 5.6.2). 결과를 Task 12의 로드맵 기록에 적는다.

- [ ] **Step 6: Commit** — `feat(ui): wire the character, sheet and card windows`

---

### Task 11: 맡긴 일 진행 카드와 말로 다루기

**Files:**
- Modify: `app/src/main/agent/agentService.ts`, `app/src/main/commands/types.ts`(Intent), `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`, `app/src/main/index.ts`(deps.ui), `app/eval/cases.ts`
- Test: `app/tests/agent/agentService.test.ts`, `app/tests/commands/matcher.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 2 `progress`, `agentCancel`, `Deps.ui`; Task 6 `Surfaces.closeSheet/newChat/copyText`
- Produces:
  - `AgentServiceDeps.progress: (p: Extract<Presentation, { kind: 'progress' }>) => void` (index.ts에서 `orch.progress`)
  - Intent `| { kind: 'ui'; op: 'fontBigger' | 'fontSmaller' | 'newChat' | 'copyAnswer' | 'copyCode' }`

- [ ] **Step 1: 실패하는 테스트**

```ts
// agentService
it('shows a progress card with cancel while delegated work runs', async () => {
  await svc.delegate('스크린샷 정리', [])
  expect(progress).toHaveBeenCalledWith({ kind: 'progress', id: 'agent', title: '맡긴 일: 스크린샷 정리', detail: '뒤에서', cancel: 'agentCancel' })
})
it('removes the progress card when the work ends', () => {
  svc.onDone(result, '스크린샷 정리')
  expect(progress).toHaveBeenLastCalledWith({ kind: 'progress', id: 'agent', title: '', done: true })
})
// matcher
it.each([
  ['글자 크게 해줘', 'fontBigger'], ['글씨 좀 키워줘', 'fontBigger'], ['글자 작게 해줘', 'fontSmaller'],
  ['새 대화', 'newChat'], ['처음부터 하자', 'newChat'],
  ['복사해줘', 'copyAnswer'], ['이거 복사해줘', 'copyAnswer'], ['코드 복사해줘', 'copyCode']
])('reads %s as ui %s', (text, op) => expect(matchIntent(text)).toEqual({ kind: 'ui', op }))
it('still reads 복사한 거 보여줘 as the clipboard', () => expect(matchIntent('복사한 거 보여줘')).toEqual({ kind: 'clipboard', op: 'show' }))
// orchestrator
it('closes the sheet on 됐어 when nothing waits for an answer', async () => {
  await orch.handleTranscript('됐어')
  expect(ui.closeSheet).toHaveBeenCalled()
})
it('answers the confirm on 됐어 when one waits', async () => { /* 확인 카드 → '됐어' → 취소, closeSheet 안 불림 */ })
it('copies the last answer to the clipboard', async () => { /* ui.copy('answer') → '텍스트' → deps.clipboard.write('텍스트'), 결과 bubble '복사했어요'; null이면 '복사할 게 없어요' */ })
it('changes the font size and says it', async () => { /* ui.font(1) → 16 → bubble '글자 크기 16' */ })
```

- [ ] **Step 2: 실패 확인 → 구현** — "됐어"는 지금 `confirm yes:false`로 읽힌다: 오케스트레이터가 대기 확인이 없을 때 `deps.ui?.closeSheet()`가 true면 끝, 아니면 지금 동작. 클립보드 쓰기는 deps에 `clipboard.write`가 없으면 더한다(index.ts `clipboard.writeText`). 글자 크기는 config에 `clampFontPx(현재 ± 2)` 저장 후 Surfaces `refresh()`. 지금 "복사"(`copy` 액션, `lastAnswer`)와 겹치면 `lastAnswer`가 있을 때 그것을 먼저 쓴다.

- [ ] **Step 3: 평가 세트** — `app/eval/cases.ts`에 위 8문장(규칙으로 처리, AI 안 감)을 더한다. 키가 있으면 `npm run eval`로 기존 점수와 비교해 떨어진 문장이 없는지 본다(키가 없으면 로드맵 `[추가]`로 미룸).

- [ ] **Step 4: 통과 확인** — `npm test` PASS.

- [ ] **Step 5: Commit** — `feat(ui): progress card for delegated work and voice controls for the sheet`

---

### Task 12: 문서

**Files:**
- Modify: `docs/architecture/overlay.md`(새 구조로 다시 씀), `docs/architecture/README.md`(오버레이 줄 설명), `docs/roadmap.md`, `CLAUDE.md`("화면에 띄우는 것" 줄에 판·카드)

- [ ] **Step 1: 구조 문서** — `overlay.md`: 창 넷(설정 창은 5단계), `ui/` 모듈 역할, `PresentMeta`와 무엇이 어디로 가는 규칙(설계 5.2 요약), 닫힘·고정·확인 옮기기, 숨김·드래그·전체 화면, 채널 목록(`haru:sheet*`, `haru:cards*`, `haru:copy`, `haru:open-url`, `haru:open-sheet`), Task 1 시험 결과.
- [ ] **Step 2: 로드맵** — 3.6단계 ③ 아래 `[추가] 화면 구현 (날짜)`: 브랜치, 테스트 수, Task 10 Step 5 결과, **사용자 PC 확인 남음**: 진짜 마이크로 말해서 받아 적는 글 → 판의 내 말로 옮겨 가는지, 여러 화면·배율 다른 화면에서 판 자리, 영상 전체 화면에서 알림 미뤄짐, 판 글을 읽기 편한지(크기·색), 화면 공유(디스코드)에서 판이 보이는지(가리기는 5단계 설정). 이 계획 밖으로 남긴 것(아래 "이 계획 밖") 한 줄.
- [ ] **Step 3: Commit** — `docs(ui): document the new surfaces`

---

## 이 계획 밖 (다른 계획이 맡음)

- 뇌의 흐르는 답(스트리밍), "▸ 한 일 N개", ■ 멈춤 연결(`canStop`), 뇌의 섞인 응답 규칙(말하다 PC를 움직이면 판 숨김), 뇌의 확인 카드 규칙: **3.6단계 ② 뇌 계획**이 `SheetModel`에 `answer` 항목을 이어 붙이는 함수와 `Surfaces`의 `stop`을 더해 연결한다.
- 현황 목록("클로드 뭐 하고 있어?"): **3.6단계 ⑥ 관제탑 계획**. 판에는 지금 카드 모양(행 여러 개 → 판)으로 먼저 보인다.
- 설정 창, 트레이 정리, 화면 공유 가리기 스위치, 카드 표시 시간·글자 크기의 화면 조절, 오류 줄의 "설정 → 연결/AI" 여는 버튼(설계 5.3 오류. 그때까지 오류는 지금 문구 그대로 줄·카드로 보임): **5단계 설정 창 계획**(설계 5.7·5.8).
