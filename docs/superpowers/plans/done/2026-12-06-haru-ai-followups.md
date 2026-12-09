# 하루 AI 개선 후속 계획: 남은 일 정리 (2026-12-06)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 개선(계획 `2026-12-06-haru-ai-improvements.md`)과 받아쓰기 모델 비교에서 남은 일을 끝낸다. 한글로 부른 영어 이름("하루" → Haru), 규칙이 잘못 읽는 말, 힌트 새어 나옴, 가끔 느린 테스트, 배운 표현 잊기 PC 확인이 대상이다.

**Architecture:** 대부분 규칙 쪽(매처·이름 추측)에서 AI 없이 고친다. AI 지시문은 한 줄만 더한다. Python은 받아쓰기 결과가 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓴다. 모델은 그대로 둔다(받아쓰기 모델 비교 결과, 로드맵 3단계 `[추가] 받아쓰기 모델 비교`).

**Tech Stack:** TypeScript(Electron main, vitest), Python(faster-whisper, pytest).

**Spec:** 따로 쓴 설계 문서는 없다. 근거는 로드맵 `plans/done/2026-12-01-haru-core-loop.md` 3단계의 `[추가] AI 평가 세트`("하루 열어줘" 0/3, "○○ 열어줘" 이름이 모두 빗나감), `[추가] 3단계 남은 일 모음`(잊기 PC 확인, 느린 테스트), `[추가] 받아쓰기 모델 비교`(①~⑤)다.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **"하루 열어줘"는 별명이 아니라 로마자 비교로 푼다.** 기본 별명 하루→Haru는 이 PC의 이 사용자만을 위한 땜질이라 다른 사람 PC에선 쓸모가 없다. 한글 이름을 로마자로 바꿔 영어 이름과 비교하면 "북담"→bookdam 같은 것도 같이 풀린다. AI 지시문 한 줄은 규칙이 못 찾을 때의 보험으로 같이 넣는다.
- **후속 듣기에서 힌트를 끄지 않는다.** 후속 답에는 "아니, 디코"처럼 이름이 들어가서 힌트가 필요하다. 대신 받아쓴 글이 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓴다(드문 경우에만 약 0.3초 더 듦).
- **"크롬"→"크롭"은 이미 풀려 있다.** 실제 앱에서는 규칙이 못 찾으면 `guessName`(자모 비교)이 크롬으로 고친다. 비교 채점은 매처만 써서 틀린 것으로 셌다. 테스트 하나로 확인만 한다.

## Global Constraints

- 브랜치 `feat/ai-followups`(main에서). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`, Python을 바꾸면 `voice/`에서 `.venv\Scripts\python -m pytest tests -q`.
- AI 지시문을 바꾸면 `tests/ai/budget.test.ts`(프롬프트+도구 29,000자, strict 선택 속성 24개)가 통과해야 한다.
- 해석을 바꾸면 평가 세트(`app/eval/cases.ts`)에 문장을 더하고, 끝에 `EVAL_REPEAT=3 npm run eval`로 기준 점수(계획 `2026-12-06-haru-ai-improvements.md` "기록")와 비교한다.
- **PC 확인은 모두 Claude가 한다**(사용자 결정 2026-12-06): 배운 표현 잊기 PC 확인과, 이 계획을 하다 생기는 PC 확인 전부. 방법은 4단계 PC 확인과 같다. 사용자 `%APPDATA%\Haru`를 PowerShell로 백업하고, 하루를 PowerShell에서 가짜 음성(`HARU_VOICE_DIR`, `inbox.txt` 한 줄 = 받아쓴 말, `wake|` 앞붙임 = 호출어)으로 띄우고, 오버레이는 CDP(9333)로 읽고, 실제 API 키로 AI까지 돌린다. 끝나면 되돌린다. 마이크로 말해야만 볼 수 있는 것은 사용자 녹음(`bench_asr` 세트)을 실제 음성 프로세스 코드에 넣어 대신하고, 그래도 안 되는 것만 "사용자 확인 필요"로 기록에 남긴다.
- OS 호출은 주입한 `Exec`/`Spawner`로만. 셸 heredoc으로 코드를 고치지 않는다(Edit/Write).

## Review Focus

1. 로마자 비교가 엉뚱한 이름을 고르는 것: 짧은 한글("vs", "코드")이 짧은 영어 이름에 붙으면 안 된다. 거리 기준과 "가까운 이름이 하나뿐" 규칙을 지켜야 한다.
2. 조사 떼기가 이름을 망가뜨리는 것: 이름 자체가 "를/을"로 끝나는 앱은 거의 없지만, 떼기 전에 그대로 찾고 못 찾을 때만 떼는 것이 안전하다.
3. "개발"이라는 이름의 프로젝트가 실제로 있을 때: "개발 서버 켜줘"가 그 프로젝트를 고르지 못하게 되면 안 된다.
4. 영어 받아쓰기 바꾸기가 다른 낱말을 바꾸는 것: "latest", "contest", "Build-Tools" 같은 것은 그대로 둬야 한다(낱말 전체만).
5. 힌트 없이 다시 받아쓴 결과가 빈 글이면 원래 글을 쓴다(아무것도 안 들린 것보다 나음).

---

### Task 1: 한글로 부른 영어 이름을 로마자로 비교

**Files:**
- Modify: `app/src/main/commands/fuzzyName.ts`
- Test: `app/tests/commands/fuzzyName.test.ts`
- Modify: `app/eval/cases.ts`

**Interfaces:**
- Produces: `romanize(s: string): string`(한글 음절 → 국어의 로마자 표기법 글자, 한글 아닌 글자는 소문자, 공백·`_`·`-` 버림). `guessName(spoken, names)`의 시그니처는 그대로.

- [x] **Step 1: 실패하는 테스트**

```ts
test('romanize', () => {
  expect(romanize('하루')).toBe('haru')
  expect(romanize('북담')).toBe('bukdam')
})
test('a Hangul name finds the English one it sounds like', () => {
  expect(guessName('하루', ['Haru', 'bookdam', 'Path Mix'])).toBe('Haru')
  expect(guessName('북담', ['Haru', 'bookdam', 'Path Mix'])).toBe('bookdam')
})
test('too far or too many stays null', () => {
  expect(guessName('코드', ['Haru', 'bookdam'])).toBeNull()
  expect(guessName('하루', ['Haru', 'Haro'])).toBeNull()
})
test('크롭 is guessed as 크롬 (already true, kept as a check)', () => {
  expect(guessName('크롭', ['크롬', '디스코드'])).toBe('크롬')
})
```

- [x] **Step 2: 실행해서 실패 확인** — `npx vitest run tests/commands/fuzzyName.test.ts`, `romanize is not defined`.

- [x] **Step 3: 구현** — 초성 19·중성 21·종성 28 표(국어의 로마자 표기법, 종성은 대표음 k/n/t/l/m/p/ng)로 `romanize`. `guessName`: 이름에 라틴 글자가 있고 말한 것이 한글이면 `levenshtein(romanize(spoken), romanize(name))`(글자 단위)로 비교하고, 기준은 `max(1, floor(0.3 × 이름 글자 수))`. 자모 비교와 같은 "정확히 같으면 null, 가까운 것이 하나뿐일 때만" 규칙을 함께 쓴다.

- [x] **Step 4: 통과 확인** — 같은 명령, PASS.

- [x] **Step 5: 평가 세트** — `cases.ts`의 "하루 열어줘"·"북담 열어줘"가 이제 AI 없이 맞는지 `npx vitest run tests/eval`로 보고, 맞으면 `layer: 'rule'`로 바꾼다(평가 하네스가 `guessName`을 쓰는 경로인지 먼저 확인. 아니면 `ai`로 두고 Ruling을 기록).

- [x] **Step 6: 전체 검증 후 커밋** — `feat(names): match Hangul names to English ones by romanization`
- [x] **Step 7: PC 확인(Claude, 키 없이)** — 가짜 음성으로 `wake|하루야 하루 열어줘`, `하루 서버 켜줘`(단축키 말) → "'Haru'로 알아들었어요"와 함께 Haru가 열리는지, 호출어 없는 `하루 열어줘`(영상 소리 같은 말)는 추측하지 않는지. 결과는 "기록"에.

### Task 2: AI 지시문에 "하루"와 한글로 읽은 이름 한 줄

**Files:**
- Modify: `app/src/main/ai/claudeInterpreter.ts`(`systemPrompt`)
- Test: `app/tests/ai/claudeInterpreter.test.ts`, `app/tests/ai/budget.test.ts`

- [x] **Step 1: 실패하는 테스트** — `systemPrompt()`에 `'10)'` 줄이 있고 "하루"와 "한글로" 두 낱말이 들어 있는지.
- [x] **Step 2: 실패 확인.**
- [x] **Step 3: 한 줄 더하기** — `'10) "하루"는 네 이름이지만, 목록에 같은 소리의 프로젝트·앱(예: Haru)이 있으면 "하루 열어줘"·"하루 서버 켜줘"의 하루는 그 이름이다. 영어 이름을 한글로 읽은 말(예: 북담 → bookdam)도 같은 이름으로 본다.'`
- [x] **Step 4: 통과 확인** — 위 두 파일 PASS(29,000자 안).
- [x] **Step 5: 커밋** — `feat(ai): tell the interpreter that 하루 can be a project name`
- [x] **Step 6: PC 확인(Claude, 실제 키)** — Task 1의 로마자 비교로 안 풀리는 말(예: "하루 프로젝트 서버 로그 보여줘"를 AI로 보내게 되는 말, "패스믹스 열어줘")을 가짜 음성으로 넣어 AI가 맞는 이름을 고르는지, "AI 얼마나 썼어?"의 시간·비용이 목표($0.002·6초) 안인지.

### Task 3: 규칙이 잘못 읽는 말 (비교 ①~③)

**Files:**
- Modify: `app/src/main/commands/matcher.ts`, `app/src/main/commands/mishearing.ts`
- Test: `app/tests/commands/matcher.test.ts`, `app/tests/commands/mishearing.test.ts`
- Modify: `app/eval/cases.ts`

- [x] **Step 1: 실패하는 테스트**

```ts
// ① VS Code로 여는 말, 앱 이름의 조사
expect(matchIntent('VS 코드로 열어줘')).toEqual({ kind: 'openProject' })
expect(matchIntent('VS 코드로 하루 열어줘')).toEqual({ kind: 'openProject', project: '하루' })
expect(matchIntent('VS 코드를 열어줘')).toEqual({ kind: 'launchApp', app: 'VS 코드' })
expect(matchIntent('크롬을 켜줘')).toEqual({ kind: 'launchApp', app: '크롬' })
// ② "개발 서버"는 프로젝트 이름이 아님
expect(matchIntent('개발 서버 로그 보여줘')).toEqual({ kind: 'showLogs' })
expect(matchIntent('개발 서버 켜줘')).toEqual({ kind: 'startServer' })
expect(matchIntent('하루 개발 서버 꺼줘')).toEqual({ kind: 'stopServer', project: '하루' })
// ③ 영어로 받아쓴 명령 낱말
expect(matchIntent('Build 해줘')).toEqual({ kind: 'runBuild' })
expect(matchIntent('Test 멈춰')).toEqual({ kind: 'stopTests' })
expect(matchIntent('test 돌려줘')).toEqual({ kind: 'runTests' })
expect(matchIntent('latest 열어줘')).toEqual({ kind: 'launchApp', app: 'latest' })
```

- [x] **Step 2: 실패 확인.**
- [x] **Step 3: 구현**
  - ① 앱 규칙 앞에 `^(?:vs\s*코드|vscode|브이에스\s*코드|비주얼\s*스튜디오\s*코드)(?:로|에서)\s*(?:(.+?)\s+)?열` → `withProject('openProject', …)`(대소문자 무시). 앱 규칙은 이름 끝의 `을|를`을 뗀다(뗀 뒤 2글자 미만이면 떼지 않음).
  - ② 서버·로그 규칙에서 프로젝트 자리 끝의 `개발`을 뗀다(`(.*?)\s*(?:개발\s*)?서버`). "개발"만 남으면 프로젝트 없음. Review Focus 3: "개발"이라는 프로젝트가 있으면 "개발 프로젝트 서버 켜줘"로 부를 수 있으므로 받아들인다(Ruling으로 기록).
  - ③ `mishearing.ts`에 낱말 전체 바꾸기: `\bbuild\b`→빌드, `\btest(s)?\b`→테스트(대소문자 무시, 앞뒤가 라틴 글자·숫자·`-`이면 안 바꿈).
- [x] **Step 4: 통과 확인**, 기존 매처·평가 테스트 모두 PASS.
- [x] **Step 5: 평가 세트에 위 문장 중 5개 이상 더하기**(`layer: 'rule'`), `npx vitest run tests/eval`.
- [x] **Step 6: 커밋** — `fix(matcher): VS Code phrasing, 개발 서버, and English task words`
- [x] **Step 7: PC 확인(Claude)** — 가짜 음성으로 "VS 코드로 열어줘"(앞 창이 Haru VS Code일 때 그 프로젝트가 열림), "VS 코드를 열어줘"(VS Code 앱이 켜짐), "개발 서버 로그 보여줘", "Build 해줘"·"Test 멈춰"(빌드·테스트 카드가 뜨고 멈춤).

### Task 4: 받아쓴 글이 힌트 단어뿐이면 힌트 없이 다시 (비교 ⑤)

**Files:**
- Modify: `voice/haru_voice/transcriber.py`
- Test: `voice/tests/test_transcriber.py`

- [x] **Step 1: 실패하는 테스트** — 가짜 모델이 `hotwords`가 있으면 "Addictionary", 없으면 "응"을 돌려줄 때 `transcribe()`가 "응"이고 모델이 두 번 불렸는지. 힌트 없이 다시 한 결과가 빈 글이면 "Addictionary"를 그대로 돌려주는지. "크롬 켜줘"처럼 힌트 아닌 낱말이 있으면 한 번만 부르는지.
- [x] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests/test_transcriber.py -q`.
- [x] **Step 3: 구현** — 받아쓴 글의 낱말(공백으로 나누고 끝 문장부호 뗌)이 모두 힌트 단어이고 "하루야" 하나뿐이 아니면(호출어만 말한 경우는 정상), 힌트 없이 한 번 더 받아쓰고 빈 글이 아니면 그것을 쓴다.
- [x] **Step 4: 통과 확인**, pytest 전체 PASS.
- [x] **Step 5: 받아쓰기 비교로 확인** — 비교 녹음 210개(`build_sets`)에서 힌트 있음 설정으로 다시 돌려 "응"→"Addictionary"가 사라지고 다른 문장이 나빠지지 않았는지 본다(`haru_voice.train.bench_asr`).
- [x] **Step 6: 커밋** — `fix(voice): retry without hints when the transcript is only hint words`
- [x] **Step 7: PC 확인(Claude)** — 진짜 음성 프로세스(`python -m haru_voice`)를 띄우고 앱이 보내는 것과 같은 `hints`를 준 뒤, 비교에서 "Addictionary"로 나온 "응" 녹음을 마이크 대신 넣어(녹음기에 파일을 주는 개발용 입력이 없으면 `Transcriber`를 실제 모델로 만들어 그 녹음을 직접 받아쓰게 함) "응"이 나오는지, 앱의 후속 듣기에서 그 "응"이 확인 카드를 누르는지(가짜 음성으로 같은 글을 넣어). 마이크로 직접 말하는 확인은 사용자 몫으로 기록에 남긴다.

### Task 5: 가끔 느린 테스트

**Files:**
- Modify: `app/tests/learn/history.test.ts`, `app/tests/learn/phrases.test.ts`(필요할 때만)

- [x] **Step 1: 원인 보기** — 두 파일을 5번 돌려(`npx vitest run tests/learn --reporter=verbose`) 각 테스트 시간을 본다. 1초를 넘는 테스트가 없으면 PC가 바빴던 것이므로 바꾸지 않고 로드맵에 "재현 안 됨"으로 적는다.
- [x] **Step 2: 느린 테스트가 있으면** — 무엇이 느린지(큰 파일 쓰기, 2,000줄 만들기 등) 고쳐서 줄이고, 줄일 수 없으면 그 파일 맨 위에 `vi.setConfig({ testTimeout: 15_000 })`.
- [x] **Step 3: 커밋(바꿨을 때만)** — `test(learn): keep slow history/phrase tests under the timeout`

### Task 6: PC 확인과 마무리

Claude가 한다(Global Constraints의 방법). 각 Task의 PC 확인은 그 Task 끝에서 하고, 여기서는 배운 표현 잊기 확인과 전체를 한 번 더 이어서 본다.

- [x] **Step 1: 배운 표현 잊기 (3-3 PC 확인 ②와 같은 날 넣은 것)**
  ① AI로 배운 표현을 하나 만든 뒤 "잘못 알아들었어" → 지워짐(1분 뒤에도, 5분 안이면) ② 그사이 다른 카드가 뜨면 지워지지 않음 ③ 맨 "아니"는 30초 안에만 ④ 배운 표현 카드의 "잘못 알아들었어" 버튼 ⑤ 이름이 고정된 표현이 못 찾으면 지우고 AI로 ⑥ 30일 안 쓴 표현은 시작할 때 지워짐(`memory.json`의 `lastUsed`를 31일 전으로 바꿔서).
  ⑦ AI 개선 계획의 기억("○○ 기억해"·"기억한 거 보여줘"·"N번 기억 잊어줘")과 묶음 만들기·쓰기·지우기도 한 번 더(실제 키).
- [x] **Step 2: 이 계획의 것 한 번에** — Task 1~4의 PC 확인 문장을 한 번에 다시 돌려 서로 깨뜨리지 않았는지. 바꾼 것이 생기면 그 확인도 여기서 한다.
- [x] **Step 3: 평가** — `EVAL_REPEAT=3 npm run eval`, 기준 점수와 비교해 "기록"에 남긴다.
- [x] **Step 4: 문서** — 로드맵 3단계에 결과 `[추가]`, CLAUDE.md(이름 추측에 로마자 비교, 힌트 다시 받아쓰기) 고치고 커밋. main에 합치는 것은 사용자에게 묻는다.

## 기록

- **구현 (2026-12-06, Claude, `feat/ai-followups`)**: Task 1~5 모두 커밋. 앱 테스트 1189, Python 테스트 158, typecheck·build 통과.
  - Task 1: 로마자 비교(`romanize`)는 한글로 말한 이름과 라틴 글자가 있는 이름 사이에서만, 기준 `max(1, floor(0.3 × 로마자 이름 길이))`. "정확히 같으면 추측 안 함"은 글자 그대로 같을 때만(로마자 거리 0인 "하루"/Haru는 추측함). 계획과 다르게 한 것: 평가 하네스로 보니 "하루 열어줘"는 매처가 앱 켜기로 읽고 앱 이름만 추측해서 여전히 못 찾음 → Orchestrator가 "○○ 열어줘"에서 앱 추측이 없으면 프로젝트 이름도 추측한다. "하루 열어줘"·"북담 열어줘"·"하루 프로젝트 열어줘"·"하루 서버 켜줘"는 평가 세트에서 `rule`로 바꿈.
  - Task 2: 지시문 예는 "북담 → bookdam" 대신 "패스믹스 → Path Mix"(기억한 규칙 bookdam이 캐시된 시스템 프롬프트에 없어야 한다는 기존 테스트 때문). 크기 테스트 통과.
  - Task 3: "VS 코드"가 앱 별명에 없어 매처만 고쳐선 VS Code를 못 찾음 → 앱 별명을 공백·대소문자 무시로 찾고 `vs코드` 별명 추가. 영어 Build/Test는 계획의 "낱말 전체"가 "Build Tools 켜줘"·"test 프로젝트 열어줘"까지 바꿔서, 명령 동사(해·돌려·실행·시작·로그·멈·중지·그만·꺼) 바로 앞일 때만 바꾼다. "개발"이라는 프로젝트는 "개발 프로젝트 서버 켜줘"로만 부를 수 있다. 평가 세트에 8문장 더함.
  - Task 4: 녹음 210개를 `bench_asr`에 새로 넣은 "지금+다시"(앱과 같은 `Transcriber` 경로)로 재 보니 "지금"과 점수가 똑같다(나빠진 것 없음, 238ms). 힌트 단어뿐인 받아쓰기는 3개: 잡음 2개(힌트 목록 → 다른 잡음 글)와, 힌트에 앱 이름 전체(Google Chrome·Visual Studio Code·bookdam 등)를 넣었을 때의 "응" 하나("Addictionary Path Mix" → 다시 받아써도 "다음 영상에서 만나요."). 그 "응" 녹음은 힌트 없이·beam 1·이전 글 끔·프롬프트·환각 기준 모두 같은 환각이고 VAD를 꺼야 "음"이 된다 → 힌트 덤프는 없어지지만 "응"이 되지는 않는다(후속 듣기는 둘 다 버린다). 마이크로 직접 말하는 확인은 사용자 몫.
  - Task 5: 혼자 돌려도 history "keeps the last 2000 lines" 약 0.8초, phrases "cap 500" 약 1.0초(5번 모두). 실제 파일 쓰기라 줄이려면 코드를 시험용으로 바꿔야 해서 두 파일의 제한만 15초로.
- **PC 확인 (2026-12-06, Claude, API 키 없이)**: `npm run dev` + 가짜 음성(`HARU_VOICE_DIR`, `inbox.txt`), 오버레이는 CDP 9333. 사용자 `%APPDATA%\Haru`의 memory·config·history·actions는 백업 후 되돌림(해시 같음). 확인용 배운 표현은 memory.json에 직접 넣음(키가 없어 AI로 배울 수 없어서).
  - Task 1: "하루야 하루 열어줘" → "Haru 열었어요 · 'Haru'(으)로 알아들었어요", "하루 서버 로그 보여줘"(단축키) → Haru, "북담 열어줘" → bookdam. 호출어로 깼는데 받아쓰기에 호출어가 없는 "하루 열어줘"도 Haru를 추측한다 — 계획은 "추측하지 않는지"였지만 이것은 2026-12-05 사용자 결정(`aiOnNameMiss`)대로다. (원래 있던 것: 호출어 자리의 "Haru 열어줘"는 Haru를 호출어로 떼서 "열어줘"만 남는다.)
  - Task 3: "VS 코드로 열어줘" → 앞의 VS Code 창 프로젝트(bookdam), "VS 코드를 열어줘" → VS Code 켬, "개발 서버 로그 보여줘" → 프로젝트 없음으로 처리, "Build 해줘" → 빌드 확인 카드("아니"로 취소), "Test 멈춰" → "돌고 있는 테스트나 빌드가 없어요", "크롬을 켜줘" → 크롬.
  - Task 4(앱 쪽): 확인 카드 뒤 후속 듣기에 "다음 영상에서 만나요."는 무시, "응"은 카드를 눌러 포트 프로세스 종료.
  - Task 6 ① 65초 뒤 "잘못 알아들었어" → 지움 ② 그사이 다른 말풍선 → "잊을 게 없어요" ③ 맨 "아니" 3초 뒤 → 지움, 35초 뒤 → "확인할 게 없어요"(남음) ④ 배운 표현 확인 카드의 "잘못 알아들었어" 버튼 → 지움 ⑤ 이름 고정 표현이 못 찾음 → 지우고 AI로(키 없음 안내) ⑥ 31일 전 표현 → 처음 읽을 때 지워짐 ⑦ 기억 저장·보기·지우기, 묶음 만들기·실행·목록·지우기 통과. 단 "블로그 기억 잊어줘"가 "'블로그 기억'에 대한 기억은 없어요"였다(이 계획 전부터 있던 매처 버그) → 고치고 앱을 다시 띄워 확인.
- **브랜치 전체 검토 (2026-12-06, Claude 자체 검토)**: 앱은 "Path Mix"처럼 공백이 든 이름을 힌트 하나로 보내는데 힌트 단어 판정이 낱말 단위라 "Addictionary Path Mix"를 힌트뿐인 글로 못 봤다(비교 측정은 힌트를 공백으로 나눠 넣어서 안 드러남) → 힌트도 낱말로 나눠 비교하게 고침. 또 Task 3에서 넣은 앱 별명 키 `vs코드`가 이름 추측 후보에도 들어가 "코드 열어줘"를 VS Code로 추측했다(Review Focus 1) → 라틴 글자 별명 키를 빼고, 별명 찾기에서 앞의 "VS"를 "브이에스"로 읽게 고침. 시험 중 `%APPDATA%\Haru`에 바뀐 다른 파일은 Electron 자체 파일(DevToolsActivePort·DIPS-wal·Preferences)뿐.
- **API 키 확인 (2026-12-06, Claude, 사용자가 키를 넣은 뒤)**: 같은 방법(가짜 음성, 데이터 백업·되돌림)으로 실제 키를 넣어 확인. "에니그마 게임 열어줘" → AI(Haiku)가 enigma-game, "하루 프로젝트 서버 로그 보여줘" → AI가 Haru(규칙의 이름 "하루 프로젝트"는 로마자 비교로도 멀어 AI로 감, 맞음), "플레이리스트 만드는 프로젝트 열어줘" → "'Path Mix' 말하는 거죠?" → "응" → 열고 별명 저장, "마이 에이아이 에이전트 열어줘" → my-ai-agent. "패스믹스 열어줘"는 전에 배운 별명으로 규칙이 처리. 묶음 "'회의 모드'라고 하면 디코 좀 띄우고 클로드 보여줘"의 "디코 좀 띄우고"를 AI가 Discord 켜기로 읽음(취소함). "AI 얼마나 썼어?": 처음 두 번은 한 번에 $0.0023(지시문이 바뀌어 캐시를 새로 씀), 그 뒤 $0.00027·$0.00023, 1.6~2.3초 → 목표($0.002·6초) 안.
- **평가 (2026-12-06, `EVAL_REPEAT=3`, 112문장)**: 평균 99% (최저 99%, 최고 99%), rule 174/174, learned 24/24, ai 135/138. 한 번 $0.041(Sonnet 12번 $0.058 중 대부분이 5분 캐시 쓰기), AI 중앙값 $0.00020·1.7초, 오류 0. 기준(계획 `2026-12-06-haru-ai-improvements.md` F: 평균 98%, 최저 96%, ai 150/156, $0.043)보다 같거나 나음. 흔들림 2개(블로그 프로젝트 열어줘 1/3, 배포는 내일 하자 2/3)는 F에서도 흔들린 AI 문장. "하루 열어줘"는 이제 규칙이 맞힘(F에서 0/3).
