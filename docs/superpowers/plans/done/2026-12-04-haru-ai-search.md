# 하루 3-1단계: AI 해석과 검색 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 규칙으로 못 알아들은 말을 Claude Haiku 5.5가 하루의 명령 중 하나로 바꾸거나 웹 검색으로 답하고, 맞힌 앱·프로젝트 별명을 기억해 다음부터는 AI 없이 처리한다.

**Architecture:** Electron 메인에 `ai/` 모듈을 더한다. `Interpreter` 인터페이스(말 + 이름 목록 → `AiResult`) 뒤에 `@anthropic-ai/sdk` 구현을 둔다. 하루의 실행형 `Intent` 8개를 Claude 클라이언트 도구로, 검색은 서버 웹 검색 도구로 주고 **한 번 호출**로 끝낸다(도구 결과를 다시 보내지 않음). Orchestrator는 규칙이 실패하거나 규칙이 고른 앱·프로젝트를 못 찾았을 때 AI를 부르고, 결과 `Intent`는 기존 `dispatch`(확인 흐름 포함)로 실행한다. 별명은 `memory.json`에 저장하고 앱 실행·프로젝트 찾기 단계에서 먼저 본다.

**Tech Stack:** 기존 + `@anthropic-ai/sdk`. 모델 `claude-haiku-5-5`.

**Spec:** `docs/superpowers/specs/2026-12-04-haru-ai-search-design.md` (상위: `2026-12-01-haru-design.md` 4절, 5.1, 5.7, 5.8)

## Global Constraints

- 모델 `claude-haiku-5-5`, `output_config.effort: "low"`, `max_tokens: 1024`. thinking 파라미터는 보내지 않는다(Haiku 5.5 기본 adaptive).
- AI에게 보내는 것은 받아쓴 문장, 앱 바로가기 이름 목록, 프로젝트 이름 목록뿐. 경로·창 제목·파일 내용은 보내지 않는다.
- AI는 규칙(`matchIntent`)과 배운 별명이 실패했을 때만 부른다. `confirm`·`choose`는 AI로 보내지 않는다.
- AI가 고른 명령은 기존 `dispatch`를 거친다(포트 끄기 확인 카드 등 그대로).
- 웹 검색은 질문 하나에 `max_uses: 2`. 검색·직접 답은 캐시하지 않는다.
- 답 카드 버튼: "복사"(첫 백틱 명령어, 없으면 답 전체), 출처마다 "열기"(최대 3개, `http`·`https`만, 누를 때만 연다). 버튼은 그 카드가 떠 있는 동안만 유효.
- AI가 고른 앱·프로젝트 명령의 결과 말풍선에는 AI가 처리했다는 것과 기억·고친 별명을 붙인다.
- 별명은 `launchApp`·`openProject`가 **성공했을 때만** 저장. `spokenName`이 비었거나 정식 이름과 (정규화해서) 같으면 저장 안 함.
- "아니, ○○" 고치기: 직전 30초(`CORRECTION_TTL_MS = 30_000`) 안의 AI 앱·프로젝트 명령에만. 확인 카드가 떠 있으면 "아니…"는 취소.
- API 키: SDK 기본 해석(환경 변수 `ANTHROPIC_API_KEY` 등). 파일에 저장하지 않는다. 키가 없거나 API 실패여도 규칙 명령·단축키는 정상.
- 호출어로 깼는데 받아쓰기에 호출어가 없던 말(`transcriptRoute`가 호출어 없이 통과시킨 것)은 AI로 보내지 않는다.
- 단위 테스트는 실제 API를 부르지 않는다(가짜 `messages.create`).
- 검증: `npm test`, `npm run typecheck`, `npx electron-vite build`. `npm run lint`는 기준 아님.

## Review Focus

1. "디코 켜줘"는 규칙이 `launchApp('디코')`로 잡지만 바로가기가 없다 → 이때 AI로 넘어가야 한다(아니면 AI가 영영 안 불림). (Task 3 `rule miss falls back to AI` 테스트)
2. AI가 목록 밖 이름이나 깨진 도구 입력을 돌려줌 → `unknown`으로 처리, 실행 안 함. (Task 1 `rejects tool input outside lists` 테스트)
3. 확인 카드가 떠 있을 때 "아니, 디스코드" → 취소만 하고 아무것도 실행 안 함. (Task 3 `correction while confirm pending cancels` 테스트)
4. 키 없음 → 첫 번째만 "AI 키가 없어서…" 말풍선, 다음부터는 "아직 모르는 명령이에요". 규칙 명령은 계속 됨. (Task 3 `no key notice once` 테스트)
5. 호출어 없이 통과한 말이 규칙에선 `launchApp('어쩌구')`인데 바로가기가 없음 → AI로 보내지 않고 지금처럼 "못 찾았어요". (Task 3 `no AI when ai:false` 테스트)

---

## 파일 구조

```
app/src/main/
  ai/types.ts              # ExecIntent, AiContext, AiResult, Interpreter
  ai/claudeInterpreter.ts  # buildTools, parseResponse, createClaudeInterpreter
  ai/correction.ts         # matchCorrection
  commands/types.ts        # ToolOutcome에 선택 필드 ok?, miss?
  tools/apps.ts            # launchAppTool: ok/miss, listShortcutNames
  tools/vscode.ts          # openProjectTool: ok
  context/projects.ts      # resolveProject: 별명 먼저, miss 표시
  store/jsonStore.ts       # Memory + appAliases, projectAliases
  orchestrator.ts          # AI 폴백, 답 표시, 별명 저장, 고치기, 키 없음 안내
  index.ts                 # 클라이언트·해석기 연결, 이름 목록, ai:false 전달
app/tests/ ai/claudeInterpreter.test.ts, ai/correction.test.ts, orchestrator.test.ts(확장), tools/apps.test.ts(확장), context/projects.test.ts(확장)
```

---

### Task 1: AI 해석기 (Claude 구현)

**Files:**
- Create: `app/src/main/ai/types.ts`, `app/src/main/ai/claudeInterpreter.ts`
- Modify: `app/package.json`(`npm install @anthropic-ai/sdk`)
- Test: `app/tests/ai/claudeInterpreter.test.ts`

**Interfaces:**
- Produces (`ai/types.ts`):
  ```ts
  export type ExecIntent = Exclude<Intent, { kind: 'confirm' | 'choose' }>
  export type AiContext = { apps: string[]; projects: string[] }
  export type AiResult =
    | { kind: 'intent'; intent: ExecIntent; spokenName?: string }
    | { kind: 'answer'; title: string; text: string; copyText: string; command: boolean; sources: { host: string; url: string }[] }
    | { kind: 'unknown' }
    | { kind: 'error'; reason: 'noKey' | 'failed'; detail?: string }
  export interface Interpreter { interpret(text: string, ctx: AiContext): Promise<AiResult> }
  ```
- Produces (`ai/claudeInterpreter.ts`):
  - `MODEL = 'claude-haiku-5-5'`, `WEB_SEARCH_TOOL`(Haiku 5.5가 받는 웹 검색 타입. SDK 문서상 `_20260209`는 Haiku 5.5 목록에 없으므로 `web_search_20250305`로 시작하고 Task 5 실제 호출에서 확인), `AI_TIMEOUT_MS = 15_000`
  - `buildTools(ctx: AiContext): Anthropic.Messages.ToolUnion[]` — 8개 클라이언트 도구(`strict: true`, `additionalProperties: false`) + 웹 검색(`max_uses: 2`). `launchApp`: `{ app: enum ctx.apps, spokenName: string }`(둘 다 required). `openProject`·`startServer`·`stopServer`·`restartServer`·`showLogs`: `{ project?: enum ctx.projects, spokenName?: string }`. `checkPort`·`killPort`: `{ port: integer 1~65535 }`. 목록이 비면 그 enum 도구는 빼고 프로젝트 도구는 `project` 없이 둔다.
  - `systemPrompt(): string` — 한국어. 하루가 무엇인지, 도구 중 하나를 고르거나 질문이면 검색해 한국어 2~4줄로 답하라, 맞는 이름이 목록에 없으면 도구를 고르지 말고 정확히 `모르겠음`이라고만 답하라, `spokenName`에는 사용자가 실제로 말한 이름을 그대로 넣어라, 답에 실행할 명령어가 있으면 백틱(`…`)으로 감싸라. (문구는 구현자가 정함)
  - `parseResponse(msg: Anthropic.Message, ctx: AiContext, text: string): AiResult` — 첫 `tool_use`가 있으면 → 입력을 다시 검증(이름이 목록 안, 포트 범위)해서 `intent`, 실패면 `unknown`. 없으면 `text` 블록을 이어 붙여 `모르겠음`이면 `unknown`, 아니면 `answer`: `title` = 원래 말, `copyText` = 첫 백틱 덩어리(없으면 답 전체, ``` 펜스도 처리), `command` = 백틱 덩어리가 있었는지, `sources` = `web_search_tool_result`의 결과에서 `{ host, url }`(호스트 기준 중복 없이 최대 3개, `http:`·`https:` 주소만).
  - `createClaudeInterpreter(make: () => Pick<Anthropic, 'messages'>): Interpreter` — `make()`가 던지면(키 없음) `error noKey`. 호출은 `messages.create({ model, max_tokens, output_config: { effort: 'low' }, system, tools, messages: [{role:'user', content: text}] }, { timeout: AI_TIMEOUT_MS })`. `stop_reason === 'pause_turn'`이면 응답 content를 assistant로 붙여 한 번 더 보낸다(그 이상은 `failed`). `Anthropic.AuthenticationError` → `noKey`, 그 밖의 예외 → `failed`(detail에 메시지). 호출마다 `console.log('[haru] ai usage', usage)`.

- [ ] **Step 1: `npm install @anthropic-ai/sdk`** (app/에서). SDK 형식은 claude-api 스킬의 `typescript/claude-api/README.md`·`tool-use.md`를 따른다. 추측 금지.
- [ ] **Step 2: 실패하는 테스트** (`tests/ai/claudeInterpreter.test.ts`, 가짜 `messages.create`가 정해 둔 `Message`를 돌려줌):
  - `buildTools puts app and project names in enums and adds web search with max_uses 2`
  - `buildTools drops enum tools when lists are empty`
  - `tool_use killPort 8081 → intent killPort` (말 "8081에 있는 거 꺼줘")
  - `tool_use launchApp Discord with spokenName 디코 → intent + spokenName`
  - `rejects tool input outside lists` (app `"Notepad"`가 목록에 없음 → `unknown`; port 70000 → `unknown`)
  - `text 모르겠음 → unknown`
  - `text answer with web search results → answer with up to 3 unique hosts` (`{ host, url }`, `javascript:`·`file:` 주소는 빠짐)
  - `copyText is the first backtick span` ("`npm cache clean --force`로 지워요" → `npm cache clean --force`, `command: true`)
  - `copyText falls back to whole answer` (백틱 없음 → 답 전체, `command: false`)
  - `pause_turn is continued once` (두 번째 응답이 답 → `answer`, create 2회)
  - `make throws → noKey`, `AuthenticationError → noKey`, `other error → failed`
  - `sends only text and names` (create에 넘긴 요청을 검사: messages는 user 1개, system·tools 외 다른 필드 없음, model `claude-haiku-5-5`, effort low)
- [ ] **Step 3:** `npx vitest run tests/ai/claudeInterpreter.test.ts` → 실패 확인.
- [ ] **Step 4: 구현.**
- [ ] **Step 5:** 같은 테스트 통과, `npm run typecheck`.
- [ ] **Step 6: Commit** `feat(ai): Claude Haiku interpreter with Haru tools and web search`

---

### Task 2: 별명 기억과 도구의 성공·못 찾음 신호

**Files:**
- Modify: `commands/types.ts`, `tools/apps.ts`, `tools/vscode.ts`, `context/projects.ts`, `store/jsonStore.ts`
- Test: `tests/tools/apps.test.ts`, `tests/context/projects.test.ts`, `tests/store/jsonStore.test.ts`(있는 파일에 추가)

**Interfaces:**
- `ToolOutcome`의 present 쪽에 선택 필드: `{ present: Presentation; ok?: true; miss?: true }`. `ok` = 실제로 해냄(앱 켬, 프로젝트 엶), `miss` = 대상 이름을 못 찾음. 다른 도구는 손대지 않는다.
- `Memory`에 `appAliases: Record<string, string>`(별명 → 바로가기 이름), `projectAliases: Record<string, string>`(별명 → 프로젝트 이름), 기본값 `{}`.
- `launchAppTool(exec, app, dirs, aliases: Record<string,string> = {})`: `aliases[app]`가 있으면 그 이름으로 찾는다. 못 찾으면 `miss: true`, 켜면 `ok: true`.
- `listShortcutNames(dirs: string[]): Promise<string[]>`: 바로가기 파일 이름(확장자 뺌), 설치·제거 프로그램(`INSTALLER`) 제외, 중복 제거, 가나다·abc 순, 최대 300개.
- `openProjectTool`: 성공하면 `ok: true`.
- `resolveProject(spoken, fg, lastProject, projects, aliases: Record<string,string> = {})`: `spoken`이 있으면 `aliases[spoken]`(정규화 키 비교) → 그 이름으로 먼저 찾는다. 말한 이름을 못 찾으면 `{ error, miss: true }`(`Resolution` 오류 쪽에 `miss?: true`).
- `normalizeAlias(s: string): string` = `normalizeName`과 같은 규칙(소문자, 공백·`_`·`-` 제거). 별명 키는 이것으로 저장·조회.

- [ ] **Step 1: 실패하는 테스트:** `launchApp uses learned alias`, `launchApp miss flag when not found`, `launchApp ok flag on success`, `listShortcutNames skips installers, dedupes, caps 300`, `openProject ok flag`, `resolveProject uses project alias`, `resolveProject spoken not found has miss`, `memory defaults include empty alias maps`.
- [ ] **Step 2:** 실패 확인 → **Step 3:** 구현 → **Step 4:** `npm test`, typecheck 통과.
- [ ] **Step 5: Commit** `feat: learned app/project aliases and ok/miss tool signals`

---

### Task 3: Orchestrator에 AI 연결 (폴백, 답, 별명 저장, 고치기)

**Files:**
- Create: `app/src/main/ai/correction.ts`
- Modify: `app/src/main/orchestrator.ts`, `app/src/main/commands/types.ts`(`ActionId`)
- Test: `app/tests/ai/correction.test.ts`, `app/tests/orchestrator.test.ts`, `app/tests/commands/types.test.ts`(없으면 만듦)

**Interfaces:**
- `matchCorrection(text: string): { name: string } | null` — "아니, 디스코드" / "아니 디스코드" / "아니요 디스코드" / "아니 디코 말고 디스코드"(→ 디스코드) / 끝의 "야"·"요"·"라고"·"말이야" 정도는 떼기. 이름이 없으면(`아니`만) null.
- `ActionId`에 `'copy'`와 `` `open:${number}` `` 추가, `isActionId`도 받게(`/^open:\d$/`).
- `Deps`에 추가: `ai?: { interpreter: Interpreter; context: () => Promise<AiContext> }`, `learnAlias: (kind: 'app' | 'project', spoken: string, target: string) => void`, `copy: (text: string) => void`, `openUrl: (url: string) => void`. `launchApp`·`openProject`는 Task 2의 `ok`/`miss`를 그대로 돌려준다.
- `handleTranscript(text: string, opts: { ai?: boolean } = {})` — `ai` 기본 `true`.
- 순서:
  1. 빈 말 → 지금처럼.
  2. `matchIntent` → `confirm`/`choose`는 지금처럼. 주의: matcher의 `NO`는 문장 전체 일치라 "아니, 디스코드"는 `confirm`이 아니다. 그래서 확인 카드가 떠 있을 때 `matchCorrection`이 걸리면 `answer(false)`(취소)로 처리한다.
  3. 확인 카드가 **없고** `matchCorrection`이 이름을 주고, 직전 AI 명령(`lastAi: { kind: 'app'|'project'; intent: ExecIntent; spokenName?: string; at }`)이 30초 안이면 → 같은 종류의 명령을 고친 이름으로 다시 실행. 성공(`ok`)하면 `learnAlias(kind, lastAi.spokenName, 고친 대상 정식 이름)`. 못 찾으면 "'○○'을 못 찾았어요". AI는 다시 안 부름. `lastAi`가 없거나 지났으면 고치기가 아니므로 4로 간다.
  4. 규칙 `Intent` 실행. 결과가 `miss`이고 `opts.ai !== false`이고 AI가 있으면 → 5로(그 miss 말풍선은 보이지 않음).
  5. 규칙이 null이거나 miss면 AI: `setState('working')` 동안 `interpreter.interpret(text, await context())`.
     - `intent` → `dispatch`. 결과가 `ok`이고 `spokenName`이 있고 정식 이름과 다르면 `learnAlias`. `launchApp`/`openProject`면 `lastAi` 기록.
     - **AI 처리 표시**: AI가 고른 `launchApp`·`openProject`가 `ok`면 말풍선 끝에 덧붙인다. 별명을 배웠으면 `` `${도구 문구} · '${spoken}'을 기억했어요` ``, 안 배웠으면 `` `${도구 문구} · AI가 알아들었어요` ``. 고치기 성공은 `` `${도구 문구} · '${spoken}'을 ${정식 이름}(으)로 고쳤어요` ``. 다른 AI 명령(포트·서버)은 도구 문구 그대로(카드·확인 흐름을 바꾸지 않음).
     - `answer` → 출처가 없고 `command`가 false이고 40자 이하면 말풍선. 아니면 카드: `title`, 답의 줄마다 행, 마지막 행 `출처: a, b`. 버튼: `{ id: 'copy', label: '복사' }` + 출처마다 `{ id: 'open:i', label: host }`. 이 카드를 띄울 때 `lastAnswer = { copyText, urls }`를 들고, 그 뒤 `notify`로 다른 것이 뜨면 버린다.
     - `handleAction('copy')` → `lastAnswer`가 있으면 `copy(copyText)` 후 말풍선 "복사했어요", 없으면 "복사할 게 없어요". `handleAction('open:i')` → `urls[i]`가 `http:`·`https:`면 `openUrl`, 아니면 무시. 열고 나서 카드는 그대로 둔다(다른 출처도 누를 수 있게: notify 하지 않음).
     - `unknown` → "아직 모르는 명령이에요: …"(규칙 miss였으면 그 miss 말풍선).
     - `error noKey` → 세션에서 첫 번째만 "AI 키가 없어서 이 말은 못 알아들어요 (ANTHROPIC_API_KEY)", 이후엔 `unknown`과 같음. `error failed` → "AI가 응답하지 않아요".
  - `lastAi`는 AI 명령의 결과 표시가 **끝난 뒤** 기록하고, 그 뒤 `notify`로 다른 것이 뜨면 버린다(설계: 확인 대기와 같은 방식). 고치기 자체의 결과 표시는 새 `lastAi`로 바꾼다(같은 kind, 고친 이름).
  - AI 없이(`deps.ai` 없음) 만들면 지금과 똑같이 동작한다(기존 테스트 그대로 통과).

- [ ] **Step 1: 실패하는 테스트** (`correction.test.ts`): 위 문장 변형 5개는 `{ name }`, `아니`·`아니야`·`취소` 단독은 null(이것들은 matcher의 `NO`가 잡음), `디스코드 켜줘`(아니로 시작 안 함)는 null.
- [ ] **Step 2: 실패하는 테스트** (`orchestrator.test.ts`, 가짜 interpreter):
  - `unknown rule goes to AI and runs its intent` ("8081에 있는 거 꺼줘" → 가짜 AI가 killPort 8081 → 확인 카드가 뜬다)
  - `rule miss falls back to AI` (`launchApp('디코')`가 miss → AI가 Discord → 켬 → `learnAlias('app','디코','Discord')`)
  - `no learn when spokenName equals target or tool not ok`
  - `answer short → bubble, long or sourced or command → card with copy and source buttons`
  - `AI launchApp shows learned alias note` ("디스코드 켰어요 · '디코'를 기억했어요"), `AI launchApp without learning shows AI note`, `correction shows fixed note`
  - `copy button copies command`, `copy after another presentation → 복사할 게 없어요`
  - `open button opens source url`, `open ignores non-http url and bad index`
  - `isActionId accepts copy and open:0, rejects open:x` (types.test.ts)
  - `AI unknown after rule miss shows the miss message`
  - `no key notice once` (두 번 → 첫째 안내, 둘째 "아직 모르는 명령이에요")
  - `AI failed → AI가 응답하지 않아요`
  - `working state during AI call`
  - `no AI when ai:false` (miss 말풍선 그대로, interpreter 안 불림)
  - `correction reruns with corrected name and relearns`
  - `correction after 30s is ignored` (→ AI로 감)
  - `correction while confirm pending cancels` (확인 카드 대기 중 "아니, 디스코드" → 지금의 취소 응답, 실행·학습 없음)
  - `lastAi dropped when another presentation appears` (AI 명령 뒤 다른 notify → "아니, 크롬"은 고치기가 아니라 AI로 감)
  - `existing behavior without ai deps unchanged` (기존 테스트 전부)
- [ ] **Step 3:** 실패 확인 → **Step 4:** 구현 → **Step 5:** `npm test`, typecheck.
- [ ] **Step 6: Commit** `feat: AI fallback, answers, alias learning and corrections in orchestrator`

---

### Task 4: 앱에 연결

**Files:**
- Modify: `app/src/main/index.ts`
- Test: 없음(연결만). 빌드와 수동 확인으로 검증.

**Interfaces:**
- Consumes: `createClaudeInterpreter`(Task 1), `listShortcutNames`·별명 인자(Task 2), `Deps.ai`·`learnAlias`·`handleTranscript(text, {ai})`(Task 3).
- `make` = `() => new Anthropic()`(SDK가 키를 못 찾으면 던짐 → noKey). 해석기는 앱 시작 때 한 번 만든다.
- `context()` = `{ apps: await listShortcutNames(config.shortcutDirs), projects: listProjects(config.projectRoots).map(p => p.name) }`. 바로가기 목록은 60초 동안 캐시.
- `learnAlias` = `memory.update`로 `appAliases`/`projectAliases`에 `normalizeAlias(spoken) → target` 저장.
- `launchApp`·`resolveProject` 연결에 `memory.get().appAliases`·`projectAliases`를 넘긴다.
- `copy` = Electron `clipboard.writeText`, `openUrl` = `shell.openExternal`(Orchestrator가 이미 http(s)만 넘기지만 여기서도 `new URL(url).protocol`을 한 번 더 확인).
- 음성 경로: `routeTranscript`가 호출어 없이 통과시킨 경우(받아쓰기에 호출어가 없던 wake)는 `{ ai: false }`. 이를 위해 `Route`의 handle에 `viaWakeWord?: false` 같은 표시가 필요하면 `transcriptRoute.ts`에 `ai: boolean`을 더한다(테스트 한 줄 추가).

- [ ] **Step 1:** `transcriptRoute` handle에 `ai` 필드 추가: 단축키·호출어가 들어 있던 말 `true`, 호출어 없이 통과한 말 `false`. 테스트 먼저(기존 `toEqual` 기대값에 `ai` 추가), 실패 확인, 구현.
- [ ] **Step 2:** index.ts 연결.
- [ ] **Step 3:** `npm test`, `npm run typecheck`, `npx electron-vite build` 통과.
- [ ] **Step 4: Commit** `feat: wire Claude interpreter, aliases and names into Haru`

---

### Task 5: 실제 호출 확인과 문서 (사용자와 함께, API 비용 발생)

- [ ] **Step 1: 키 준비.** 사용자에게 `ANTHROPIC_API_KEY`를 사용자 환경 변수로 넣어 달라고 한다(`setx`). 하루와 터미널을 다시 열어야 반영된다. 키 값은 대화에 쓰지 않는다.
- [ ] **Step 2: 실제 호출 확인** (`npm run dev`, 각 1회. 총 비용 수 센트):
  - "8081에 있는 거 꺼줘"(8081에 아무것도 없으면 "비어 있어요"), "디코 켜줘" → 디스코드, 다시 "디코 켜줘" → 콘솔에 `ai usage`가 **안** 찍힘(별명), "아니, 크롬" 고치기(말풍선에 "고쳤어요" 표시), "vite 기본 포트 뭐야?" → 답 카드와 출처, 출처 버튼 → 브라우저로 열림, "npm 캐시 지우는 명령 뭐야?" → 복사 버튼 → 붙여 넣으면 명령어만 들어감, "오늘 날씨 어때?" → 검색 답.
  - 웹 검색 도구 타입이 400이면 `WEB_SEARCH_TOOL`을 맞는 버전으로 바꾸고 이유를 이 문서 끝 "기록"에 남긴다.
  - 콘솔 `ai usage`로 해석·검색 1회 토큰을 기록해 설계의 비용 추정과 비교한다.
  - 키를 잠시 빼고(새 터미널에서 `$env:ANTHROPIC_API_KEY=''`) 실행 → 안내 한 번, 규칙 명령은 정상.
- [ ] **Step 3: 문서.** CLAUDE.md 구조 절에 AI 흐름(규칙 → 별명 → AI, `ai/`, 키 환경 변수, 별명 저장 위치)을 더하고 "현재 상태"를 "3-1 완료, 다음은 3-2". 로드맵 3단계 `[추가]`의 3-1 줄에 "(완료)". 5단계 `[추가]`에 "설정 창 AI 탭: 키를 `safeStorage`로 옮기고, 환경 변수는 대체 수단으로 남김" 한 줄.
- [ ] **Step 4: Commit** `docs: phase 3-1 AI interpretation and search done`

## 기록

(Task 5에서 채움)
