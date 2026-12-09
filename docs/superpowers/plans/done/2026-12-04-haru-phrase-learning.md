# 하루 3-3단계: 말투 학습 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI가 맞힌 표현을 틀("{} 날려" → 포트 끄기)로 기억해 다음부터 AI 없이 처리하고, AI도 모르면 후보 카드로 배우며, 실행 기록과 최근 본 프로젝트로 대상을 더 잘 맞힌다.

**Architecture:** 학습 로직은 Orchestrator(이미 430줄) 밖의 `app/src/main/learn/`에 둔다. `phrases.ts`(틀 만들기·맞추기, 순수 함수 + `memory.json` 저장), `history.ts`(`history.jsonl` 실행 기록, 통계·빈도), `candidates.ts`(후보 명령 만들기). Orchestrator는 `Deps.learning`으로 이것들을 받아 처리 순서(규칙 → 배운 표현 → AI → 후보 카드)를 잇는다. 최근 본 프로젝트는 `context/recentProjects.ts`가 5초마다 앞 창을 받아 계산하고 `resolveProject`의 새 인자로 들어간다.

**Tech Stack:** 기존(Electron, TypeScript, Vitest). 새 의존성 없음. AI 모델은 `claude-haiku-5-5` 유지(2026-12-04 사용자 결정).

**Spec:** `docs/superpowers/specs/2026-12-04-haru-phrase-learning-design.md` (상위: `2026-12-04-haru-ai-search-design.md`, `2026-12-01-haru-design.md` 5.4·5.8)

## Global Constraints

- 처리 순서: 확인·선택 답, "아니, ○○" 고치기 → 규칙 → 배운 표현 → AI → 후보 카드 → "아직 모르는 명령이에요". 규칙이 맞히고 성공한 말은 학습하지 않는다.
- 배운 표현으로 알아들어도 확인 카드는 지금과 똑같이 뜬다.
- `ai: false`(호출어 없이 통과한 말): 규칙 + 배운 표현까지만. AI·후보 카드는 쓰지 않는다.
- AI 답(검색·직접 답)은 학습하지 않고, 기록에는 받아쓴 문장 없이 `question`만 남긴다.
- 틀: 빈칸은 하나까지, 빈칸 종류는 `port` | `app` | `project`. 빈칸을 뺀 고정된 말(공백 제외)이 2글자 미만이면 배우지 않는다. 규칙 매처가 다른 명령으로 읽는 틀은 배우지 않는다. 키는 `${slot ?? 'none'}|${template}`. 프로젝트 빈칸만 비어도 맞는다.
- 틀에는 명령 종류와 빈칸(또는 고정값)만 담는다. 서버 스크립트, 선택, `reselect`는 담지 않는다.
- `learnedPhrases` 최대 500개(가장 오래 안 쓴 것부터 버림). `history.jsonl` 최근 2,000줄.
- 잊기·고치기 시간: `CORRECTION_TTL_MS`(30초). 최근 본 프로젝트: 5초마다 샘플, 최근 10분.
- 대상 프로젝트 순서: 말한 이름 > 앞의 VS Code 창 > 최근 본 프로젝트 > 마지막 프로젝트.
- 기록·배운 표현은 PC 밖으로 보내지 않는다. AI에는 받아쓴 말과 이름 목록만.
- 화면 표시는 모두 `orchestrator.notify()`를 거친다. 단위 테스트는 실제 API·PowerShell을 부르지 않는다.
- 검증: `npm test`, `npm run typecheck`, `npx electron-vite build`(app/에서). `npm run lint`는 기준 아님.

## Review Focus

1. Whisper가 같은 말을 다르게 적음("8,081 좀 날려줘." / "8081 날려") → 같은 틀로 맞는다. (Task 1 `variants match the same template`)
2. 배운 표현이 규칙 명령을 가로챔("서버 켜줘"가 배운 틀에도 맞음) → 규칙이 이긴다. (Task 6 `rule wins over learned phrase`)
3. TV 소리로 깬 말(`ai: false`)이 배운 포트 끄기 틀에 맞음 → 확인 카드가 뜨고 실행은 안 됨, 후보 카드는 안 뜸. (Task 6 `ai:false uses learned phrases but no candidate card`)
4. `learnedPhrases`가 없는 예전 `memory.json` → 빈 목록으로 시작. (Task 1 `memory defaults include learnedPhrases`)
5. `history.jsonl`에 깨진 줄이 있거나 쓰기가 실패함 → 그 줄은 건너뛰고 하루는 계속 동작. (Task 2 `bad lines are skipped`, `write failure does not throw`)

---

## 파일 구조

```
app/src/main/
  learn/phrases.ts        # normalizePhrase, makeTemplate, PhraseBook
  learn/history.ts        # HistoryLog (jsonl), stats, frequency
  learn/candidates.ts     # buildCandidates
  context/recentProjects.ts  # RecentProjects
  context/projects.ts     # resolveProject: recent 인자
  store/jsonStore.ts      # Memory.learnedPhrases
  commands/types.ts       # Intent misheard·learningStats, ActionId 'forget', PendingAction.choices 넓힘
  commands/matcher.ts     # "잘못 알아들었어", "얼마나 배웠어"
  ai/types.ts             # ExecIntent에서 새 Intent 제외
  ai/claudeInterpreter.ts # 도구 5개 추가
  orchestrator.ts         # Deps.learning, 처리 순서, 학습·잊기·후보 카드·기록
  index.ts                # 연결, 5초 샘플, AI 이름 목록 빈도 정렬
app/tests/learn/phrases.test.ts, history.test.ts, candidates.test.ts
app/tests/context/recentProjects.test.ts, projects.test.ts(확장)
app/tests/ai/claudeInterpreter.test.ts, commands/matcher.test.ts, commands/types.test.ts, orchestrator.test.ts (확장)
```

---

### Task 1: 틀 만들기·맞추기와 저장 (`learn/phrases.ts`)

**Files:**
- Create: `app/src/main/learn/phrases.ts`
- Modify: `app/src/main/store/jsonStore.ts`(Memory + `learnedPhrases`)
- Test: `app/tests/learn/phrases.test.ts`, `app/tests/store/jsonStore.test.ts`

**Interfaces:**
- Consumes: `parseKoreanNumber`(`commands/koreanNumber.ts`), `matchIntent`(`commands/matcher.ts`), `ExecIntent`(`ai/types.ts`), `JsonStore<Memory>`
- Produces:
  ```ts
  export type SlotKind = 'port' | 'app' | 'project'
  export type LearnedPhrase = {
    template: string            // 다듬은 문장, 빈칸은 '{}' ("{} 날려", "서버 띄워")
    kind: ExecIntent['kind']
    slot?: SlotKind
    fixed?: string | number     // 빈칸을 못 찾았을 때의 고정값
    learnedAt: number; lastUsedAt: number; uses: number
  }
  export type LearnedMatch = { key: string; intent: ExecIntent }
  export function normalizePhrase(text: string): string
  export function phraseKey(p: Pick<LearnedPhrase, 'template' | 'slot'>): string  // `${slot ?? 'none'}|${template}`
  export function makeTemplate(text: string, intent: ExecIntent, spokenName?: string):
    Omit<LearnedPhrase, 'learnedAt' | 'lastUsedAt' | 'uses'> | null
  export function matchPhrases(text: string, phrases: Record<string, LearnedPhrase>): LearnedMatch[]
  export class PhraseBook {
    constructor(memory: JsonStore<Memory>, now?: () => number)
    learn(text: string, intent: ExecIntent, spokenName?: string): string | null  // 저장한 키, 못 배우면 null
    match(text: string): LearnedMatch[]   // 맞은 것의 lastUsedAt·uses는 갱신하지 않음
    used(key: string): void               // lastUsedAt = now, uses + 1
    forget(key: string): void
    count(): number
  }
  export const MAX_PHRASES = 500
  ```
- `Memory.learnedPhrases: Record<string, LearnedPhrase>`, 기본 `{}`.

- [ ] **Step 1: 실패하는 테스트** (`tests/learn/phrases.test.ts`)

```ts
test('normalizePhrase strips punctuation, commas in numbers, 좀 and endings', () => {
  expect(normalizePhrase('8,081 좀 날려줘.')).toBe('8081 날려')
  expect(normalizePhrase('  서버  띄워 줄래? ')).toBe('서버 띄워')
  expect(normalizePhrase('패스믹스 열어봐요')).toBe('패스믹스 열어')
})
test('port slot', () => {
  expect(makeTemplate('8081 날려', { kind: 'killPort', port: 8081 }))
    .toEqual({ template: '{} 날려', kind: 'killPort', slot: 'port' })
  expect(makeTemplate('팔천팔십일번 날려줘', { kind: 'killPort', port: 8081 })?.template).toBe('{}번 날려')
})
test('app and project slots use spokenName', () => {
  expect(makeTemplate('디코 띄워봐', { kind: 'launchApp', app: 'Discord' }, '디코'))
    .toEqual({ template: '{} 띄워', kind: 'launchApp', slot: 'app' })
  expect(makeTemplate('패스믹스 서버 올려', { kind: 'startServer', project: 'Path Mix' }, '패스믹스'))
    .toEqual({ template: '{} 서버 올려', kind: 'startServer', slot: 'project' })
})
test('no value in text → fixed', () => {
  expect(makeTemplate('그거 꺼', { kind: 'killPort', port: 3000 }))
    .toEqual({ template: '그거 꺼', kind: 'killPort', fixed: 3000 })
  expect(makeTemplate('서버 좀 띄워', { kind: 'startServer' }))
    .toEqual({ template: '서버 띄워', kind: 'startServer' })
})
test('refuses short fixed text and rule-conflicting templates', () => {
  expect(makeTemplate('8081 꺼', { kind: 'checkPort', port: 8081 })).toBeNull()      // 고정 '꺼' 1글자
  expect(makeTemplate('3000번 포트 꺼줘', { kind: 'checkPort', port: 3000 })).toBeNull() // 규칙은 killPort
})
test('variants match the same template', () => {
  const book = phrasesWith('8081 날려', { kind: 'killPort', port: 8081 })
  for (const t of ['3000 날려', '3,000 좀 날려줘.', '삼천 날려']) {
    expect(matchPhrases(t, book)[0].intent).toEqual({ kind: 'killPort', port: 3000 })
  }
  expect(matchPhrases('70000 날려', book)).toEqual([])
})
test('project slot may be empty', () => {
  const book = phrasesWith('패스믹스 서버 올려', { kind: 'startServer', project: 'Path Mix' }, '패스믹스')
  expect(matchPhrases('블로그 서버 올려', book)[0].intent).toEqual({ kind: 'startServer', project: '블로그' })
  expect(matchPhrases('서버 올려', book)[0].intent).toEqual({ kind: 'startServer' })
})
test('same template for app and project keeps both', () => { /* '디스코드 열어봐'(app), '패스믹스 열어봐'(project) → 키 둘, matchPhrases('크롬 열어봐') 길이 2 */ })
test('longer fixed text first, then most recently used', () => { /* '{} 날려'와 '{} 다 날려'가 둘 다 맞으면 뒤가 먼저 */ })
test('PhraseBook learn/forget/used and cap 500 drops least recently used', () => { /* now 주입 */ })
```
(`phrasesWith`는 테스트 안의 작은 도우미: `makeTemplate` + 시각 0으로 Record 만듦.) `jsonStore.test.ts`: `memory defaults include learnedPhrases`(기본값 기대에 `learnedPhrases: {}` 추가).

- [ ] **Step 2:** `npx vitest run tests/learn/phrases.test.ts tests/store` → FAIL
- [ ] **Step 3: 구현.** 다듬기: 끝에서 반복해 떼는 말 `해줘|해 줘|줘|줄래|해봐|봐|요`, 낱말 `좀`은 어디서든 뺌, 문장부호 `[.,?!~]`, 숫자 사이 쉼표. 포트 찾기: 공백으로 나눈 토큰에서 앞쪽 숫자·한글숫자 부분(`/^([0-9]+|[일이삼사오육칠팔구십백천만영공]+)(.*)$/`)을 `parseKoreanNumber`로 바꿔 같은 수면 그 부분을 `{}`로. 맞추기는 틀을 정규식으로(`{}` → `(\S+)`, 프로젝트 빈칸은 `{} ` 앞뒤 공백 포함 선택적), 비교 대상도 `normalizePhrase`.
- [ ] **Step 4:** 같은 명령 → PASS, `npm run typecheck`
- [ ] **Step 5: Commit** `feat(learn): learned phrase templates with one slot`

---

### Task 2: 실행 기록 (`learn/history.ts`)

**Files:**
- Create: `app/src/main/learn/history.ts`
- Test: `app/tests/learn/history.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type HandledBy = 'rule' | 'learned' | 'ai' | 'card' | 'none'
  export type HistoryResult = 'ok' | 'miss' | 'asked' | 'cancel' | 'corrected' | 'forgot' | 'error' | 'unknown' | 'question'
  export type HistoryEntry = {
    at: number; text: string | null; source: 'hotkey' | 'wake'; by: HandledBy
    kind?: string; value?: string | number; project?: string; result: HistoryResult
  }
  export const MAX_HISTORY = 2000
  export class HistoryLog {
    constructor(file: string, now?: () => number)
    record(e: Omit<HistoryEntry, 'at'>): void        // 던지지 않음
    recent(): HistoryEntry[]                          // 깨진 줄은 건너뜀
    noAiRate(days: number): number | null             // by ∈ {rule, learned} / by ∈ {rule, learned, ai, card}, 없으면 null
    frequency(): { kinds: Map<string, number>; projects: Map<string, number>; apps: Map<string, number> }
  }
  ```
  `apps`는 `kind === 'launchApp'`인 줄의 `value`.

- [ ] **Step 1: 실패하는 테스트:** `records and reads back`(임시 폴더), `question keeps no text`(record에 text를 줘도 `result: 'question'`이면 저장된 text는 null), `bad lines are skipped`, `write failure does not throw`(폴더 자리에 파일을 둬서 쓰기 실패), `keeps the last 2000 lines`(2,050번 record → 2,000), `noAiRate counts only last N days`, `frequency counts kinds, projects and apps`.
- [ ] **Step 2:** 실패 확인 → **Step 3: 구현.** `fs.appendFileSync`, 줄 수가 `MAX_HISTORY`의 1.25배를 넘으면 뒤 2,000줄만 다시 씀(임시 파일 + rename). 읽기는 매번 파일에서(작음).
- [ ] **Step 4:** PASS, typecheck
- [ ] **Step 5: Commit** `feat(learn): local command history`

---

### Task 3: 후보 명령 (`learn/candidates.ts`)

**Files:**
- Create: `app/src/main/learn/candidates.ts`
- Test: `app/tests/learn/candidates.test.ts`

**Interfaces:**
- Consumes: `parseKoreanNumber`, `normalizeName`(`context/projects.ts`), `ExecIntent`, `HistoryLog.frequency()` 결과 모양
- Produces:
  ```ts
  export type Candidate = { label: string; intent: ExecIntent }
  export type CandidateContext = {
    projects: string[]; apps: string[]           // 프로젝트 이름, 바로가기 이름 + 별명 키
    kinds: Map<string, number>                    // 명령 종류 빈도
  }
  export function buildCandidates(text: string, ctx: CandidateContext): Candidate[]  // 최대 4개
  ```
- 문구: 포트 `${n}번 포트 확인` / `${n}번 포트 끄기`, 프로젝트 `${name} 열기`·`${name} 서버 켜기`·`${name} 테스트`·`${name} 서버 끄기`(빈도순), 앱 `${name} 켜기`, 값 없음 `서버 켜기`·`서버 로그 보기`·`테스트 돌리기`(빈도 상위, 빈도가 0이면 넣지 않음).

- [ ] **Step 1: 실패하는 테스트:** `number gives port check and kill`('8081 날려' → 첫 둘이 checkPort·killPort 8081), `number out of range is ignored`, `project name gives project commands ordered by frequency`, `app name gives launch`, `no values uses frequent plain commands`, `no values and no history → []`, `at most 4`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** PASS, typecheck
- [ ] **Step 5: Commit** `feat(learn): candidate commands for unknown speech`

---

### Task 4: 최근 본 프로젝트

**Files:**
- Create: `app/src/main/context/recentProjects.ts`
- Modify: `app/src/main/context/projects.ts`(`resolveProject`)
- Test: `app/tests/context/recentProjects.test.ts`, `app/tests/context/projects.test.ts`

**Interfaces:**
- Consumes: `projectFromVSCodeTitle`, `ForegroundInfo`
- Produces:
  ```ts
  export const SAMPLE_MS = 5_000
  export const RECENT_WINDOW_MS = 600_000
  export class RecentProjects {
    sample(fg: ForegroundInfo, now: number): void   // VS Code 창이면 그 프로젝트 이름에 SAMPLE_MS를 더함
    mostViewed(now: number): string | null           // 최근 10분 합이 가장 큰 이름
  }
  ```
  `resolveProject(spoken, fg, lastProject, projects, aliases = {}, recent: string | null = null)`: 앞 VS Code 창 다음, `lastProject` 전에 `recent`(이름, `normalizeName` 일치)를 본다.

- [ ] **Step 1: 실패하는 테스트:** `sums time per project in the last 10 minutes`, `old samples drop out`, `non VS Code windows are ignored`, `null when nothing viewed`, (projects) `recent wins over lastProject`, `front VS Code wins over recent`, `unknown recent name falls through to lastProject`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현(창 제목은 저장하지 않고 이름과 시각만) → **Step 4:** PASS, typecheck
- [ ] **Step 5: Commit** `feat(context): pick the recently viewed project when none is named`

---

### Task 5: 새 말·버튼과 AI 도구 넓히기

**Files:**
- Modify: `app/src/main/commands/types.ts`, `commands/matcher.ts`, `ai/types.ts`, `ai/claudeInterpreter.ts`
- Test: `tests/commands/matcher.test.ts`, `tests/commands/types.test.ts`, `tests/ai/claudeInterpreter.test.ts`

**Interfaces:**
- Produces:
  - Intent 추가: `{ kind: 'misheard' }`("잘못 알아들었어", "잘못 들었어", "그거 아니야"), `{ kind: 'learningStats' }`("얼마나 배웠어", "뭐 배웠어"). matcher에서 YES/NO 다음, 포트 규칙 전에.
  - `ExecIntent = Exclude<Intent, { kind: 'confirm' | 'choose' | 'misheard' | 'learningStats' }>`
  - `ActionId`에 `'forget'`, `isActionId`가 받음.
  - `PendingAction.choices?: (() => Promise<Presentation | ToolOutcome>)[]`(기존 호출자는 그대로 컴파일됨).
  - `buildTools`: 프로젝트 도구에 `runTests`·`runBuild`·`showTestLogs`·`stopTests`(설명: 테스트를 돌린다 / 빌드한다 / 테스트·빌드 로그를 보여 준다 / 돌고 있는 테스트·빌드를 멈춘다), 인자 없는 `showClaude`(Claude 데스크톱 앱 창을 앞으로 가져온다). `toIntent`도 받게.
- [ ] **Step 1: 실패하는 테스트:** (matcher) 위 문장 5개, `아니 still confirm no`, `서버 켜줘 still startServer`. (types) `isActionId accepts forget`. (interpreter) `buildTools has test and claude tools`, `tool_use runTests with project → intent`, `tool_use showClaude → intent`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현. `handleTranscript`는 `match` 결과를 `run(ExecIntent)`에 넘기므로, `confirm`·`choose` 분기 옆에 `misheard`·`learningStats` 분기를 임시로 둔다(말풍선 "아직 준비 중이에요", Task 6에서 바꿈).
- [ ] **Step 4:** `npm test`, typecheck
- [ ] **Step 5: Commit** `feat: misheard and learning-stats phrases; AI can pick test, build and Claude tools`

---

### Task 6: Orchestrator에 학습 연결

**Files:**
- Modify: `app/src/main/orchestrator.ts`
- Test: `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 1 `LearnedMatch`, Task 2 `HistoryEntry`(omit at), Task 3 `Candidate`, Task 5 새 Intent·`'forget'`·넓힌 `choices`
- Produces:
  ```ts
  export type Learning = {
    match: (text: string) => LearnedMatch[]
    learn: (text: string, intent: ExecIntent, spokenName?: string) => string | null
    used: (key: string) => void
    forget: (key: string) => void
    candidates: (text: string) => Promise<Candidate[]>
    record: (e: Omit<HistoryEntry, 'at'>) => void
    stats: () => { phrases: number; noAiRate: number | null }   // noAiRate: 최근 7일
  }
  // Deps에 learning?: Learning (없으면 지금과 똑같이 동작)
  // handleTranscript(text, opts: { ai?: boolean; source?: 'hotkey' | 'wake' } = {})
  ```
- 동작(설계 문서의 처리 순서, 학습·잊기·후보 카드 절 그대로):
  - 규칙이 `null`이거나 `miss`면 `learning.match` 결과를 차례로 실행. 앱·프로젝트가 `miss`면 다음 것, 모두 miss면 첫 miss(규칙 miss가 있으면 그것)를 들고 AI로. 맞으면 `used(key)`, `launchApp`·`openProject`는 `lastAi`도 세팅, `lastLearned = { key, at, shown }`(다른 표시가 뜨면 버림).
  - 배운 표현의 결과가 확인 카드면 카드 `actions`에 `{ id: 'forget', label: '잘못 알아들었어' }`를 더하고 pending에 그 키를 둔다.
  - AI `intent` 성공 시 `learn(text, intent, spokenName)`. 단 규칙이 같은 kind로 miss였으면(별명 경우) 틀은 배우지 않는다. 바로 실행은 `ok`이거나 miss·오류가 아니면 배움, 확인 카드는 `answer(true)`·`choose`에서 배움(pending에 "받아들이면 배울 것"). 노트: 별명을 배웠으면 지금 문구, 아니고 틀을 배웠으면 `· '${원문}'${eul} 기억했어요`, 둘 다 아니면 앱·프로젝트만 `· AI가 알아들었어요`.
  - 후보 카드: AI `unknown`·`noKey`(첫 안내 뒤)·`failed` 그리고 `ai !== false`일 때. 후보가 있으면 카드 제목 `'${text}'${eul} 못 알아들었어요`, 행 `${i+1}번` / label, `choices`는 후보 실행(결과가 확인 카드면 이어서 띄움), 액션 `pick:i` + `no`. 고르면 `learn(text, 후보.intent)`. 후보가 없으면 miss 문구 → "아직 모르는 명령이에요". `failed`는 후보가 없을 때만 "AI가 응답하지 않아요".
  - 잊기: `misheard` 또는 `'forget'` → pending이 배운 표현 카드면 취소 + `forget` + "그 말은 잊을게요". pending이 없고 `lastLearned`가 30초 안이면 `forget` + 같은 말풍선. 아니면 "잊을 게 없어요". 맨 "아니"(confirm no)는 pending이 없고 `lastLearned`가 30초 안이면 잊기, 아니면 지금처럼.
  - `learningStats` → `배운 표현 ${n}개, 최근 7일 AI 없이 처리한 비율 ${p}%`(비율이 null이면 앞부분만).
  - 기록: 말 하나마다 `record` 한 번(`by`, `result`, `kind`, `value`, `project`). 취소·잊기·고침은 `text: null`로 따로 한 줄. 답(`answer`)은 `result: 'question'`.
- [ ] **Step 1: 실패하는 테스트** (가짜 `learning`·interpreter):
  - `learned phrase runs without AI`(interpreter 안 불림, `used` 불림)
  - `rule wins over learned phrase`
  - `learned app miss tries the next match, then AI`
  - `AI intent is learned when run`, `AI killPort is learned only after yes`, `not learned after cancel`
  - `rule miss with same kind learns alias but not template`
  - `learned note on bubble`
  - `candidate card when AI does not know; picking runs and learns`, `candidate leads to confirm card`
  - `no key → notice once, then candidate card`
  - `ai:false uses learned phrases but no candidate card`
  - `misheard forgets the last learned phrase within 30s`, `bare 아니 forgets when nothing pending`, `forget button on learned confirm card cancels and forgets`, `잊을 게 없어요`
  - `learningStats bubble`
  - `records one entry per utterance with by and result`, `answer recorded as question`
  - `without learning deps behaves as before`(기존 테스트 전부)
- [ ] **Step 2:** `npx vitest run tests/orchestrator.test.ts` → FAIL
- [ ] **Step 3: 구현.** 학습 관련 상태·분기가 길어지면 `orchestrator.ts` 안에서 private 메서드(`viaLearned`, `offerCandidates`, `forgetLast`)로 나눈다.
- [ ] **Step 4:** `npm test`, typecheck
- [ ] **Step 5: Commit** `feat: learn phrases from AI and candidate cards, forget on request`

---

### Task 7: 앱 연결과 문서

**Files:**
- Modify: `app/src/main/index.ts`, `CLAUDE.md`, `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`

**Interfaces:**
- Consumes: Task 1~6 전부.
- 연결:
  - `const phrases = new PhraseBook(memory)`, `const history = new HistoryLog(path.join(app.getPath('userData'), 'history.jsonl'))`.
  - `learning.candidates` = `buildCandidates(text, { projects, apps: [...shortcutNames, ...Object.keys(APP_ALIASES), ...Object.keys(memory.get().appAliases)], kinds: history.frequency().kinds })`.
  - `learning.stats` = `{ phrases: phrases.count(), noAiRate: history.noAiRate(7) }`.
  - `aiContext`: 앱·프로젝트 이름을 `history.frequency()`의 빈도 내림차순으로 정렬(같으면 지금 순서).
  - `const recent = new RecentProjects()`; `setInterval(() => void foreground().then((fg) => recent.sample(fg, Date.now())), SAMPLE_MS)`, 종료할 때 정리. `resolveProject` 호출에 `recent.mostViewed(Date.now())`.
  - 음성 경로 `handleTranscript(route.text, { ai: route.ai, source: e.source })`.
- [ ] **Step 1:** 연결.
- [ ] **Step 2:** `npm test`, `npm run typecheck`, `npx electron-vite build` 통과.
- [ ] **Step 3: 문서.** CLAUDE.md 구조 절의 명령 흐름에 "규칙 → 배운 표현(`learn/phrases.ts`, `memory.json`의 `learnedPhrases`) → AI → 후보 카드", 실행 기록 `%APPDATA%\Haru\history.jsonl`, 대상 프로젝트 순서(최근 본 프로젝트)를 더하고 "현재 상태"에 3-3을 적는다. 로드맵 3-3 `[추가]` 아래에 "구현 완료, 실제 확인은 키를 넣은 뒤 3-1 Task 5와 함께 (날짜)"와 아래 확인 목록을 적는다.
- [ ] **Step 4: Commit** `feat: wire phrase learning, history and recent projects; docs`

**키를 넣은 뒤 PC에서 확인할 것(로드맵에 옮겨 적음):** "8081 날려" → AI → 확인 카드 → 응 → 기억 노트, 다시 "3000 날려" → 콘솔에 `ai usage` 없음. "잘못 알아들었어"로 지워지는지. 키 없이 모르는 말 → 후보 카드 → "1번" → 다음부터 바로 처리. VS Code로 프로젝트를 보다 크롬으로 넘어가 "서버 켜줘" → 그 프로젝트. "얼마나 배웠어?".
