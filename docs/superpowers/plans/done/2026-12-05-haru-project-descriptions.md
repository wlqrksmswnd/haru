# 하루 3-2 나머지: 프로젝트 한 줄 설명과 테스트 실패 AI 요약 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 프로젝트마다 한 줄 설명을 만들어 두고 "플레이리스트 만드는 프로젝트 열어줘"처럼 설명으로 부를 수 있게 한다. 빌드·테스트가 실패하면 AI가 에러를 한두 줄로 요약해 결과 카드 맨 위에 붙인다.

**Architecture:** 두 기능 모두 3-1의 Claude API 클라이언트(`new Anthropic()`, 모델 `claude-haiku-5-5`)를 쓰는 짧은 한 번짜리 호출이다. 공통 도우미 `ai/oneShot.ts`가 "시스템 글 + 사용자 글 → 글 한 덩어리 또는 null"을 맡는다. 설명은 하루가 켜질 때 조용히 만들어 `memory.json`에 두고, AI 해석에 넘기는 프로젝트 목록에 붙인다. AI가 설명으로 프로젝트를 골랐다고 표시하면(`sure: false`) 오케스트레이터가 "○○ 말하는 거죠?" 확인 카드를 띄우고, "응"이면 실행하고 그 표현을 프로젝트 별명으로 저장한다.

**Tech Stack:** Electron + TypeScript, `@anthropic-ai/sdk`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-haru-dev-flow-design.md`의 "2. 빌드·테스트"(AI 요약 문단)와 "4. 프로젝트 한 줄 설명". 전체 설계 `2026-12-01-haru-design.md` 5.8.

**브랜치:** `main`에서 `feat/project-descriptions`를 만들어 작업한다.

## Global Constraints

- 모델은 `ai/claudeInterpreter.ts`의 `MODEL`(`claude-haiku-5-5`), 시간 제한은 `AI_TIMEOUT_MS`(15초), SDK 재시도 0(`maxRetries: 0`). 키는 SDK 기본(`ANTHROPIC_API_KEY`)이고 하루는 저장하지 않는다.
- AI에 보내는 것(사용자 결정): 설명을 만들 때만 README 처음 3~5줄과 `package.json`의 `name`·`description`. 테스트 실패 요약 때만 에러 줄. 경로·다른 파일 내용은 보내지 않는다.
- 설명은 하루가 켜질 때 조용히, 새 프로젝트와 README·package.json이 바뀐 프로젝트만 만든다(파일 수정 시각). README가 없으면 `package.json`의 `description`을 그대로 쓰고(AI 안 부름), 그것도 없으면 설명 없음. 키가 없으면 만들지 않는다.
- 설명으로 찾기는 프로젝트를 쓰는 모든 명령(열기, 서버 켜기·끄기·다시 켜기, 로그, 빌드·테스트)에 적용된다. 애매하면 실행하지 않고 "○○ 말하는 거죠?" 확인 카드. "응"이면 실행하고 쓴 표현을 프로젝트 별명으로 저장한다.
- 키가 없거나 AI가 실패하면 요약 없이 지금처럼 에러 줄만 보여 준다. 말풍선·알림을 따로 띄우지 않는다.
- OS·네트워크 호출은 주입 가능해야 한다: 테스트는 가짜 클라이언트·가짜 파일만 쓴다.

## Review Focus

1. README 첫 줄들이 배지·HTML·빈 줄뿐(`[![build](…)]`, `<p align="center">`) → 그런 줄은 건너뛰고 글이 있는 줄만 보낸다. 글 줄이 없으면 README가 없는 것처럼 처리. (Task 2 테스트)
2. `package.json`이 깨졌거나 이상한 모양 → 그 정보만 없는 것으로 치고 죽지 않는다. (Task 2 테스트)
3. AI가 여러 줄·긴 글·따옴표로 감싼 답을 줌 → 첫 줄만, 앞뒤 따옴표를 떼고 60자로 자른다. 빈 답이면 null. (Task 1 테스트)
4. 설명을 만드는 도중 키가 없다고 나옴 → 남은 프로젝트에 더 부르지 않고 조용히 멈춘다. 다음 실행에 다시 시도한다. (Task 2 테스트)
5. AI가 `sure: false`인데 프로젝트를 고르지 않음(지금 프로젝트) → 묻지 않고 지금처럼 실행. (Task 4 테스트)

---

### Task 1: 한 번짜리 AI 호출과 테스트 실패 요약

**Files:**
- Create: `app/src/main/ai/oneShot.ts`, `app/tests/ai/oneShot.test.ts`
- Modify: `app/src/main/tools/taskRunner.ts`, `app/tests/tools/taskRunner.test.ts`, `app/src/main/index.ts`

**Interfaces:**
- Produces:
  - `type AskText = (system: string, user: string, maxTokens: number) => Promise<string | null>` — 키 없음·실패·거절·빈 답이면 null, 예외를 던지지 않는다. 키 없음이면 `onNoKey`를 한 번 부른다.
  - `createAskText(make: () => Pick<Anthropic, 'messages'>, onNoKey?: () => void): AskText` (`ai/oneShot.ts`). `messages.create({model: MODEL, max_tokens, output_config: {effort: 'low'}, system, messages: [{role:'user', content: user}]}, {timeout: AI_TIMEOUT_MS, maxRetries: 0})`. 오류 구분은 `claudeInterpreter.ts`와 같다(`AuthenticationError`·`CredentialsError` → 키 없음).
  - `firstLine(text: string, max: number): string | null` (`ai/oneShot.ts`) — 첫 비어 있지 않은 줄, 앞뒤 `"'“”` 제거, `max`자에서 자름, 비면 null.
  - `summarizeFailure(ask: AskText, lines: string[]): Promise<string | null>` (`ai/oneShot.ts`) — 에러 줄을 최대 40줄·3,000자까지 보내고, 답의 `firstLine(…, 80)`.
  - `TaskRunner` 생성자 끝에 선택 인자 `summarize?: (lines: string[]) => Promise<string | null>`.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `oneShot.test.ts`
    - `firstLine('\n  "유튜브 플레이리스트 웹앱"\n둘째 줄', 60)` → `'유튜브 플레이리스트 웹앱'`. `firstLine('가'.repeat(100), 60)` 길이 60. `firstLine('  \n', 60)` → null.
    - `createAskText`에 가짜 `messages.create`가 `{content:[{type:'text',text:'답'}], stop_reason:'end_turn'}`을 주면 `'답'`. 호출 인자의 `model`이 `MODEL`, 두 번째 인자가 `{timeout: AI_TIMEOUT_MS, maxRetries: 0}`.
    - `make`가 던지면 null이고 `onNoKey` 1번. `create`가 `new Anthropic.AuthenticationError(...)`를 던져도 null·`onNoKey`. 다른 오류는 null이고 `onNoKey` 안 부름. `stop_reason: 'refusal'`이면 null.
    - `summarizeFailure`: 50줄을 주면 사용자 글에 40줄만 들어가고, 답 `'타입 오류: foo가 없음\n자세히…'` → `'타입 오류: foo가 없음'`.
  - `taskRunner.test.ts`
    - `summarize` 가짜가 `'foo 테스트에서 값이 다름'`을 주면 실패 카드의 첫 행이 `{ label: 'AI', value: 'foo 테스트에서 값이 다름' }`이고, `summarize`가 받은 줄은 실패한 부분의 출력 줄이다(통과한 부분 줄은 없음).
    - `summarize`가 null이거나 reject하면 카드는 지금과 같다(AI 행 없음).
    - 모두 통과하면 `summarize`를 부르지 않는다.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ai/oneShot.test.ts tests/tools/taskRunner.test.ts` → 새 테스트 FAIL.
- [ ] **Step 3: 구현**
  - `oneShot.ts` 시스템 글(요약): "개발자가 돌린 테스트·빌드가 실패했다. 아래 에러 줄을 보고 무엇이 왜 실패했는지 한국어 한 줄(40자 안팎)로만 말한다. 추측이면 '~인 듯'으로 끝낸다." `max_tokens` 150.
  - `TaskRunner`: 부분마다 출력 줄을 `PartResult`에 보관(`lines`)하고, `finish()`에서 실패가 있고 `summarize`가 있으면 실패한(시작 실패 제외) 부분들의 줄을 이어 붙여 넘긴 뒤 결과를 기다려 카드를 만든다. 요약 대기 중 같은 프로젝트의 새 실행이 시작돼도 이 결과는 그대로 알린다(지금 `finish`와 같음).
  - `index.ts`: `const askText = createAskText(() => new Anthropic())`, `new TaskRunner(…, notifyWhenFree, undefined, undefined, (lines) => summarizeFailure(askText, lines))`.
- [ ] **Step 4: 통과 확인** — `npm test` 전체 PASS, `npm run typecheck` 오류 0.
- [ ] **Step 5: 커밋** — `feat(tasks): one-line AI summary on a failed build or test`

### Task 2: 프로젝트 설명 만들기와 저장

**Files:**
- Create: `app/src/main/context/projectInfo.ts`, `app/src/main/context/descriptions.ts`, `app/tests/context/projectInfo.test.ts`, `app/tests/context/descriptions.test.ts`
- Modify: `app/src/main/store/jsonStore.ts`(`Memory`), `app/src/main/ai/oneShot.ts`, `app/src/main/index.ts`

**Interfaces:**
- Consumes: Task 1의 `AskText`, `firstLine`.
- Produces:
  - `Memory.projectDescriptions: Record<string, { text: string | null; mtime: number }>` (키는 프로젝트 경로, 기본 `{}`).
  - `type ProjectSource = { readme: string[]; name?: string; description?: string; mtime: number }`
  - `readProjectSource(dir: string): ProjectSource` (`context/projectInfo.ts`) — `README.md`·`readme.md`·`README`(맨 위만) 중 처음 것에서 글 줄 최대 5줄, `package.json`의 문자열 `name`·`description`. `mtime`은 두 파일 중 큰 수정 시각(없으면 0). 파일을 못 읽거나 JSON이 깨져도 던지지 않는다.
  - `isTextLine(line: string): boolean` — 빈 줄, `[![`·`![`로 시작하는 배지·그림, `<`로 시작하는 HTML, `---`·`===` 같은 구분선은 false. `# 제목`은 `#`을 떼고 글로 친다.
  - `describeProject(ask: AskText, src: ProjectSource): Promise<string | null>` (`ai/oneShot.ts`) — README 글 줄이 없으면 AI 없이 `src.description ?? null`. 있으면 AI 답의 `firstLine(…, 60)`.
  - `refreshDescriptions(projects: Project[], memory: JsonStore<Memory>, describe: (src: ProjectSource) => Promise<string | null>, read?: (dir: string) => ProjectSource, keyMissing?: () => boolean): Promise<number>` (`context/descriptions.ts`) — 저장된 `mtime`이 같으면 건너뛰고, 다르면 차례로 만들어 하나씩 저장한다. `keyMissing()`이 true가 되면 그 프로젝트는 저장하지 않고 멈춘다. 반환값은 새로 저장한 수.
  - `descriptionsOf(projects: Project[], memory: Memory): Record<string, string>` — 프로젝트 이름 → 설명(설명이 있는 것만).

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `projectInfo.test.ts`(tmp 폴더)
    - README `"<p align=\"center\">\n[![ci](x)](y)\n\n# Path Mix\n유튜브 플레이리스트를 섞어 주는 웹앱\n…"` → `readme`가 `['Path Mix', '유튜브 플레이리스트를 섞어 주는 웹앱', …]`(최대 5개).
    - `package.json`이 `{"name":"path-mix","description":"섞기"}` → `name`·`description`. `package.json`이 `{깨짐`이면 둘 다 없고 던지지 않는다. `description`이 숫자면 없음.
    - 둘 다 없으면 `{ readme: [], mtime: 0 }`.
  - `descriptions.test.ts`(가짜 `read`·`describe`, 실제 `JsonStore`는 tmp 파일)
    - 처음: 두 프로젝트 모두 `describe` 호출, 저장 `{text, mtime}`. 반환 2.
    - 다시(같은 `mtime`): `describe` 안 부름. 반환 0. 한 프로젝트 `mtime`만 바뀌면 그것만.
    - `describe`가 null → `{ text: null, mtime }`로 저장(다음에 다시 안 부름).
    - `keyMissing`이 첫 호출 뒤 true → 첫 프로젝트는 저장하지 않고 두 번째는 부르지 않는다. 반환 0.
    - `descriptionsOf`: 목록에 없는 경로의 설명은 빠지고, `text: null`도 빠진다.
  - `oneShot.test.ts`에 추가: `describeProject`가 README 글 줄 없고 `description: '섞기'`면 `ask`를 부르지 않고 `'섞기'`. README가 있으면 사용자 글에 README 줄·`name`·`description`이 들어가고 경로는 없다.
- [ ] **Step 2: 실패 확인** — 새 테스트 FAIL.
- [ ] **Step 3: 구현**
  - 설명 시스템 글: "개발자의 프로젝트 README 앞부분과 package.json 정보를 보고, 이 프로젝트가 무엇인지 한국어 한 줄(25자 안팎, 명사로 끝남, 예: '유튜브 플레이리스트 섞는 웹앱')로만 답한다." `max_tokens` 100.
  - `index.ts`: 창을 띄운 뒤 `void refreshDescriptions(listProjects(config.get().projectRoots), memory, (s) => describeProject(askText, s), readProjectSource, () => noKey)`; `createAskText`의 `onNoKey`가 `noKey = true`로 바꾼다. 끝나면 `[haru] descriptions +N` 로그. 실패는 로그만.
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(projects): one-line project descriptions made at startup`

### Task 3: AI 해석에 설명 붙이기와 확신 값

**Files:**
- Modify: `app/src/main/ai/types.ts`, `app/src/main/ai/claudeInterpreter.ts`, `app/tests/ai/claudeInterpreter.test.ts`, `app/src/main/index.ts`

**Interfaces:**
- Consumes: Task 2의 `descriptionsOf`.
- Produces:
  - `AiContext`에 `descriptions?: Record<string, string>`(프로젝트 이름 → 설명).
  - `AiResult`의 intent 모양에 `unsure?: true`.
  - 프로젝트 도구 입력에 `sure: boolean`(설명: "사용자가 프로젝트 이름을 말했거나 지금 프로젝트면 true, 설명만 듣고 골랐으면 false"). 스키마의 `required`는 지금처럼 빈 배열.

- [ ] **Step 1: 실패하는 테스트 쓰기** (`claudeInterpreter.test.ts`)
  - `buildTools({apps:[], projects:['Path Mix','blog'], descriptions:{'Path Mix':'유튜브 플레이리스트 섞는 웹앱'}})`의 `openProject` 도구 `project.description`에 `Path Mix: 유튜브 플레이리스트 섞는 웹앱`이 들어 있고, `enum`은 이름 두 개 그대로. 설명 없는 `blog`는 설명 목록에 없음.
  - `descriptions`가 없으면 `project.description`이 지금과 같다(캐시가 깨지지 않게).
  - 모든 프로젝트 도구에 `sure` 속성(type `boolean`)이 있다.
  - `parseResponse`: `openProject {project:'Path Mix', sure:false, spokenName:'플레이리스트 만드는 거'}` → `{kind:'intent', intent:{kind:'openProject', project:'Path Mix'}, spokenName:'플레이리스트 만드는 거', unsure:true}`. `sure: true`나 `sure` 없음 → `unsure` 없음.
  - `systemPrompt()`에 설명으로 고를 때 `sure: false`로 하라는 줄이 있다(`'sure'` 포함).
- [ ] **Step 2: 실패 확인**.
- [ ] **Step 3: 구현** — 설명 목록은 `프로젝트 설명: 이름1: 설명1 / 이름2: 설명2` 한 줄로 기존 description 뒤에 붙인다. 시스템 글 7번: "프로젝트 이름 대신 하는 일로 말하면 설명 목록에서 가장 맞는 것을 고르고 sure를 false로 한다. 맞는 것이 없으면 '모르겠음'." `index.ts`의 `aiContext()`에 `descriptions: descriptionsOf(listProjects(...), memory.get())`.
- [ ] **Step 4: 통과 확인**.
- [ ] **Step 5: 커밋** — `feat(ai): project descriptions in the AI context, unsure picks`

### Task 4: 애매한 프로젝트는 묻고 별명으로 기억

**Files:**
- Modify: `app/src/main/orchestrator.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 3의 `AiResult.unsure`.
- Produces: 없음(오케스트레이터 내부).

- [ ] **Step 1: 실패하는 테스트 쓰기** (`aiSetup` 사용)
  - AI가 `openProject {project:'blog'}`·`unsure`·`spokenName '글 쓰는 거'` → 아무것도 실행하지 않고 카드 `title: "'blog' 말하는 거죠?"`(네/아니요 버튼)가 뜬다. "응" → `openProject` 실행, `learnAlias('project', '글 쓰는 거', 'blog')`, 결과에 `'글 쓰는 거'를 기억했어요` 메모. "아니" → 실행·별명 없음.
  - 같은 경우 `startServer`여도 카드 → "응"이면 서버 켜기 실행과 별명 저장.
  - `unsure`인데 `project`가 없음(지금 프로젝트) → 카드 없이 지금처럼 실행.
  - `unsure`인데 `spokenName`이 없거나 프로젝트 이름과 같음(`normalizeAlias`) → 카드는 뜨고, "응"이면 실행만(별명 없음).
  - 카드에서 "응"했는데 실행 결과가 miss → 별명 저장 안 함.
- [ ] **Step 2: 실패 확인**.
- [ ] **Step 3: 구현** — `runAi` 맨 앞에서 `unsure && 'project' in intent && intent.project`이면 `this.show({ confirm: { prompt, run } })`로 확인을 띄운다. `run`은 `this.run(intent)` 뒤 `didWork`면 별명을 저장하고 메모를 붙인 `Presentation`을 돌려준다(확인 대기·30초 만료·후속 듣기는 기존 그대로). 실행 기록에는 `by: 'ai'`, 결과 `asked`로 남긴다.
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`, `npx electron-vite build`.
- [ ] **Step 5: 커밋** — `feat(ai): ask before running a project picked by its description`

### Task 5: 문서와 PC 확인

**Files:**
- Modify: `CLAUDE.md`(명령 흐름에 설명·요약, 저장소에 `projectDescriptions`, AI에 보내는 것), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`(3단계 `[추가] 프로젝트 한 줄 설명과 테스트 실패 AI 요약`에 결과)

- [ ] **Step 1: 문서 고치기**.
- [ ] **Step 2: 전체 검증** — `app/`에서 `npm test`, `npm run typecheck`, `npx electron-vite build`.
- [ ] **Step 3: PC 확인 목록을 사용자에게 전달** (키를 넣고 `npm run dev`)
  1. 로그에 `[haru] descriptions +N`이 나오는지, 다시 켜면 `+0`인지. `%APPDATA%\Haru\memory.json`의 `projectDescriptions`가 프로젝트를 잘 설명하는지.
  2. 이름 대신 설명으로 "하루야, 플레이리스트 섞는 거 열어줘" → "'Path Mix' 말하는 거죠?" 카드 → "응" → 열리고 기억. 같은 말을 다시 하면 바로 열리는지.
  3. 일부러 테스트 하나를 깨고 "테스트 돌려줘" → 실패 카드 맨 위에 AI 한 줄 요약. 고친 뒤 되돌린다.
  4. 키를 빼고 실행해도 설명·요약 없이 지금처럼 동작하는지(오류 말풍선 없음).
- [ ] **Step 4: 커밋** — `docs: project descriptions and failure summaries in CLAUDE.md and roadmap`
