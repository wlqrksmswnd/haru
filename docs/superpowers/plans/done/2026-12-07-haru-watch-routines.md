# 하루 지켜보기·타이머·루틴·Google 넓히기 구현 계획 (3.5단계 4번)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "10분 뒤에 알려줘"·"3시에 회의 알려줘"(타이머·리마인더), "평일 8시마다 일정 요약해줘"(루틴), "다운로드 끝나면 알려줘"·"이 페이지에 배송 완료 뜨면 알려줘"·"이 창 닫히면 알려줘"(지켜보기, 기다리는 동안 AI 없음), "치과 일정 4시로 옮겨줘"·"치과 일정 지워줘"(먼저 묻기), Google Tasks 할 일 넣기·보기.

**Architecture:** 하루가 켜져 있는 동안 도는 **스케줄러 하나**(1초 간격, 시계 주입)가 저장된 타이머·루틴의 시각을 보고 알림을 띄우거나 루틴 단계를 실행한다(루틴 단계 읽기·실행은 묶음의 것을 함수로 빼서 같이 쓴다). **지켜보기**는 메모리에만 있는 감시 목록을 5초마다 AI 없이 확인한다: 다운로드 폴더의 받는 중 파일, 창 목록(`get-windows`), 창 글자(상주 도우미에 `ocr` 요청: `PrintWindow`로 그린 창을 `Windows.Media.Ocr`로 읽음). Google은 `GoogleClient`에 `patch`·`delete`를 더하고, 캘린더 옮기기·지우기와 Tasks를 Google 도구에 더한다. AI에는 `watch`·`gcal` 도구 묶음을 말과 관련 있을 때만 붙인다.

**Tech Stack:** TypeScript(Electron main, vitest), Windows PowerShell 5.1 + C#(상주 도우미, `PrintWindow`, WinRT `Windows.Media.Ocr`), `get-windows`, Google Calendar API v3, Google Tasks API v1.

**Spec:** `docs/superpowers/specs/2026-12-06-haru-general-assistant-design.md` 5절 4번, 6절 "해야 할 말"의 (4) 문장("치과 일정 4시로 옮겨줘", "다운로드 끝나면 알려줘"·"이 페이지에 배송 완료 뜨면 알려줘", "평일 8시마다 일정 요약해줘"), 2절 예산("기다리는 일은 기다리는 동안 $0"), 4절 안전, 7절 개인정보. Google 연결 설계 `specs/2026-12-05-haru-google-design.md`.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **타이머·리마인더는 저장**한다(`memory.json`의 `timers`, 최대 20개). 하루를 껐다 켜도 남고, 꺼져 있는 동안 지난 것은 켤 때 "놓친 알림: ○○(9:00)"로 한 번에 모아 보인다(하루가 지난 것은 버림). 알림은 `notifyWhenFree(p, { priority: true })`로 답을 기다리는 카드에 밀리지 않고, 말풍선은 `HOLD_MS`(10분) 남는다. 게임 중에도 뜬다(지금 알림과 같음).
- **"3시에"처럼 오전·오후가 없으면** 일정 넣기(`dateParse.ts`)와 같은 규칙으로 읽고, 그 시각이 오늘 지났으면 다음 날. 7일보다 먼 리마인더는 "일주일 안의 알림만 맞출 수 있어요, 일정으로 넣을까요?"로 거절(일정은 Google).
- **나중에 하는 명령은 하지 않는다**: "10분 뒤에 서버 켜줘"처럼 시간 + 명령이면 지금 실행하지 않고 "나중에 하는 명령은 아직 못 해요. '10분 뒤에 알려줘'는 돼요"라고 말한다(지금은 시간 말을 무시하고 바로 실행해 버릴 수 있음). 정한 시각에 되풀이하는 것은 루틴으로.
- **루틴**은 `memory.json`의 `routines`(최대 20개): 요일(매일·평일·주말·특정 요일), 시각, 단계(묶음과 같은 `ExecIntent[]`). 만들 때 단계 카드에 "응"이면 저장(묶음과 같음). 확인이 필요한 명령(포트 끄기·일정 넣기·Docker 끄기·일정 옮기기·지우기)은 루틴에 넣지 않는다(묶음과 같은 `isConfirmStep`). 정한 시각에 하루가 켜져 있지 않거나 PC가 잠들어 있었으면, **10분 안에** 깨면 그때 실행하고 그보다 늦으면 그날은 건너뛴다(같은 날 두 번 실행 안 함, `lastRun`). 실행 결과는 묶음처럼 카드 하나로 `notifyWhenFree`.
- **지켜보기는 메모리에만**(하루를 다시 켜면 사라짐, 최대 5개, 각 최대 3시간). 확인은 5초마다, **AI를 부르지 않는다**. 지켜보는 대상:
  - 다운로드: 다운로드 폴더(`app.getPath('downloads')`)의 받는 중 파일(`.crdownload .part .partial .download .opdownload`)이 두 번 연속(10초) 없으면 끝. 시작할 때 받는 중인 파일이 없으면 "지금 받는 파일이 없어요". 끝나면 "다운로드 끝났어요: 파일이름"(시작 뒤 새로 생긴 파일, 누르면 폴더에서 보기).
  - 창의 글: "'배송 완료' 뜨면/나오면/보이면 알려줘". 대상 창은 **말한 순간 앞에 있던 창**(5초 샘플의 마지막 것, 하루 자신 제외). 그 창을 `PrintWindow`로 그려 OCR(사용자 언어 프로필, 한국어가 없으면 "글자 인식을 쓸 수 없어요"). 띄어쓰기를 빼고 비교. 창이 최소화돼 있으면 그 사이는 건너뛰고(그림이 안 나옴), 창이 닫히면 "창이 닫혀서 그만 볼게요". 화면 그림은 저장하지 않고 PC 밖으로 보내지 않는다.
  - 창 닫힘: "이 창 닫히면 알려줘", "설치/업데이트/압축/내보내기 끝나면 알려줘"는 앞에 있던 창이 사라지면 끝("창이 닫히면 끝난 걸로 볼게요"라고 처음에 말함).
  - "빌드/테스트 끝나면 알려줘": 하루가 돌리는 중이면 "끝나면 알려 드릴게요"(이미 그렇게 함), 아니면 "하루가 돌린 빌드·테스트만 알 수 있어요. 터미널에 뜨는 글로 볼까요? 예: '완료 뜨면 알려줘'". "클로드 끝나면 알려줘": Claude Code 알림이 켜져 있으면 "끝나면 알려 드릴게요", 꺼져 있으면 트레이에서 켜 달라고. Codex는 "아직 못 봐요".
  - "지켜보는 거 보여줘", "그만 지켜봐"(모두), "N번 지켜보기 그만".
- **Google 일정 옮기기·지우기**는 `askOrRun('integrationChange', safeMode, …)`로 먼저 묻는다(설계 4절 "연동에서 무언가를 바꾸는 일", 안전 모드를 끄면 바로). 찾는 범위는 오늘부터 30일, 제목에 말한 낱말이 다 들어 있는 일정. 여럿이면 선택 카드, 반복 일정은 **그 한 번만** 옮기거나 지운다(카드에 "반복 일정 중 이번 것만"). 옮길 때 길이는 그대로, 날짜만 말하면 시각 유지, 시각만 말하면 날짜 유지. 종일 일정에 시각을 말하면 "종일 일정은 날짜로만 옮길 수 있어요".
- **Google Tasks**는 권한(`https://www.googleapis.com/auth/tasks`)을 **있으면 좋은 것**으로 더한다: 연결할 때 같이 요청하지만 없어도 연결은 된다(Gmail·캘린더 두 개만 필수, 지금 규칙 그대로). 지금 연결된 사용자는 Tasks 권한이 없으므로 Tasks 말에 "할 일 권한이 없어요. 트레이에서 Google을 다시 연결하고 '할 일' 항목도 체크해 주세요"라고 한다. 할 일 넣기는 일정 넣기처럼 확인 카드, 보기는 기본 목록의 안 끝난 것 10개 카드.
- **AI는 설정할 때만**: 규칙이 못 읽는 타이머·지켜보기·루틴·일정 옮기기 문장만 AI(Haiku)가 도구로 읽는다. 기록(`history.jsonl`)에는 리마인더 내용·지켜볼 글·일정 제목 없이 종류만.
- **호출어 없이 들린 말**: 타이머·리마인더·지켜보기 설정은 받는다(화면에 확인 말풍선이 뜨고 "타이머 취소"로 되돌릴 수 있음). 루틴 만들기·일정 옮기기·지우기·할 일 넣기는 카드를 거치므로 받되, 그 카드의 답은 지금 규칙대로.

## Global Constraints

- 브랜치 `feat/watch-routines`(main에서, `feat/files`를 먼저 합쳤으면 그 뒤의 main). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`.
- OS 호출은 주입한 `Exec`/`Spawner`/`DesktopHost`로만, 시계·타이머·파일 목록·창 목록도 주입(단위 테스트는 가짜 시계로, 실제로 기다리지 않음). 코드 수정은 Edit/Write(셸 heredoc 금지). 상주 도우미 코드는 ASCII만.
- AI 예산(설계 2절): AI가 필요한 말은 최근 50번 중앙값 $0.002·6초 이하, 필요 없는 말은 $0, **기다리는 동안 $0**(지켜보기·타이머·루틴 대기 중 AI 호출 없음, Task 3·4 테스트가 지킴).
- 프롬프트 크기(`tests/ai/budget.test.ts`): 기본 29,000자, 모든 묶음 33,000자, strict 도구 20개 이하(새 도구는 strict 없이), strict 선택 속성 24개. 모든 묶음 크기가 33,000자를 넘으면 한도를 올리지 말고 도구 설명을 줄인다.
- 개인정보(설계 7절): 창 그림·OCR 글은 PC 안에서만, 저장하지 않는다. 메일·일정·할 일 내용은 AI·기록에 보내지 않는다(지금 Google 규칙 그대로).
- 실패 조건(설계 6절): 평가 세트의 기존 문장 점수가 떨어지면 안 된다. 끝에 `EVAL_REPEAT=3 npm run eval`로 그때 main의 최근 기준(`feat/files`를 합쳤으면 그 계획 "기록", 아니면 `2026-12-06-haru-instant-commands.md` "기록" 3차: 387 중 386, 평균 100%)과 비교.
- **테스트와 PC 확인은 모두 Claude가 한다**(사용자 결정 2026-12-07). 앞 계획과 같은 방법(`%APPDATA%\Haru` 백업·되돌림, 가짜 음성, CDP 9333, 실제 키는 사용자 환경 변수에서). Google은 **Claude가 Haru로 만든 시험 일정만** 옮기고 지운다. Tasks 권한을 받으려면 사용자 계정의 동의 화면에서 권한을 줘야 해서, 그 클릭은 사용자가 한다(Claude는 동의 화면까지 띄우고, 사용자가 자리에 없으면 Tasks 실제 확인은 "사용자 확인 필요"로 남긴다).

## Review Focus

1. 새 규칙이 기존 명령을 가로채는 것 — "오늘 일정 알려줘"(일정 보기), "리액트 최신 버전 알려줘"(AI 질문), "3시에 회의 잡아줘"(일정 넣기), "취소"·"아니"(확인 답), "Claude Code 알림 켜줘"류, "할 일 앱 켜줘"(앱)는 그대로여야 한다. "알려줘"가 있다고 다 타이머가 아니다: 시간 말(N분 뒤·N시에)이 있어야 한다(Task 1·5 테스트, 평가 세트).
2. 시각 경계 — 자정을 넘는 타이머, "3시에"를 3시 1분에 말함(다음 날 3시), 서머타임 없음(한국), PC가 잠들었다 깸(놓친 알림 한 번만, 루틴은 10분 안이면 실행), 같은 루틴이 하루 두 번 돌지 않음(Task 1·2 테스트).
3. 지켜보기가 AI를 부르거나 끝없이 도는 것 — 기다리는 동안 AI 호출 0, 3시간이 지나면 "그만 볼게요"로 끝, 창이 닫히면 끝, 하루가 꺼지면 도우미 `ocr` 요청도 멈춤(Task 3·4 테스트).
4. 엉뚱한 일정을 옮기거나 지우는 것 — 제목 낱말이 다 맞는 일정만, 여럿이면 고르게, 확인 카드에 제목·원래 시각·새 시각, 반복 일정은 그 한 번만, 30초 지나면 카드 취소(Task 5 테스트).
5. Tasks 권한이 없는 지금 연결 — 할 일 말이 401/403으로 끊김 알림을 띄우거나 연결을 끊지 않는다. 권한이 빠진 것만 말한다(Task 6 테스트).

---

### Task 1: 타이머·리마인더

**Files:**
- Create: `app/src/main/routine/timeParse.ts`, `app/src/main/routine/timers.ts`, `app/src/main/routine/scheduler.ts`
- Modify: `app/src/main/google/dateParse.ts`(`takeDate`·`takeTime`을 `readDate`·`readTime`으로 export), `app/src/main/commands/types.ts`(Intent), `app/src/main/ai/types.ts`(ExecIntent Exclude), `app/src/main/commands/matcher.ts`, `app/src/main/store/*`(Memory `timers`, 기본값 `[]`), `app/src/main/orchestrator.ts`, `app/src/main/index.ts`, `app/src/main/voice/transcriptRoute.ts`
- Test: `app/tests/routine/timeParse.test.ts`, `app/tests/routine/timers.test.ts`, `app/tests/routine/scheduler.test.ts`, `app/tests/commands/matcher.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Produces:
  - `parseReminder(t: string, now: Date): { at: number; label: string } | { tooFar: true } | null`
  - `parseLaterCommand(t: string): boolean`("10분 뒤에 서버 켜줘" → true)
  - Intent `{ kind: 'setReminder'; at: number; label: string }`, `{ kind: 'showTimers' }`, `{ kind: 'cancelTimer'; index: number | null }`(null = 가장 최근), `{ kind: 'laterCommand' }`.
  - `type TimerEntry = { id: string; at: number; label: string; createdAt: number }`
  - `class TimerBook { constructor(store: { get(): TimerEntry[]; set(t: TimerEntry[]): void }, now: () => number); add(at: number, label: string): TimerEntry | 'full'; list(): TimerEntry[]; cancel(index: number | null): TimerEntry | null; due(): TimerEntry[] /* 지난 것을 꺼내 지움 */ }`
  - `class Scheduler { constructor(deps: { now(): number; every(ms: number, fn: () => void): () => void; tasks: (() => void)[] }); start(): void; stop(): void }`

- [ ] **Step 1: 실패하는 테스트** (가짜 시계 `2026-12-07T10:00:00+09:00` 월요일)

```ts
const now = new Date(2026, 11, 7, 10, 0)
const at = (h: number, m = 0, d = 7) => new Date(2026, 11, d, h, m).getTime()
expect(parseReminder('10분 뒤에 알려줘', now)).toEqual({ at: at(10, 10), label: '' })
expect(parseReminder('10분 후에 라면 알려줘', now)).toEqual({ at: at(10, 10), label: '라면' })
expect(parseReminder('30초 타이머', now)).toEqual({ at: now.getTime() + 30_000, label: '' })
expect(parseReminder('타이머 5분 맞춰줘', now)).toEqual({ at: at(10, 5), label: '' })
expect(parseReminder('1시간 반 뒤에 빨래 꺼내라고 알려줘', now)).toEqual({ at: at(11, 30), label: '빨래 꺼내기' })
expect(parseReminder('3시에 회의 알려줘', now)).toEqual({ at: at(15), label: '회의' })
expect(parseReminder('오전 9시에 깨워줘', now)).toEqual({ at: at(9, 0, 8), label: '' }) // 지났으니 내일
expect(parseReminder('내일 아침 9시에 약 먹으라고 알려줘', now)).toEqual({ at: at(9, 0, 8), label: '약 먹기' })
expect(parseReminder('다음 달 1일 9시에 알려줘', now)).toEqual({ tooFar: true })
for (const t of ['오늘 일정 알려줘', '리액트 최신 버전 알려줘', '3시에 회의 잡아줘', '포트 3000 알려줘', '알려줘', '10분'])
  expect(parseReminder(t, now)).toBeNull()
expect(parseLaterCommand('10분 뒤에 서버 켜줘')).toBe(true)
expect(parseLaterCommand('10분 뒤에 알려줘')).toBe(false)
expect(parseLaterCommand('서버 켜줘')).toBe(false)
```

  `timers.test.ts`: 21번째 `add`는 `'full'`, `due()`는 지난 것만 꺼내고 저장소에서 지운다, `cancel(null)`은 가장 최근에 만든 것, `cancel(2)`는 시각 순 2번째. `scheduler.test.ts`: `every`로 등록한 함수가 `start` 뒤 불리고 `stop` 뒤 멈춘다.
  `orchestrator.test.ts`: "10분 뒤에 라면 알려줘" → 말풍선 "10:10에 알려 드릴게요: 라면", AI 호출 없음, 기록 `{ text: null, kind: 'setReminder' }`. 시계를 10:10으로 옮기고 `checkTimers()`(Scheduler가 부르는 것) → `notifyWhenFree`로 말풍선 "알림: 라면 (10:00에 맞춤)"(`holdMs: HOLD_MS`, `priority: true`), 라벨이 없으면 "10분 됐어요". 켤 때 놓친 것 두 개 → 말풍선 하나 "놓친 알림: 라면(10:10), 회의(15:00)". "타이머 보여줘" → 카드(남은 시간), "타이머 취소해줘" → "10:10 라면 알림을 취소했어요". "10분 뒤에 서버 켜줘" → `startServer`를 부르지 않고 안내 말풍선. route: 호출어 없이 "10분 뒤에 알려줘" → handle(설정은 받음).
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 상대 시간 "N(초|분|시간)( 반)? (뒤|후)(에)?", 한글 수는 `koreanNumber.ts`. 절대 시각은 `readDate`·`readTime`(일정 넣기와 같은 오전·오후 규칙). 끝말 `(알려|깨워|알람|타이머|알림)(\s*(줘|주세요|맞춰|해|설정해))*`. 라벨: 시간 말·끝말을 뺀 나머지, "○○(하)라고/하라고"는 "○○하기"로(예: "약 먹으라고" → "약 먹기"), 조사 뗌, 30자. `matcher.ts` 자리: 일정 넣기(`parseAddEvent`)·일정 보기 **뒤**, 질문(AI)으로 가기 전. `index.ts`: `Scheduler`를 `orch` 다음에 만들고 `every(1000, …)`, 앱 끝날 때 `stop`.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`(평가 세트 포함).
- [ ] **Step 5: 커밋** — `feat(timers): reminders and timers that survive a restart`

### Task 2: 루틴

**Files:**
- Create: `app/src/main/routine/routineParse.ts`, `app/src/main/routine/routines.ts`
- Modify: `app/src/main/orchestrator.ts`(묶음의 단계 읽기·실행을 `readSteps`·`runSteps`로 빼서 묶음과 루틴이 같이 씀), `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/google/dateParse.ts`(`parseScheduleQuery`가 "(오늘) 일정 요약해줘/정리해줘"도 today), `app/src/main/store/*`(Memory `routines`), `app/src/main/index.ts`(Scheduler 작업에 루틴)
- Test: `app/tests/routine/routineParse.test.ts`, `app/tests/routine/routines.test.ts`, `app/tests/orchestrator.test.ts`, `app/tests/google/dateParse.test.ts`

**Interfaces:**
- Consumes: `Scheduler`(Task 1), `isConfirmStep`·`stepLabel`(`learn/macros.ts`), `readTime`.
- Produces:
  - `parseRoutine(t: string): { days: number[]; time: string; body: string } | null` — days는 0(일)~6(토), time `HH:MM`.
  - Intent `{ kind: 'defineRoutine'; days: number[]; time: string; steps: string[] }`, `{ kind: 'showRoutines' }`, `{ kind: 'forgetRoutine'; index: number }`.
  - `type Routine = { days: number[]; time: string; steps: ExecIntent[]; label: string; lastRun: string | null; at: number }`
  - `class RoutineBook { add(r): 'full' | Routine; list(): Routine[]; remove(index: number): Routine | null; due(now: Date): Routine[] /* 실행할 것, lastRun을 오늘로 */ }`
  - Orchestrator: `private readSteps(name: string, steps: string[], allowAi: boolean, source): Promise<ExecIntent[] | string /* 실패 말 */>`, `private runSteps(steps: ExecIntent[]): Promise<CardRow[]>`, `runRoutine(r: Routine): Promise<void>`(public, Scheduler가 부름).

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(parseRoutine('평일 8시마다 일정 요약해줘')).toEqual({ days: [1, 2, 3, 4, 5], time: '08:00', body: '일정 요약해줘' })
expect(parseRoutine('매일 아침 9시에 메일 확인해줘')).toEqual({ days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', body: '메일 확인해줘' })
expect(parseRoutine('월요일마다 오전 10시 반에 bookdam 서버 켜줘')).toEqual({ days: [1], time: '10:30', body: 'bookdam 서버 켜줘' })
expect(parseRoutine('주말마다 밤 11시에 스포티파이 꺼줘')).toEqual({ days: [0, 6], time: '23:00', body: '스포티파이 꺼줘' })
expect(parseRoutine('월수금 7시마다 크롬 켜줘')).toEqual({ days: [1, 3, 5], time: '07:00', body: '크롬 켜줘' })
for (const t of ['8시에 알려줘', '평일에 서버 켜줘', '매일 서버 켜줘', '3시에 회의 잡아줘']) expect(parseRoutine(t)).toBeNull()
```

  `routines.test.ts` (가짜 시계): 평일 08:00 루틴은 월 08:00:00에 `due`에 나오고 같은 날 다시 안 나옴, 08:09에 처음 보면 나옴(10분 안), 08:11이면 안 나오고 그날 `lastRun`만 기록(건너뜀), 토요일엔 안 나옴, 21번째는 `'full'`.
  `orchestrator.test.ts`: "평일 8시마다 일정 요약해줘" → 단계 카드 "평일 08:00마다 이렇게 할까요?" 줄 "1 오늘 일정 보기", "응" → 저장, 말풍선 "평일 08:00 루틴을 만들었어요". 포트 끄기가 든 루틴 → "확인이 필요한 명령(포트 끄기)은 루틴에 넣을 수 없어요". 시각이 되면 `runRoutine` → `showSchedule('today')`를 부르고 결과 카드 하나 "'평일 08:00' 루틴 실행했어요"를 `notifyWhenFree`, AI 호출 없음. "루틴 보여줘"·"1번 루틴 지워줘". **묶음 기존 테스트가 그대로 통과**(`readSteps`·`runSteps`로 빼도 동작 같음). `dateParse.test.ts`: `parseScheduleQuery('일정 요약해줘')` → `'today'`, `parseScheduleQuery('내일 일정 정리해줘')` → `'tomorrow'`.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 요일 말: 매일·날마다(전부), 평일(1~5), 주말(0,6), "월요일마다"·"월화수"·"월수금"(한 글자 요일 묶음). 반드시 요일 말 + 시각 + ("마다" 또는 "매일"·"평일"·"주말")가 있어야 한다. 시각은 `readTime`(오전·오후·아침·밤, "반"), 분 단위. `matcher.ts` 자리: 묶음 정의 바로 뒤(묶음처럼 단계 본문을 가진 말이라). 단계 나누기는 `splitSteps`.
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(routines): run spoken commands on a weekly schedule`

### Task 3: 지켜보기 — 다운로드와 창 닫힘

**Files:**
- Create: `app/src/main/watch/watchParse.ts`, `app/src/main/watch/watchers.ts`
- Modify: `app/src/main/context/foreground.ts`(`FrontProgram`에 `hwnd: number`, get-windows의 `id`), `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/orchestrator.ts`, `app/src/main/index.ts`
- Test: `app/tests/watch/watchParse.test.ts`, `app/tests/watch/watchers.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: `Scheduler`(Task 1, 5초 작업 하나 더).
- Produces:
  - `type WatchSpec = { kind: 'download' } | { kind: 'windowClosed'; reason: 'window' | 'task' } | { kind: 'text'; text: string } | { kind: 'build' } | { kind: 'claude' } | { kind: 'codex' }`
  - `parseWatch(t: string): WatchSpec | null`
  - Intent `{ kind: 'watch'; spec: WatchSpec }`, `{ kind: 'showWatches' }`, `{ kind: 'stopWatch'; index: number | null }`(null = 모두).
  - `type Target = { hwnd: number; title: string; pid: number }`
  - `class Watchers { constructor(deps: { now(): number; listDownloads(): Promise<string[]>; windowExists(hwnd: number): Promise<boolean>; readText(hwnd: number): Promise<string | 'minimized' | 'gone' | 'unavailable'>; notify(p: Presentation): void; reveal(file: string): void }); add(spec: WatchSpec, target: Target | null): Promise<string /* 처음 말 */>; list(): { label: string; since: number }[]; stop(index: number | null): number; tick(): Promise<void> }` — 최대 5개, 3시간.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(parseWatch('다운로드 끝나면 알려줘')).toEqual({ kind: 'download' })
expect(parseWatch('다 받아지면 알려줘')).toEqual({ kind: 'download' })
expect(parseWatch('이 창 닫히면 알려줘')).toEqual({ kind: 'windowClosed', reason: 'window' })
expect(parseWatch('설치 끝나면 알려줘')).toEqual({ kind: 'windowClosed', reason: 'task' })
expect(parseWatch("이 페이지에 '배송 완료' 뜨면 알려줘")).toEqual({ kind: 'text', text: '배송 완료' })
expect(parseWatch('배송 완료 뜨면 알려줘')).toEqual({ kind: 'text', text: '배송 완료' })
expect(parseWatch('화면에 완료라고 나오면 알려줘')).toEqual({ kind: 'text', text: '완료' })
expect(parseWatch('빌드 끝나면 알려줘')).toEqual({ kind: 'build' })
expect(parseWatch('클로드 끝나면 알려줘')).toEqual({ kind: 'claude' })
for (const t of ['끝나면 알려줘', '10분 뒤에 알려줘', '오늘 일정 알려줘', '뜨면 알려줘']) expect(parseWatch(t)).toBeNull()
```

  `watchers.test.ts` (가짜 deps): 다운로드 — 시작 때 `['a.zip.crdownload']`, tick 두 번 뒤 `['a.zip']` 두 번이면 알림 "다운로드 끝났어요: a.zip"(누르면 `reveal`), 시작 때 받는 중 파일이 없으면 `add`가 "지금 받는 파일이 없어요"를 돌려주고 목록에 안 넣음. 창 닫힘 — `windowExists` false가 되면 "'제목' 창이 닫혔어요"(`reason: 'task'`면 "'제목' 끝난 것 같아요(창이 닫혔어요)"). 3시간이 지나면 "'…' 그만 볼게요(3시간)"으로 끝. 6번째 `add`는 "지켜보는 게 5개라 더 못 해요". `stop(null)`은 모두. **AI를 부르는 deps가 없다**(Watchers는 AI를 모른다).
  `orchestrator.test.ts`: "다운로드 끝나면 알려줘" → 말풍선 "다운로드가 끝나면 알려 드릴게요", "빌드 끝나면 알려줘"는 하루 작업이 돌면 "끝나면 알려 드릴게요", 아니면 안내 말풍선. "클로드 끝나면 알려줘"는 Claude Code 알림이 켜져 있으면/꺼져 있으면 각각의 말. 대상 창이 필요한데 마지막 샘플이 없으면 "어느 창인지 모르겠어요. 그 창을 앞에 두고 다시 말해 주세요".
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 대상 창은 `index.ts`의 5초 앞 창 샘플(`frontWindow`) 마지막 값(하루 자신 pid 제외). `windowExists`는 `openWindows()`에 그 id가 있는지. 알림은 `notifyWhenFree(p, { priority: true })`, `holdMs: HOLD_MS`. Scheduler에 5초 작업 하나(`watchers.tick`, 감시가 없으면 아무것도 안 함).
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(watch): tell when a download ends or a window closes`

### Task 4: 지켜보기 — 창의 글(OCR)

**Files:**
- Modify: `app/src/main/tools/desktopHost.ts`(HostRequest `{ op: 'ocr'; hwnd: number }`, HostReply `text?: string`), `app/src/main/tools/desktopNative.ts`(`NATIVE_CS`에 `Capture(hwnd) -> byte[] png`, `HOST_SCRIPT`에 `ocr` 분기), `app/src/main/watch/watchers.ts`(text 감시), `app/src/main/index.ts`(`readText`)
- Test: `app/tests/watch/watchers.test.ts`, `app/tests/tools/desktopHost.test.ts`

**Interfaces:**
- Consumes: `Watchers`(Task 3), `DesktopHost.request`.
- Produces: `readText(hwnd)` = host `ocr` → `text` / 오류 `minimized`·`no window`·`no ocr` → `'minimized' | 'gone' | 'unavailable'`. `textMatches(screen: string, want: string): boolean`(공백·대소문자 무시).

- [ ] **Step 1: 실패하는 테스트** — `watchers.test.ts`: text 감시는 `readText`가 "주문 상세 … 배송 완료 …"를 주면 "'배송 완료'가 떴어요 — 쿠팡 - Chrome"(창 제목) 알림 후 끝, `'minimized'`면 넘어가고 계속, `'gone'`이면 "창이 닫혀서 그만 볼게요", `'unavailable'`이면 처음 `add`에서 "글자 인식을 쓸 수 없어요"(목록에 안 넣음, `add`가 한 번 읽어 봄). `textMatches('배 송  완료', '배송 완료')` true, `textMatches('BUILD Done', 'build done')` true, `textMatches('완', '완료')` false. 한 tick에 `readText`는 감시 하나당 한 번만. `desktopHost.test.ts`: `{op:'ocr',hwnd:5}` 한 줄, 답의 `text`를 돌려줌.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — C#: 창이 최소화면 `throw "minimized"`, `GetWindowRect`(DWM 프레임) 크기의 비트맵에 `PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT=2)`, PNG 바이트. PowerShell: `[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]`로 `TryCreateFromUserProfileLanguages()`(null이면 `throw 'no ocr'`), PNG 바이트 → `InMemoryRandomAccessStream` → `BitmapDecoder.CreateAsync` → `GetSoftwareBitmapAsync` → `RecognizeAsync`, WinRT 비동기는 `[System.WindowsRuntimeSystemExtensions]::AsTask`를 리플렉션으로 골라 기다리는 흔한 방법. 결과 `Lines`의 글을 줄바꿈으로 이어 `text`(최대 20,000자). 그림·글은 파일로 남기지 않는다. 한 번 읽기가 5초 넘으면 도우미의 시간 제한이 끊는다(그 tick은 건너뜀).
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 손 확인(Claude)** — node로 `realHostSpawner`를 띄워 Claude가 연 콘솔 창(`HaruTestOCR`, 큰 글씨로 "배송 완료 하루시험" 출력)에 `ocr`을 보내 글이 나오는지, 시간이 몇 ms인지, 이 PC의 OCR 언어(사용자 언어 프로필)를 "기록"에. 한국어가 안 읽히면 그 사실과 대안(영어 글자만 등)을 기록하고 사용자에게 물을 질문으로 남긴다.
- [ ] **Step 6: 커밋** — `feat(watch): tell when a text appears in a window (OCR, no AI)`

### Task 5: Google 일정 옮기기·지우기

**Files:**
- Create: `app/src/main/google/eventEdit.ts`(말 읽기와 일정 고르기)
- Modify: `app/src/main/google/client.ts`(`patch<T>(url, body)`, `delete(url)`), `app/src/main/google/calendar.ts`(`move(id, start, end, allDay, tz)`, `remove(id)`), `app/src/main/google/tools.ts`(`moveEvent`, `deleteEvent`), `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/learn/macros.ts`(`isConfirmStep`에 둘), `app/src/main/orchestrator.ts`
- Test: `app/tests/google/eventEdit.test.ts`, `app/tests/google/tools.test.ts`, `app/tests/google/calendar.test.ts`, `app/tests/google/client.test.ts`, `app/tests/commands/matcher.test.ts`

**Interfaces:**
- Consumes: `readDate`·`readTime`(Task 1), `askOrRun`, `CalEvent`.
- Produces:
  - `parseMoveEvent(t: string, now: Date): { words: string[]; date: string | null; time: string | null } | null`, `parseDeleteEvent(t: string): { words: string[] } | null`
  - Intent `{ kind: 'moveEvent'; words: string[]; date: string | null; time: string | null }`, `{ kind: 'deleteEvent'; words: string[] }`
  - `matchEvents(events: CalEvent[], words: string[]): CalEvent[]`
  - GoogleTools에 `moveEvent(words, date, time): Promise<ToolOutcome>`, `deleteEvent(words): Promise<ToolOutcome>`.

- [ ] **Step 1: 실패하는 테스트**

```ts
const now = new Date(2026, 11, 7, 10, 0)
expect(parseMoveEvent('치과 일정 4시로 옮겨줘', now)).toEqual({ words: ['치과'], date: null, time: '16:00' })
expect(parseMoveEvent('내일 회의 모레로 옮겨줘', now)).toEqual({ words: ['회의'], date: '2026-12-09', time: null }) // "내일"은 찾는 말이 아니라 원래 날짜 힌트: 이 계획에서는 버림
expect(parseMoveEvent('팀 미팅 목요일 오후 3시로 바꿔줘', now)).toEqual({ words: ['팀', '미팅'], date: '2026-12-10', time: '15:00' })
expect(parseMoveEvent('치과 옮겨줘', now)).toBeNull() // 어디로인지 없음
expect(parseDeleteEvent('치과 일정 지워줘')).toEqual({ words: ['치과'] })
expect(parseDeleteEvent('내일 치과 약속 취소해줘')).toEqual({ words: ['치과'] })
for (const t of ['취소', '취소해줘', '타이머 취소해줘', '그거 지워줘', '서버 꺼줘']) expect(parseDeleteEvent(t)).toBeNull()
```

  `tools.test.ts`(가짜 calendar·시계): 하나 맞으면 확인 카드 "일정을 옮길까요?" 줄 `치과 · 12/8(화) 15:00 → 12/8(화) 16:00`(반복 일정이면 줄 하나 더 "반복 일정 중 이번 것만"), "응" → `calendar.move(id, 16:00, 17:00)`(길이 1시간 유지), 말풍선 "치과 일정을 옮겼어요". 둘 맞으면 선택 카드(`pick:i` → 그 일정의 확인 카드). 0개 → "'치과' 일정을 못 찾았어요(30일 안)". 종일 일정 + 시각 → "종일 일정은 날짜로만 옮길 수 있어요". 지우기 → 확인 카드 "일정을 지울까요?" → `calendar.remove(id)`. 안전 모드를 끄면 카드 없이 바로(`askOrRun`). 연결 안 됨 → `NOT_CONNECTED`. `client.test.ts`: `patch`·`delete`가 401에 한 번 갱신, `delete`는 204 빈 본문 OK. `calendar.test.ts`: `move`가 `PATCH …/events/<id>`에 `start.dateTime`·`end.dateTime`(+`timeZone`), 종일이면 `start.date`·`end.date`. 매처: "취소"·"아니"·"타이머 취소해줘"·"3시에 회의 잡아줘"는 그대로. 묶음·루틴에 넣으면 거절(`isConfirmStep`).
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 옮기기 끝말 `(으)?로\s*(옮겨|바꿔|변경해|미뤄|당겨)(줘|주세요)?`, 그 앞의 날짜·시각을 `readDate`·`readTime`으로, 남은 앞부분에서 "일정·약속·회의를 제외한 나머지가 없으면 회의도 낱말로", 날짜 말(오늘·내일)은 낱말에서 뺀다. 지우기 끝말 `(지워|삭제해|취소해|없애)(줘|주세요)?`이고 앞부분에 일정·약속·회의·미팅 중 하나나 캘린더에 있는 제목 낱말이 있어야 한다(없으면 null: "그거 지워줘"는 아님). 찾기: `calendar.list(오늘 0시, +30일)`, `matchEvents`는 제목에서 공백을 뺀 글에 낱말이 모두 들어 있는 것. 반복 여부는 `recurringEventId` 유무(`CalEvent`에 `recurring: boolean` 추가). 기록에는 종류만.
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(google): move or delete a calendar event after asking`

### Task 6: Google Tasks

**Files:**
- Create: `app/src/main/google/tasks.ts`
- Modify: `app/src/main/google/oauth.ts`(`OPTIONAL_SCOPES = ['https://www.googleapis.com/auth/tasks']`를 요청에 더함, 필수 검사는 `SCOPES`만), `app/src/main/google/service.ts`(받은 권한을 `memory.google.scopes`에 저장), `app/src/main/google/tools.ts`(`addTask`, `showTasks`), `app/src/main/commands/types.ts`, `app/src/main/commands/matcher.ts`, `app/src/main/store/*`, `app/src/main/learn/macros.ts`(`addTask`는 `isConfirmStep`)
- Test: `app/tests/google/tasks.test.ts`, `app/tests/google/tools.test.ts`, `app/tests/google/service.test.ts`, `app/tests/commands/matcher.test.ts`

**Interfaces:**
- Produces: `type TaskItem = { id: string; title: string; due: string | null }`, `createTasks(c: Pick<GoogleClient, 'get' | 'post'>): { list(): Promise<TaskItem[]>; add(title: string): Promise<void> }`, `parseAddTask(t: string): string | null`(할 일 제목), `isTaskQuery(t: string): boolean`, Intent `{ kind: 'addTask'; title: string }`, `{ kind: 'showTasks' }`, `GoogleTools.addTask(title)`, `GoogleTools.showTasks()`.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(parseAddTask('할 일에 우유 사기 추가해줘')).toBe('우유 사기')
expect(parseAddTask('우유 사기 할 일에 넣어줘')).toBe('우유 사기')
expect(parseAddTask('할일 목록에 보고서 쓰기 추가')).toBe('보고서 쓰기')
for (const t of ['할 일 앱 켜줘', '내일 3시 회의 일정 추가해줘', '할 일에 추가해줘']) expect(parseAddTask(t)).toBeNull()
for (const t of ['할 일 보여줘', '할 일 뭐 있어?', '투두 보여줘']) expect(isTaskQuery(t)).toBe(true)
expect(isTaskQuery('오늘 일정 보여줘')).toBe(false)
```

  `tasks.test.ts`: `list`는 `GET https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=false&maxResults=10`, `add`는 `POST …/lists/@default/tasks` `{ title }`. `tools.test.ts`: 권한이 있으면 `addTask` → 확인 카드 "할 일에 넣을까요?" 줄 `우유 사기` → `add`, 말풍선 "할 일에 넣었어요"; `showTasks` → 카드 "할 일 N개"(0개면 "남은 할 일이 없어요"). **권한이 없으면**(`memory.google.scopes`에 tasks 없음, 또는 API가 403 `insufficientPermissions`) 두 명령 모두 "할 일 권한이 없어요. 트레이에서 Google을 다시 연결하고 '할 일' 항목도 체크해 주세요"이고 **연결을 끊지 않고 끊김 알림도 없다**. `service.test.ts`: 받은 권한에 tasks가 없어도 연결된다(Gmail·캘린더만 필수), 있으면 `scopes`에 저장. 매처: "내일 3시 회의 일정 추가해줘"는 여전히 일정 넣기.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 매처 자리: 일정 넣기(`parseAddEvent`) **앞**(그래야 "할 일에 ○○ 추가해줘"가 일정이 되지 않음). `docs/google-setup.md`에 Tasks API 켜기 한 줄(Google Cloud 콘솔에서 "Google Tasks API" 사용 설정)과 다시 연결 안내를 더한다.
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(google): add and show Google Tasks when the permission is granted`

### Task 7: AI 도구 묶음 `watch`·`gcal`

**Files:**
- Modify: `app/src/main/ai/toolBundles.ts`, `app/src/main/ai/claudeInterpreter.ts`(시스템 프롬프트 11번 줄), `app/src/main/orchestrator.ts`(AI에 Google 묶음은 연결됐을 때만)
- Test: `app/tests/ai/toolBundles.test.ts`, `app/tests/ai/budget.test.ts`

**Interfaces:**
- Consumes: 앞 Task들의 Intent.
- Produces: 묶음 `watch`(낱말 `/분\s*(뒤|후)|시간\s*(뒤|후)|타이머|알람|깨워|알려|마다|매일|평일|주말|끝나면|뜨면|나오면|닫히면/`): `setReminder { minutesFromNow: integer(-1이면 at 사용), at: string('YYYY-MM-DD HH:MM' 또는 ''), label: string }`, `watch { kind: enum('download','windowClosed','text','build','claude'), text: string }`, `defineRoutine { days: integer[], time: string, command: string }`. 묶음 `gcal`(낱말 `/일정|약속|회의|미팅|캘린더|스케줄|할\s*일|투두/`, Google 연결 때만): `moveEvent { words: string[], date: string, time: string }`(빈 문자열 = 그대로), `deleteEvent { words: string[] }`, `addTask { title: string }`, `showTasks {}`. 모두 strict 없음, 속성 모두 필수.

- [ ] **Step 1: 실패하는 테스트** — `bundleIntent('setReminder', { minutesFromNow: 15, at: '', label: '빨래' }, now)` → setReminder at=now+15분; `minutesFromNow: -1, at: '2026-12-07 15:00'` → 그 시각; 둘 다 없거나 7일 넘음·지난 시각 → unknown. `watch { kind: 'text', text: '' }` → unknown, `kind: 'x'` → unknown. `defineRoutine { days: [1,2,3,4,5], time: '08:00', command: '일정 요약해줘' }` → `defineRoutine` Intent(steps `['일정 요약해줘']`), days 범위 밖·중복·빈 배열 → unknown, time 형식 틀림 → unknown. `moveEvent { words: [], … }` → unknown, date·time 둘 다 빈 → unknown. `budget.test.ts`의 ALL에 `watch`·`gcal`을 더해 세 한도 통과. `bundlesFor('세탁기 다 돌면 알려줘')`에 watch 포함, `bundlesFor('크롬 켜줘')`는 빈 배열.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — `bundleIntent`에 시계가 필요하면 `bundleIntent(name, input, now = new Date())`로 인자를 더한다(기존 호출은 그대로). `gcal`은 `input.google`이 있을 때만 `bundlesFor` 결과에 남긴다.
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(ai): watch and calendar-edit tools only when the sentence needs them`

### Task 8: 평가 세트·PC 확인(Claude)·문서

**Files:**
- Modify: `app/eval/cases.ts`, `app/eval/harness.ts`(가짜 `timers`·`watchers`·루틴 저장, 가짜 캘린더에 "치과"(12/8 15:00) "팀 미팅"(반복) 일정, 가짜 Tasks, `Action` 종류 `setReminder{at,label}`·`watch{kind,text?}`·`defineRoutine{days,time,steps}`·`moveEvent{id,start}`·`deleteEvent{id}`·`addTask{title}`), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`, `CLAUDE.md`, `docs/google-setup.md`, 이 계획 "기록"

- [ ] **Step 1: 평가 문장** — rule: "10분 뒤에 알려줘", "3시에 회의 알려줘", "평일 8시마다 일정 요약해줘"(루틴 카드), "다운로드 끝나면 알려줘", "'배송 완료' 뜨면 알려줘", "치과 일정 4시로 옮겨줘"(확인 카드), "치과 일정 지워줘"(확인 카드), "할 일에 우유 사기 추가해줘"(확인 카드), "10분 뒤에 서버 켜줘"(아무것도 실행 안 함). ai: "세탁기 40분 걸리니까 끝날 때쯤 알려줘"(setReminder 40분), "이 페이지에 품절 풀리면 알려줘"(watch text, '품절' 아닌 말로 읽을 수도 있으니 기대는 `kind: 'text'`만), "매주 월요일 아침마다 메일 확인해줘"(defineRoutine, 시각은 AI가 정한 아침 시각이면 통과: 기대는 days [1]), "치과 약속 하루 미뤄줘"(moveEvent 12/9). none: "끝나면 알려줘", "알려줘". 기존 문장 그대로. `npx vitest run tests/eval` 통과.
- [ ] **Step 2: 평가** — `EVAL_REPEAT=3 npm run eval`, 기준과 비교해 "기록"에.
- [ ] **Step 3: PC 확인(Claude)** — `%APPDATA%\Haru` 백업, 가짜 음성으로 앱. ① "1분 뒤에 하루시험 알려줘" → 1분 뒤 말풍선, "타이머 보여줘"·"30초 타이머" 뒤 "타이머 취소해줘". 앱을 껐다 켜서 놓친 알림 모아 보기(타이머를 맞추고 1분 동안 끔) ② 루틴: 지금+2분 시각으로 "매일 HH:MM마다 오늘 일정 보여줘"를 만들고 그 시각에 결과 카드, "루틴 보여줘"·"1번 루틴 지워줘" ③ 다운로드: Claude가 다운로드 폴더에 `하루시험.zip.crdownload`를 만들고 "다운로드 끝나면 알려줘" → 그 파일 이름을 `하루시험.zip`으로 바꿈 → 10초 안팎에 알림 → 시험 파일을 휴지통으로 ④ 창 닫힘: Claude가 연 콘솔 창을 앞에 두고 "이 창 닫히면 알려줘" → 그 창을 닫음 → 알림 ⑤ 창의 글: Claude가 연 콘솔 창에 20초 뒤 "배송 완료"를 출력하게 하고 "'배송 완료' 뜨면 알려줘" → 알림까지 시간 ⑥ 지켜보는 동안 AI 호출이 0인지 `history.jsonl`·로그로 ⑦ Google: "내일 오후 3시 하루시험 일정 잡아줘"(확인 카드 "응") → "하루시험 일정 4시로 옮겨줘"(카드 "응") → 캘린더에서 16:00인지 도구로 확인 → "하루시험 일정 지워줘"(카드 "응") → 없어졌는지. **Claude가 만든 '하루시험' 일정만** 다룬다 ⑧ Tasks: 지금 연결에 권한이 없으면 "할 일 보여줘"가 권한 안내를 하는지(연결이 끊기지 않는지). 권한 받기(동의 화면 체크)는 사용자가 해야 하므로, 사용자가 없으면 "사용자 확인 필요"로 기록. 각 말의 처리 시간, 기다리는 동안 CPU(OCR 감시 중)도 한 줄. 끝나면 `%APPDATA%\Haru` 되돌림(Google 토큰 파일은 백업 그대로라 연결 상태도 원래대로).
- [ ] **Step 4: 문서** — 로드맵 3.5단계 4번에 결과 `[추가]`, CLAUDE.md(타이머·루틴·지켜보기·Scheduler, 도우미 `ocr`, Google 옮기기·지우기·Tasks와 있으면 좋은 권한, `watch`·`gcal` 묶음), `docs/google-setup.md`(Tasks API) 고치고 커밋. 최종 리뷰를 고친 뒤 main에 합친다(사용자 결정 2026-12-07: 확인 없이 진행).

## 기록

- **평가** (2026-12-07, 실제 키, `EVAL_REPEAT=3`, 152문장): 첫 번째 449/456 — "치과 약속 하루 미뤄줘"가 0/3(AI가 일정 날짜를 몰라 옮길 날짜를 못 정함) → `moveEvent`에 `shiftMinutes`(규칙·AI 도구 모두)를 더함. 두 번째 454/456(평균 100%, 최저 99%), rule 255/255, ai 175/177, learned 24/24, 한 번 $0.041, 중앙값 $0.00022·1.75초, AI 오류 0. 틀린 두 문장(블로그 프로젝트 열어줘 2/3, 책 리뷰 사이트 열어줘 2/3)은 전에도 흔들리던 것.
- **OCR 손 확인** (Task 4): 콘솔 창 글자를 한국어로 맞게 읽음. 첫 요청 761ms(WinRT 올리기), 그 뒤 59ms. 이 PC의 OCR 언어 ko. 창을 닫으면 `exists` false, `ocr`은 "no window".
- **PC 확인** (2026-12-07, Claude, 가짜 음성으로 띄운 앱, `%APPDATA%\Haru` 백업 후 되돌림 — 해시 같음):
  - ① "1분 뒤에 하루시험 알려줘" → 1분 뒤 "알림: 하루시험 (08:37에 맞춤)", 30초 타이머는 +30.5초, "타이머 보여줘"·"타이머 취소해줘"(가장 최근 것). 앱을 끄고 알림 시각을 90초 넘겨 켜자 0.9초 만에 "놓친 알림: 하루시험 놓침(08:48)". 54초 늦게 켰을 때는 놓친 알림이 아니라 그냥 알림(기준 60초, 의도대로).
  - ② "매일 오전 8시 54분에 오늘 일정 보여줘" → 카드 "매일 08:54마다 이렇게 할까요?" → 만들기 → 08:54에 "'매일 08:54' 루틴 실행했어요 / 오늘 일정 보기 — 오늘 일정이 없어요". "루틴 보여줘"·"1번 루틴 지워줘" 통과. 단계가 명령이 아닌 말("하루시험 루틴 알려줘")은 "알아듣지 못해서 루틴을 만들지 않았어요".
  - ③ 다운로드: 처음에는 끝나지 않음 — 사용자 다운로드 폴더에 2026-11-27의 `env.download`가 남아 있어 계속 "받는 중"으로 봄. 10분 넘게 안 바뀐 받는 중 파일은 무시하게 고침(`STALE_PARTIAL_MS`, 테스트 2개). 고친 뒤 `하루시험.zip.crdownload` → `하루시험.zip` 이름을 바꾸고 9초 뒤 "다운로드 끝났어요: 하루시험.zip"(5초마다 보고 두 번 조용해야 끝). 시험 파일은 휴지통으로.
  - ④ Claude가 연 콘솔 창 "하루시험 창"을 앞에 두고 "이 창 닫히면 알려줘" → 창을 닫고 3.3초 뒤 "'하루시험 창' 창이 닫혔어요".
  - ⑤ 25초 뒤 "배송 완료"를 찍는 콘솔 창에 "배송 완료 뜨면 알려줘" → 찍힌 뒤 5초 안에 "'배송 완료'가 떴어요 — 하루시험 글자". 감시하는 15초 동안 하루 main과 도우미의 CPU 0.19초(한 코어의 약 1.2%).
  - ⑥ 지켜보는 동안 `history.jsonl`에 AI 호출 없음.
  - ⑦ "내일 오후 3시 하루시험 일정 잡아줘"(저장) → "하루시험 일정 4시로 옮겨줘"(카드 15:00 → 16:00, 옮기기) → "내일 일정 보여줘"에 16:00 하루시험 → "하루시험 일정 지워줘"(지우기) → "내일 일정이 없어요". Claude가 만든 시험 일정만 다룸.
  - ⑧ 지금 연결에는 Tasks 권한이 없어 "할 일에 하루시험 추가해줘"·"할 일 보여줘" 모두 "할 일 권한이 없어요. 트레이에서 Google을 다시 연결하고 '할 일' 항목도 체크해 주세요", 그 뒤 "오늘 일정 보여줘"는 그대로 됨(연결 유지). **권한 받기는 사용자 확인 필요**(로드맵 3단계 `[추가]` PC 확인 목록 ⑧).
  - 작은 것: 루틴 카드 제목 "매일 08:54마다"는 "매일 … 마다"가 겹침(최종 리뷰 뒤 판단).
