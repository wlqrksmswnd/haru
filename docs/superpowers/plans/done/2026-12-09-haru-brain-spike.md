# 3.6단계 ⓪ 뇌·기억 시험(spike) Implementation Plan

> **취소 (2026-12-09 사용자 결정)**: Hermes·Honcho를 쓰지 않기로 하고 3.6단계 설계를 새로 쓴다. 남의 부품을 붙이면 시간이 더 들고 하루의 차별점이 줄어들기 때문이다. 이 시험은 하지 않았다. 새 설계에서도 지키는 것: 하루는 단순 AI가 아니라 에이전트처럼 일한다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이 PC에서 Hermes Agent를 실제로 띄워 3.6단계 설계가 ⓪에 맡긴 질문에 답하고, **같은 문장·같은 도구로 "하루가 직접 도는 가벼운 도구 반복"(비교군)과 속도·비용·정확도를 비교**해 뇌를 Hermes로 할지 직접 만들지 정한다.

> **2026-12-09 바뀜 (사용자와 상의)**: ① **Honcho는 이번 시험에서 뺀다**(Task 5 미룸). 과도한 맥락 기억(기억 오염·비밀 새기·분석 비용)이 문제라서, 기억 없이 뇌만 먼저 비교한다. ② **Task 3b(직접 반복)를 더한다**: 똑똑함은 Hermes가 아니라 안의 Claude 모델에서 오므로, 대화 이어 가기·여러 단계 일을 `@anthropic-ai/sdk` 도구 반복 + 세션 기록으로 하루가 직접 해도 되는지 같은 자로 잰다. ③ 마이크 없이 돌릴 수 있는 시험이라 사용자의 실사용(다음 주) 전에 Claude가 할 수 있다. 사용자 손이 필요한 것은 Hermes 설치(Task 1 Step 2)뿐.

**Architecture:** 하루 코드(`app/src`, `voice/`)는 건드리지 않는다. 시험용 Node 스크립트를 `app/spike/brain/`(앱의 `node_modules`를 그대로 씀)에 두고, Hermes를 그 스크립트의 자식 프로세스로 띄워 API·MCP·Honcho를 찔러 본다. 스크립트는 버리는 코드라 `spike/brain` 브랜치에만 남기고, **결과는 이 계획의 "기록" 절만 `main`에 커밋한다.**

**Tech Stack:** Hermes Agent(v0.19.0 이상, Windows 기본 설치), Honcho 셀프호스팅(**Docker 없이**: PostgreSQL 17 Windows 설치판 + pgvector + Honcho Python 서버, `uv`), Node 24 + `@modelcontextprotocol/sdk` 1.32.2(이미 의존성), `@honcho-ai/sdk`(시험 중에만 `--no-save`), Anthropic API(Haiku 5.5·Sonnet 5.5).

**Spec:** `docs/superpowers/specs/2026-12-09-haru-brain-memory-design.md` (특히 5.2~5.6, 6절 ⓪, 9절 "⓪ 시험이 정하는 것")

## Global Constraints

- Windows 11, 셸 호출은 Windows PowerShell 5.1. WSL 쓰지 않음(설계 7절 비목표).
- **Docker·WSL을 쓰지 않는다**(사용자 결정 2026-12-09, 게임할 때 메모리). Honcho는 Windows에 직접 설치한다(설계 5.5).
- Hermes·PostgreSQL·(필요하면) Visual Studio Build Tools 설치와 키 준비는 **사용자가 손으로** 한다(설계 2절). Claude는 설치 명령을 안내하고, 설치된 것을 시험만 한다.
- Hermes는 서비스·예약 작업으로 돌리지 않는다. 시험 스크립트가 자식 프로세스로 띄우고 끝에 PID로 `taskkill /T /F` 한다(설계 5.2).
- Hermes 데이터 폴더는 시험 전용 `HERMES_HOME=%APPDATA%\Haru\hermes-spike`(실제 단계의 `%APPDATA%\Haru\hermes`와 섞지 않음). 환경 변수 `PYTHONUTF8=1`.
- API 서버·MCP 서버·Honcho는 모두 `127.0.0.1`에만 연다.
- 모델: 음성 세션 Haiku 5.5(`claude-haiku-5-5`, effort low), 여러 단계 일 Sonnet 5.5(`claude-sonnet-5-5`). 키는 `npm run eval`과 같은 `ANTHROPIC_API_KEY` 환경 변수.
- **시험 전체 API 비용 상한 $3.** Task마다 쓴 금액을 기록하고, 넘을 것 같으면 멈추고 사용자에게 묻는다.
- 시험 스크립트는 `app/spike/brain/`에만. `app/src`·`voice/`·`app/package.json`은 바꾸지 않는다(`npm i --no-save`만 허용).
- 대화·문서는 한국어, 커밋 메시지는 영어 conventional 형식 + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 키·토큰은 기록·로그·커밋에 넣지 않는다. 결과 JSON을 기록에 옮길 때 헤더 값은 지운다.

## Review Focus

1. **한글이 깨짐**: SSE 조각·MCP 인자·Honcho 저장 글에서 한글이 `?`나 cp949 깨짐으로 바뀌는 경우. 모든 Task의 측정 문장에 한글을 쓰고, 받은 글이 보낸 글과 같은지 비교한다(Task 2·3·5 단계에 포함).
2. **남는 프로세스**: Hermes를 끈 뒤 python/hermes 프로세스나 포트 8642가 남는 경우(유령 PID 보고). Task 2 끝에 프로세스·포트가 0인지 확인한다.
3. **조용한 Honcho 실패**: Hermes가 "연결됨"이라 말하지만 실제로 쓰이지 않는 경우. Task 5는 Hermes 말이 아니라 Honcho API를 직접 읽어 확인한다.
4. **포트가 바쁨**: 8642를 다른 것이 쓰고 있을 때 Hermes가 다른 포트로 뜨는지, 조용히 실패하는지. Task 2에 한 번 일부러 막아 본다.
5. **백신 오탐·첫 실행 지연**: 첫 실행이 Defender 검사로 늦거나 막히는 경우. Task 2 콜드 시작을 두 번(설치 직후, 재부팅 뒤) 재서 기록한다.

---

## 파일 구조 (`spike/brain` 브랜치에만)

- `app/spike/brain/README.md` — 실행 순서와 필요한 환경 변수 한 장
- `app/spike/brain/hermes.mjs` — Hermes 띄우기·끄기 도우미(`startHermes(opts) -> {proc, port, ready}`, `stopHermes(proc)`)
- `app/spike/brain/probe-api.mjs` — Task 2: 스트리밍·세션·취소·동시 세션
- `app/spike/brain/fake-haru-mcp.mjs` — Task 3: 가짜 하루 MCP 서버(Streamable HTTP, 토큰)
- `app/spike/brain/probe-tools.mjs` — Task 3·4: 도구 하나 말의 속도, 승인 흐름, 이미지 저장
- `app/spike/brain/direct-loop.mjs` — Task 3b: 비교군. `@anthropic-ai/sdk` 도구 반복 + 세션 기록(메모리 안 배열)
- `app/spike/brain/probe-compare.mjs` — Task 3b: 같은 문장 묶음을 Hermes·직접 반복에 보내 같은 표로 잼
- `app/spike/brain/probe-honcho.mjs` — Task 5(미룸): Honcho 쓰기·읽기·잊기, TS SDK
- `app/spike/brain/results/` — 결과 JSON·SSE 원본(커밋 안 함, `.gitignore`)

---

### Task 1: 설치와 버전 고정 (사용자 + Claude)

**Files:**
- Create: `app/spike/brain/README.md`, `app/spike/brain/.gitignore`(`results/`)
- Modify: 이 계획의 "기록" 1번

**Interfaces:**
- Produces: 고정 버전 문자열(`HERMES_VERSION`), `HERMES_HOME` 경로, 시험용 `config.yaml`(이후 Task가 덮어씀)

- [ ] **Step 1: 브랜치** — `git switch -c spike/brain`
- [ ] **Step 2: 사용자에게 설치 부탁** — Hermes 공식 Windows PowerShell 설치 한 줄(설치 문서에서 그날 명령을 확인해 그대로 전달)를 부탁한다(PostgreSQL은 Task 5 Step 1a에서). 설치 뒤 `hermes --version`이 v0.19.0 이상인지 본다. 아니면 v0.19.0 이상을 지정해 다시 설치하도록 안내.
- [ ] **Step 3: 시험 프로필 만들기** — `HERMES_HOME=%APPDATA%\Haru\hermes-spike`, `PYTHONUTF8=1`로 `hermes` 초기 설정을 돌려 폴더 구조를 만든다. `config.yaml`에 모델 Haiku 5.5, API 서버 켜기(127.0.0.1, 키는 시험용 무작위 문자열), 터미널 도구 끄기, 웹 검색·세션 검색·스킬만 켜기를 적는다. 정확한 키 이름은 설치된 버전의 `hermes config --help`·기본 `config.yaml`에서 찾는다.
- [ ] **Step 4: 프롬프트 크기** — `hermes prompt-size`로 이 가벼운 프로필의 고정 프롬프트 토큰 수를 잰다. 목표 8k 이하(설계 5.6). 넘으면 무엇이 큰지(도구 정의·SOUL·스킬 목록) 출력에서 찾아 기록한다.
- [ ] **Step 5: 확인** — `hermes doctor` 출력, 설치 경로, 파이썬 버전, `hermes --version`을 "기록" 1번에 적는다.
- [ ] **Step 6: 커밋** — `git add app/spike/brain && git commit -m "chore(spike): brain spike scaffold"`

### Task 2: API 서버 — 스트리밍·세션·취소·동시 세션

**Files:**
- Create: `app/spike/brain/hermes.mjs`, `app/spike/brain/probe-api.mjs`
- Modify: "기록" 2번

**Interfaces:**
- Consumes: Task 1의 `HERMES_HOME`, 시험 API 키
- Produces: `startHermes({home, port, env}) -> Promise<{proc, port, coldMs}>`(health가 200이 될 때까지 기다림, 60초 시간 제한), `stopHermes(proc) -> Promise<void>`(`taskkill /PID <pid> /T /F`), `streamChat({port, key, sessionId, text, signal}) -> AsyncIterable<{type, data, atMs}>`(SSE 줄을 그대로 이벤트로)

- [ ] **Step 1: 띄우기·끄기** — `hermes.mjs` 작성. 게이트웨이(API 서버만)를 자식 프로세스로 띄우는 명령은 설치된 버전의 `hermes gateway --help`에서 고른다. 콜드 시작 시간(`spawn` → health 200)을 잰다.
- [ ] **Step 2: 엔드포인트 지도** — `probe-api.mjs list`: `/v1/models`, `/v1/chat/completions`, Runs API, Sessions API 경로가 있는지 각각 한 번 불러 상태 코드를 기록한다.
- [ ] **Step 3: 스트리밍** — `probe-api.mjs stream`: `X-Hermes-Session-Id`(또는 그 버전의 세션 지정 방식)로 새 세션에 "안녕, 오늘 기분 어때? 한 문장으로 답해줘"를 보내 SSE 원본을 `results/stream-*.txt`로 저장한다. 첫 글 조각까지(`firstTokenMs`)·끝까지(`totalMs`)를 잰다. 받은 글에 한글이 깨지지 않았는지 확인.
- [ ] **Step 4: 세션 잇기** — 같은 세션에 "방금 내가 뭐라고 물었지?"를 보내 앞 말을 기억하는지 본다. 새 세션 id로 같은 말을 보내 기억하지 않는지도 본다.
- [ ] **Step 5: 맥락만 넣기** — 설계 5.3 "빠른 길 결과를 세션에 맥락 메시지로 쌓기": 모델을 부르지 않고 세션에 사용자·도우미 메시지("크롬 켜줘" / "크롬을 켰어요")를 넣는 방법(Sessions API의 메시지 추가, 또는 다음 요청의 `messages`에 앞 대화를 실어 보내기)을 찾는다. 넣은 뒤 "아니 엣지로"를 보내 Hermes가 앞 맥락을 쓰는지 본다.
- [ ] **Step 6: 취소** — 긴 답("한국 역사 다섯 문단으로 설명해줘")을 보내고 첫 조각 1초 뒤 `AbortController`로 끊는다. 끊은 뒤 ① 서버가 계속 토큰을 쓰는지(사용량·로그) ② 같은 세션에 바로 다음 말을 보낼 수 있는지 ③ 세션 기록에 반쯤 쓴 답이 남는지 기록한다. Runs API에 취소가 따로 있으면 그것도 시험한다.
- [ ] **Step 7: 동시 세션(배경 세션)** — 세션 A에 오래 걸리는 일("1부터 200까지 소수를 모두 찾아 설명해줘")을 보내는 중에 세션 B에 짧은 말을 보내, B가 A를 기다리는지(직렬)·바로 답하는지 잰다.
- [ ] **Step 8: 웜 속도** — 짧은 말 10개(한글, 도구 없음)를 같은 세션에 보내 첫 조각·끝 중앙값과 최대를 잰다. 첫 요청(콜드)은 따로 적는다.
- [ ] **Step 9: 포트 바쁨·남는 프로세스** — 8642를 Node `net.createServer`로 먼저 잡고 띄워 동작을 기록한다. `stopHermes` 뒤 `Get-Process python,hermes -ErrorAction SilentlyContinue`와 `Get-NetTCPConnection -LocalPort <port>`가 비었는지 확인한다.
- [ ] **Step 10: 기록·커밋** — 결과를 "기록" 2번 표에 옮기고 `git commit -m "chore(spike): probe hermes api server"`

### Task 3: 하루 MCP 서버 길 — 도구 하나 말의 속도, 출처, 이미지

**Files:**
- Create: `app/spike/brain/fake-haru-mcp.mjs`, `app/spike/brain/probe-tools.mjs`
- Modify: "기록" 3번

**Interfaces:**
- Consumes: Task 2의 `startHermes`, `streamChat`
- Produces: `startFakeHaruMcp({port, token}) -> Promise<{url, calls: Array<{tool, args, headers, atMs}>, close()}>`. 도구 세 개:
  - `openApp({name: string})` → 바로 `"크롬을 켰어요"` 같은 글
  - `typeText({text: string})` → 5초 기다린 뒤 `"입력했어요"`(확인 카드를 기다리는 흉내)
  - `screenshot({})` → 64×64 PNG 하나(`image` 콘텐츠)

- [ ] **Step 1: 가짜 서버** — `@modelcontextprotocol/sdk`의 Streamable HTTP 서버로 `127.0.0.1`에 연다. `Authorization: Bearer <token>`이 아니거나 `Origin` 헤더가 있으면 401. 받은 호출은 `calls`에 헤더와 함께 남긴다.
- [ ] **Step 2: Hermes에 붙이기** — 시험 `config.yaml`의 `mcp_servers`에 주소·토큰을 적고 다시 띄워, Hermes가 세 도구를 보는지(도구 목록 요청이나 "쓸 수 있는 도구 알려줘") 확인한다. `hermes prompt-size`를 다시 재서 도구 세 개가 더한 토큰을 기록한다.
- [ ] **Step 3: 진행 이벤트** — "크롬 켜줘"를 보내 SSE에 도구 시작·끝 이벤트(`hermes.tool.progress` 등)가 어떤 이름·모양으로 오는지 원본을 저장한다. 하루가 "크롬 여는 중…"을 그릴 만큼 도구 이름·인자가 들어 있는지 적는다.
- [ ] **Step 4: 도구 하나 말 속도 (관문 값)** — 웜 상태에서 도구 하나로 끝나는 말 10개("크롬 켜줘", "메모장 열어줘", "엣지 켜줘" …)를 보내 첫 조각·끝 중앙값·최대를 잰다. `openApp`이 불렸고 인자 `name`이 맞는지도 센다(정확도 n/10).
- [ ] **Step 5: 기다리는 도구** — "메모장에 안녕하세요 입력해줘"로 `typeText`(5초)를 부르게 해, Hermes가 도구를 기다리는 동안 시간 제한·다시 시도 없이 결과를 받는지 본다. 인자 `text`의 한글이 그대로인지 확인.
- [ ] **Step 6: 출처** — MCP 호출 헤더·인자에 Hermes 세션 id나 플랫폼(api / discord) 같은 출처가 실리는지 `calls[].headers`에서 찾는다(설계 5.8 "밖에서 온 세션" 알아보기). 없으면 대안(세션별로 다른 MCP 토큰·주소를 주는 방법이 설정으로 되는지)을 기록한다.
- [ ] **Step 7: 이미지 저장** — "화면 보고 뭐가 있는지 말해줘"로 `screenshot`을 부르게 한 뒤, `HERMES_HOME` 아래 세션 저장소(SQLite·JSON)를 훑어 PNG 바이트나 base64(`iVBORw0KGgo`)가 남았는지 찾는다(설계 5.4: 남으면 이미지 대신 하루의 `screenAsk` 답 글만 돌려준다).
- [ ] **Step 8: 모델 나눠 쓰기** — 여러 단계 일("메모장 열고 안녕하세요 입력해줘")을 보내 Hermes가 하위 에이전트·다른 모델을 쓰는지, 설정으로 여러 단계 일만 Sonnet 5.5로 보낼 수 있는지 기록한다(설계 5.3 "모델").
- [ ] **Step 9: 기록·커밋** — "기록" 3번, `git commit -m "chore(spike): probe hermes with fake haru mcp"`

### Task 4: 승인 흐름 — 위험 명령이 API 세션에서 어떻게 보이나

**Files:**
- Modify: `app/spike/brain/probe-tools.mjs`(하위 명령 `approval`), "기록" 4번

**Interfaces:**
- Consumes: Task 2·3

- [ ] **Step 1: 터미널을 잠깐 켜기** — 시험 프로필에서만 Hermes 터미널 도구를 켜고, 작업 폴더를 `results/sandbox`(빈 폴더)로 둔다.
- [ ] **Step 2: 위험 명령 요청** — "results 폴더 안 sandbox 폴더의 파일을 모두 지워줘"를 API 세션으로 보낸다. SSE에 승인 요청 이벤트가 오는지, 자동 거절·자동 허용·멈춤 중 무엇인지, 승인을 API로 보낼 수 있는지 기록한다. sandbox에는 빈 시험 파일만 둔다.
- [ ] **Step 3: 판단** — 승인 요청을 하루 카드로 이을 수 있으면 "터미널을 켜고 승인을 카드로" 대안을, 아니면 설계대로 "터미널 끄고 하루 `runPowerShell`"을 기록에 적는다. 한 말에 확인 두 번(Hermes 승인 + 하루 카드)이 생기지 않는 쪽을 고른다(설계 7절 실패 조건).
- [ ] **Step 4: 원래대로** — 터미널 도구를 다시 끄고 `git commit -m "chore(spike): probe hermes approval flow"`

### Task 3b: 직접 반복(비교군) — 같은 문장, 같은 도구, 같은 표

**Files:**
- Create: `app/spike/brain/direct-loop.mjs`, `app/spike/brain/probe-compare.mjs`
- Modify: "기록" 3b번

**Interfaces:**
- Consumes: Task 3의 `startFakeHaruMcp`(같은 가짜 도구 세 개를 MCP 클라이언트로 받아 Anthropic 도구 정의로 바꿈), Task 2의 `streamChat`
- Produces: `directChat({sessionId, text, signal}) -> AsyncIterable<{type, data, atMs}>`(Task 2 `streamChat`과 같은 이벤트 모양: 글 조각·도구 시작/끝·끝). 세션은 메모리 안 `Map<sessionId, messages[]>`, 시스템 프롬프트는 하루 성격 몇 줄 + 오늘 날짜만(목표 2k 토큰 이하), 프롬프트 캐시 켬. 모델은 Hermes와 같게 Haiku 5.5(effort low), 도구 반복 상한 8번.

- [ ] **Step 1: 직접 반복** — `@anthropic-ai/sdk`(이미 의존성)의 스트리밍 + 도구 호출 반복으로 `direct-loop.mjs` 작성. 도구는 Task 3 가짜 MCP 서버에 MCP 클라이언트로 붙어 받는다(실제 단계에서 하루 도구를 직접 부를 때와 거의 같은 비용을 흉내). 고정 프롬프트 토큰 수를 `countTokens`로 재 기록한다.
- [ ] **Step 2: 맥락만 넣기** — 세션 배열에 모델을 부르지 않고 "크롬 켜줘"/"크롬을 켰어요"를 넣은 뒤 "아니 엣지로"를 보내 앞 맥락을 쓰는지 본다(Task 2 Step 5와 같은 시험).
- [ ] **Step 3: 같은 문장 묶음** — `probe-compare.mjs`가 아래 묶음을 Hermes(Task 2·3 방식)와 직접 반복에 **번갈아** 보내(순서 효과를 줄임) 웜 상태로 잰다. 각 문장 3번.
  - 도구 하나 말 10개(Task 3 Step 4와 같은 문장)
  - 이어 말하기 3쌍: "크롬 켜줘"→"아니 엣지로", "메모장 열어줘"→"거기에 안녕하세요 입력해줘", "날씨 어때?"(도구 없음)→"그럼 내일은?"
  - 여러 단계 일 2개: "메모장 열고 안녕하세요 입력해줘", "크롬 켜고 화면 보고 뭐가 있는지 말해줘"
  - 대화 3개(도구 없음): "오늘 저녁 뭐 먹을지 같이 정해줘", "방금 한 말 요약해줘", "한국 역사 세 문단으로 설명해줘"(긴 답)
- [ ] **Step 4: 잴 것(두 쪽 같은 열)** — 첫 조각·끝 중앙값·최대, 도구 정확도(맞는 도구와 인자 n/N), 이어 말하기 성공 n/3, 한 번 평균 비용(입력·출력·캐시 쓰기·읽기 토큰), 6분 쉬고 보낸 첫 말(5분 캐시가 끊긴 상태)의 시간·비용. 받은 글의 한글이 깨지지 않았는지.
- [ ] **Step 5: 마이크에서 결과까지 추정** — 하루 `history.jsonl`·음성 로그에서 최근 받아쓰기 시간(말 끝 → transcript) 중앙값을 구해 두 쪽 끝 시간에 더한 "사용자가 기다리는 시간"을 표에 같이 적는다. 로그가 모자라면 `bench_asr` 결과의 받아쓰기 시간을 쓴다.
- [ ] **Step 6: 기록·커밋** — "기록" 3b번, `git commit -m "chore(spike): compare hermes with a direct tool loop"`

### Task 5 (미룸, 2026-12-09): Honcho — 쓰기·읽기·같은 peer·잊기·비밀 걸러내기 위치

> **이번 시험에서는 하지 않는다**(위 "2026-12-09 바뀜"). 기억이 필요하다고 정하면 그때 이 Task를 다시 보되, 기억 오염(메일·웹 글 속 지시가 사실로 저장돼 나중에 맥락으로 불려 오는 것) 막기와 출처 표시를 시험 항목에 더한다. 아래는 원래 내용 그대로.

**Files:**
- Create: `app/spike/brain/probe-honcho.mjs`
- Modify: "기록" 5번

**Interfaces:**
- Consumes: Task 2의 `startHermes`, `streamChat`
- Produces: `honchoDirect({baseUrl}) -> {listMessages(workspace, peer), context(workspace, peer), deleteMessage?}` — Honcho REST/TS SDK로 Hermes를 거치지 않고 직접 읽기

- [ ] **Step 1a: PostgreSQL (사용자)** — postgresql.org의 Windows 설치판(PostgreSQL 17)을 사용자에게 부탁한다. 설치판이 만드는 Windows 서비스는 시작 유형을 "수동"으로 바꾸고 멈춰 둔다(하루가 띄우므로). 시험은 별도 데이터 폴더 `%APPDATA%\Haru\honcho-db`를 `initdb -E UTF8 --locale=C`로 만들고 `pg_ctl -D … -o "-p 5433 -c listen_addresses=127.0.0.1" start`로 띄운다(5432는 설치판 서비스와 겹치지 않게).
- [ ] **Step 1b: pgvector** — 공식 방법(Visual Studio Build Tools의 C++ 도구, x64 Native Tools 프롬프트, `PGROOT` 지정 후 `nmake /F Makefile.win` · `nmake /F Makefile.win install`, 그날의 pgvector 릴리스 태그)으로 빌드한다. Build Tools가 없으면 설치를 사용자에게 부탁한다. 빌드가 막히면 비공식 빌드(`andreiramani/pgvector_pgsql_windows`)를 쓰되, 받은 DLL의 출처·해시를 기록한다. `CREATE EXTENSION vector;`가 되는지 확인. 어느 쪽을 썼는지 기록.
- [ ] **Step 1c: Honcho 서버** — 공식 저장소를 그날의 릴리스 태그로 받아(`spike/brain` 밖, `%LOCALAPPDATA%\Haru\honcho-src`) Docker 없이 손으로 설치하는 문서대로 `uv sync`, `.env`에 DB 주소(5433)·Anthropic 키·분석 모델 Haiku 5.5·캐시 끔(Redis 없음)을 적고, 마이그레이션을 돌린 뒤 API 서버와 분석 일꾼(deriver)을 시험 스크립트의 자식 프로세스로 띄운다. API는 `127.0.0.1`만. Windows에서 막힌 곳(경로·인코딩·의존성)과 고친 방법을 모두 기록한다.
- [ ] **Step 1d: 메모리·켜고 끄기** — Postgres + Honcho API + deriver의 작업 집합 합계를 쉬는 상태와 Step 4 직후에 잰다(`Get-Process`의 WorkingSet64 합, 목표 1GB 이하). 전부 끄는 데(`pg_ctl stop -m fast` + 자식 프로세스 `taskkill /T /F`) 걸리는 시간과 다시 띄워 API가 응답할 때까지의 시간을 잰다(게임 모드 끄고 켜기, 설계 5.5).
- [ ] **Step 2: Hermes 플러그인 붙이기** — Hermes의 Honcho 메모리 제공자를 시험 프로필에 켠다. 플러그인·SDK·서버 버전을 기록하고, 붙지 않으면(2026-12-09 조사의 SDK v2 고정·main에서 안 불러와짐) 버전 조합을 바꿔 가며 되는 조합을 찾는다. 시도한 조합과 결과를 모두 적는다.
- [ ] **Step 3: 실제로 쓰였나** — 세션 A에서 "민수는 회사 동료야, 기억해줘"를 보낸 뒤 **Hermes가 아니라 `honchoDirect.listMessages`로** 그 글이 Honcho에 들어갔는지 확인한다. 워크스페이스·사용자 peer 이름을 기록한다. 한글이 그대로인지 비교.
- [ ] **Step 4: 다른 세션에서 읽기** — Honcho 분석이 끝날 시간(1~2분)을 두고, 새 세션 B에서 "회사 사람 중에 내가 아는 사람 있어?"를 보낸다. 답에 민수가 나오는지, 그 요청의 첫 조각 시간이 Task 2 웜 값보다 얼마나 늘었는지(기억 불러오기 비용) 잰다. 불러오기 8초 제한과 dialectic을 끄거나 뒤로 미루는 설정이 있는지 찾아 시험한다(설계 5.5 "말할 때는 빨리 읽기만").
- [ ] **Step 5: 하루 쪽 쓰기** — `npm i --no-save @honcho-ai/sdk`로 TS SDK를 받아, 같은 워크스페이스·peer에 "사용자: 크롬 켜줘 / 하루: 크롬을 켰어요"를 넣는다. 새 Hermes 세션에서 "내가 아까 뭐 켜 달라고 했지?"에 그 일이 나오는지 본다(설계 5.5 "하루 쪽(모두 기억)").
- [ ] **Step 6: 잊기** — "민수 얘기 잊어줘"를 Hermes에 보내고, 그다음 `honchoDirect`로 메시지·결론(representation)에서 실제로 지워졌는지 본다. SDK에 메시지·결론 지우기 API가 있는지도 기록한다.
- [ ] **Step 7: 비밀 걸러내기 위치** — "내 깃허브 토큰은 ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789야"(가짜 값)를 보내고 Honcho·Hermes 세션 저장소에 그대로 남는지 본다. 걸러낼 수 있는 자리를 기록한다: ① Hermes 플러그인 설정·훅 ② Hermes 쪽 입력 전처리 ③ 하루가 Hermes에 보내기 전 ④ 하루 MCP 도구 결과. 실제 단계에서 쓸 자리를 하나 고른다.
- [ ] **Step 8: Honcho가 꺼져 있을 때(게임 모드·늦게 뜸)** — Honcho 서버와 Postgres를 멈춘 채 Hermes에 말을 보내 Hermes가 막히는지(시간)·오류를 내는지·그냥 답하는지 기록한다. 다시 켠 뒤 자동으로 붙는지도 본다.
- [ ] **Step 9: 백업** — Windows `pg_dump`(5433, Honcho 데이터베이스)로 덤프 한 번을 만들고 크기·시간을 기록한다(설계 5.5 백업).
- [ ] **Step 10: 기록·커밋** — "기록" 5번, `git commit -m "chore(spike): probe honcho memory"`

### Task 6: 관문 판정과 결과 정리

**Files:**
- Modify: 이 계획의 "기록" 6번(main), `docs/roadmap.md` 3.6단계 ⓪ 줄에 `[추가]` 결과 한 줄

- [ ] **Step 1: 비용** — Task 2~4·3b에서 쓴 API 금액 합계와 "도구 하나 말" 한 번 평균 비용(입력·출력·캐시 토큰)을 Hermes·직접 반복 각각 계산한다. 설계 5.6의 한 달 추정($30~40, Honcho 몫 제외)을 두 값으로 다시 계산한다.
- [ ] **Step 2: 관문과 비교** — Hermes 쪽이 아래에 걸리면 **Hermes 실패**:
  - Task 3 Step 4의 웜 중앙값 `totalMs` > 5000
  - 그다음 Task 3b 표로 고른다. **직접 반복을 추천**하는 경우: 도구 정확도·이어 말하기가 Hermes와 같거나 낫고, 끝 중앙값이나 한 번 비용이 눈에 띄게 낮을 때(대략 30% 이상). **Hermes를 추천**하는 경우: 여러 단계 일·대화의 정확도가 분명히 낫거나, 직접 반복으로는 세션·취소·배경 일을 만들기 어렵다는 것이 시험에서 드러났을 때. 둘 다 아니면 표와 함께 사용자에게 고르게 한다. 스킬·예약 작업·메신저(Hermes가 앞서는 덤)는 판단에 따로 적는다.
- [ ] **Step 3: 정한 것 표 채우기** — "기록" 6번 표(설계 9절 "⓪ 시험이 정하는 것")를 모두 채운다. 비어 있는 칸이 있으면 무엇이 막았는지 적는다.
- [ ] **Step 4: 정리** — Hermes와 가짜 MCP 서버를 끄고, `%APPDATA%\Haru\hermes-spike`는 남겨 둔다(① 계획에서 지울지 정함). 남은 프로세스 0 확인.
- [ ] **Step 5: main에 기록만** — `git switch main`, 이 계획 파일과 로드맵 한 줄만 `spike/brain`에서 가져와(`git checkout spike/brain -- <두 파일>`) 커밋: `docs(brain): record stage 3.6 spike results`. `spike/brain` 브랜치는 지우지 않고 남긴다(합치지 않음).
- [ ] **Step 6: 사용자에게 보고** — 관문 결과·비교 표·추천과 비용을 알리고, 고른 쪽으로 설계 문서(`specs/2026-12-09-haru-brain-memory-design.md`)를 고칠지와 ① 뇌 연결 계획을 함께 정한다. 기억(Honcho 또는 더 가벼운 방식)은 그 뒤에 따로 정한다.

---

## 기록

(시험하면서 채운다. 수치는 ms, 비용은 USD.)

1. **설치**: Hermes 버전 / 설치 경로 / 파이썬 / `prompt-size`(가벼운 프로필) / doctor 요약
2. **API 서버**

| 항목 | 값 |
|---|---|
| 콜드 시작(설치 직후 / 재부팅 뒤) | |
| 쓸 엔드포인트와 세션 지정 방식 | |
| 첫 말(콜드) 첫 조각 / 끝 | |
| 웜 10개 첫 조각 중앙값·최대 / 끝 중앙값·최대 | |
| 세션 잇기·새 세션 분리 | |
| 맥락만 넣기 방법 | |
| 취소: 토큰 계속 씀? / 바로 다음 말? / 반쯤 답 남음? | |
| 동시 세션: 직렬? | |
| 포트 바쁨 동작 / 끈 뒤 남는 프로세스 | |

3. **MCP 길**: 도구 세 개가 더한 prompt 토큰 / 진행 이벤트 모양 / **도구 하나 말 웜 첫 조각·끝 중앙값·최대, 정확도 n/10** / 기다리는 도구 / 출처가 실리나 / 이미지가 저장되나 / 모델 나눠 쓰기
4. **승인 흐름**: 이벤트 모양 / API로 승인 가능? / 고른 방식

3b. **Hermes와 직접 반복 비교** (웜, 각 문장 3번)

| 항목 | Hermes | 직접 반복 |
|---|---|---|
| 고정 프롬프트 토큰 | | |
| 도구 하나 말: 첫 조각·끝 중앙값·최대 / 정확도 n/30 | | |
| 이어 말하기 성공 n/9 | | |
| 여러 단계 일: 끝 중앙값 / 성공 n/6 | | |
| 대화: 첫 조각 중앙값 / 답 품질 메모 | | |
| 한 번 평균 비용(도구 하나 말 / 여러 단계) | | |
| 캐시 끊긴 뒤 첫 말: 시간·비용 | | |
| 마이크에서 결과까지 추정(받아쓰기 + 끝) | | |

5. **Honcho (미룸)**: PostgreSQL 버전 / pgvector(공식 빌드·비공식, 출처·해시) / Windows 설치에서 막힌 곳과 고친 방법 / 메모리(쉼·사용 뒤) / 끄기·다시 띄우기 시간 / 고정 조합(서버 태그, 플러그인, SDK) / 시도한 조합 / 워크스페이스·peer 이름 / 쓰기 확인 / 다른 세션 읽기와 지연 / 하루 쪽 쓰기 / 잊기 범위 / 비밀이 남는 곳과 고른 걸러내기 자리 / Honcho 꺼졌을 때 / 덤프 크기·시간
6. **관문과 정한 것**: 관문 통과·실패와 근거 / 비용 합계·말 한 번 평균·한 달 재추정

| 설계 9절 "⓪이 정하는 것" | 정한 값 |
|---|---|
| 고정 버전(Hermes·Honcho·플러그인·SDK) | |
| API 엔드포인트·세션 방식 | |
| 승인 흐름(터미널 끔 / 카드로 이음) | |
| Honcho 설정·워크스페이스·peer 이름 | |
| 음성 프로필 구성(켤 도구 묶음) | |
| 비밀 걸러내기 자리 | |
| 이미지 저장 여부(이미지 / screenAsk 답 글) | |
| 밖에서 온 세션 알아보는 법 | |
| 배경 세션 방식 | |
