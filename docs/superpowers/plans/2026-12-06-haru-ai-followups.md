# 하루 AI 개선 후속 계획: 남은 일 정리 (2026-12-06)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 개선(계획 `2026-12-06-haru-ai-improvements.md`)과 받아쓰기 모델 비교에서 남은 일을 끝낸다. 한글로 부른 영어 이름("하루" → Haru), 규칙이 잘못 읽는 말, 힌트 새어 나옴, 가끔 느린 테스트, 배운 표현 잊기 PC 확인이 대상이다.

**Architecture:** 대부분 규칙 쪽(매처·이름 추측)에서 AI 없이 고친다. AI 지시문은 한 줄만 더한다. Python은 받아쓰기 결과가 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓴다. 모델은 그대로 둔다(받아쓰기 모델 비교 결과, 로드맵 3단계 `[추가] 받아쓰기 모델 비교`).

**Tech Stack:** TypeScript(Electron main, vitest), Python(faster-whisper, pytest).

**Spec:** 따로 쓴 설계 문서는 없다. 근거는 로드맵 `plans/2026-12-01-haru-core-loop.md` 3단계의 `[추가] AI 평가 세트`("하루 열어줘" 0/3, "○○ 열어줘" 이름이 모두 빗나감), `[추가] 3단계 남은 일 모음`(잊기 PC 확인, 느린 테스트), `[추가] 받아쓰기 모델 비교`(①~⑤)다.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **"하루 열어줘"는 별명이 아니라 로마자 비교로 푼다.** 기본 별명 하루→Haru는 이 PC의 이 사용자만을 위한 땜질이라 다른 사람 PC에선 쓸모가 없다. 한글 이름을 로마자로 바꿔 영어 이름과 비교하면 "북담"→bookdam 같은 것도 같이 풀린다. AI 지시문 한 줄은 규칙이 못 찾을 때의 보험으로 같이 넣는다.
- **후속 듣기에서 힌트를 끄지 않는다.** 후속 답에는 "아니, 디코"처럼 이름이 들어가서 힌트가 필요하다. 대신 받아쓴 글이 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓴다(드문 경우에만 약 0.3초 더 듦).
- **"크롬"→"크롭"은 이미 풀려 있다.** 실제 앱에서는 규칙이 못 찾으면 `guessName`(자모 비교)이 크롬으로 고친다. 비교 채점은 매처만 써서 틀린 것으로 셌다. 테스트 하나로 확인만 한다.

## Global Constraints

- 브랜치 `feat/ai-followups`(main에서). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`, Python을 바꾸면 `voice/`에서 `.venv\Scripts\python -m pytest tests -q`.
- AI 지시문을 바꾸면 `tests/ai/budget.test.ts`(프롬프트+도구 29,000자, strict 선택 속성 24개)가 통과해야 한다.
- 해석을 바꾸면 평가 세트(`app/eval/cases.ts`)에 문장을 더하고, 끝에 `EVAL_REPEAT=3 npm run eval`로 기준 점수(계획 `2026-12-06-haru-ai-improvements.md` "기록")와 비교한다.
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

- [ ] **Step 1: 실패하는 테스트**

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

- [ ] **Step 2: 실행해서 실패 확인** — `npx vitest run tests/commands/fuzzyName.test.ts`, `romanize is not defined`.

- [ ] **Step 3: 구현** — 초성 19·중성 21·종성 28 표(국어의 로마자 표기법, 종성은 대표음 k/n/t/l/m/p/ng)로 `romanize`. `guessName`: 이름에 라틴 글자가 있고 말한 것이 한글이면 `levenshtein(romanize(spoken), romanize(name))`(글자 단위)로 비교하고, 기준은 `max(1, floor(0.3 × 이름 글자 수))`. 자모 비교와 같은 "정확히 같으면 null, 가까운 것이 하나뿐일 때만" 규칙을 함께 쓴다.

- [ ] **Step 4: 통과 확인** — 같은 명령, PASS.

- [ ] **Step 5: 평가 세트** — `cases.ts`의 "하루 열어줘"·"북담 열어줘"가 이제 AI 없이 맞는지 `npx vitest run tests/eval`로 보고, 맞으면 `layer: 'rule'`로 바꾼다(평가 하네스가 `guessName`을 쓰는 경로인지 먼저 확인. 아니면 `ai`로 두고 Ruling을 기록).

- [ ] **Step 6: 전체 검증 후 커밋** — `feat(names): match Hangul names to English ones by romanization`

### Task 2: AI 지시문에 "하루"와 한글로 읽은 이름 한 줄

**Files:**
- Modify: `app/src/main/ai/claudeInterpreter.ts`(`systemPrompt`)
- Test: `app/tests/ai/claudeInterpreter.test.ts`, `app/tests/ai/budget.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `systemPrompt()`에 `'10)'` 줄이 있고 "하루"와 "한글로" 두 낱말이 들어 있는지.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 한 줄 더하기** — `'10) "하루"는 네 이름이지만, 목록에 같은 소리의 프로젝트·앱(예: Haru)이 있으면 "하루 열어줘"·"하루 서버 켜줘"의 하루는 그 이름이다. 영어 이름을 한글로 읽은 말(예: 북담 → bookdam)도 같은 이름으로 본다.'`
- [ ] **Step 4: 통과 확인** — 위 두 파일 PASS(29,000자 안).
- [ ] **Step 5: 커밋** — `feat(ai): tell the interpreter that 하루 can be a project name`

### Task 3: 규칙이 잘못 읽는 말 (비교 ①~③)

**Files:**
- Modify: `app/src/main/commands/matcher.ts`, `app/src/main/commands/mishearing.ts`
- Test: `app/tests/commands/matcher.test.ts`, `app/tests/commands/mishearing.test.ts`
- Modify: `app/eval/cases.ts`

- [ ] **Step 1: 실패하는 테스트**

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

- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현**
  - ① 앱 규칙 앞에 `^(?:vs\s*코드|vscode|브이에스\s*코드|비주얼\s*스튜디오\s*코드)(?:로|에서)\s*(?:(.+?)\s+)?열` → `withProject('openProject', …)`(대소문자 무시). 앱 규칙은 이름 끝의 `을|를`을 뗀다(뗀 뒤 2글자 미만이면 떼지 않음).
  - ② 서버·로그 규칙에서 프로젝트 자리 끝의 `개발`을 뗀다(`(.*?)\s*(?:개발\s*)?서버`). "개발"만 남으면 프로젝트 없음. Review Focus 3: "개발"이라는 프로젝트가 있으면 "개발 프로젝트 서버 켜줘"로 부를 수 있으므로 받아들인다(Ruling으로 기록).
  - ③ `mishearing.ts`에 낱말 전체 바꾸기: `\bbuild\b`→빌드, `\btest(s)?\b`→테스트(대소문자 무시, 앞뒤가 라틴 글자·숫자·`-`이면 안 바꿈).
- [ ] **Step 4: 통과 확인**, 기존 매처·평가 테스트 모두 PASS.
- [ ] **Step 5: 평가 세트에 위 문장 중 5개 이상 더하기**(`layer: 'rule'`), `npx vitest run tests/eval`.
- [ ] **Step 6: 커밋** — `fix(matcher): VS Code phrasing, 개발 서버, and English task words`

### Task 4: 받아쓴 글이 힌트 단어뿐이면 힌트 없이 다시 (비교 ⑤)

**Files:**
- Modify: `voice/haru_voice/transcriber.py`
- Test: `voice/tests/test_transcriber.py`

- [ ] **Step 1: 실패하는 테스트** — 가짜 모델이 `hotwords`가 있으면 "Addictionary", 없으면 "응"을 돌려줄 때 `transcribe()`가 "응"이고 모델이 두 번 불렸는지. 힌트 없이 다시 한 결과가 빈 글이면 "Addictionary"를 그대로 돌려주는지. "크롬 켜줘"처럼 힌트 아닌 낱말이 있으면 한 번만 부르는지.
- [ ] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests/test_transcriber.py -q`.
- [ ] **Step 3: 구현** — 받아쓴 글의 낱말(공백으로 나누고 끝 문장부호 뗌)이 모두 힌트 단어이고 "하루야" 하나뿐이 아니면(호출어만 말한 경우는 정상), 힌트 없이 한 번 더 받아쓰고 빈 글이 아니면 그것을 쓴다.
- [ ] **Step 4: 통과 확인**, pytest 전체 PASS.
- [ ] **Step 5: 받아쓰기 비교로 확인** — 비교 녹음 210개(`build_sets`)에서 힌트 있음 설정으로 다시 돌려 "응"→"Addictionary"가 사라지고 다른 문장이 나빠지지 않았는지 본다(`haru_voice.train.bench_asr`).
- [ ] **Step 6: 커밋** — `fix(voice): retry without hints when the transcript is only hint words`

### Task 5: 가끔 느린 테스트

**Files:**
- Modify: `app/tests/learn/history.test.ts`, `app/tests/learn/phrases.test.ts`(필요할 때만)

- [ ] **Step 1: 원인 보기** — 두 파일을 5번 돌려(`npx vitest run tests/learn --reporter=verbose`) 각 테스트 시간을 본다. 1초를 넘는 테스트가 없으면 PC가 바빴던 것이므로 바꾸지 않고 로드맵에 "재현 안 됨"으로 적는다.
- [ ] **Step 2: 느린 테스트가 있으면** — 무엇이 느린지(큰 파일 쓰기, 2,000줄 만들기 등) 고쳐서 줄이고, 줄일 수 없으면 그 파일 맨 위에 `vi.setConfig({ testTimeout: 15_000 })`.
- [ ] **Step 3: 커밋(바꿨을 때만)** — `test(learn): keep slow history/phrase tests under the timeout`

### Task 6: PC 확인과 마무리

Claude가 가짜 음성(`HARU_VOICE_DIR`)으로 실제 앱을 띄워 한다(4단계 PC 확인과 같은 방식, 사용자 `%APPDATA%\Haru`는 PowerShell로 백업하고 끝나면 되돌림).

- [ ] **Step 1: 배운 표현 잊기 (3-3 PC 확인 ②와 같은 날 넣은 것)**
  ① AI로 배운 표현을 하나 만든 뒤 "잘못 알아들었어" → 지워짐(1분 뒤에도, 5분 안이면) ② 그사이 다른 카드가 뜨면 지워지지 않음 ③ 맨 "아니"는 30초 안에만 ④ 배운 표현 카드의 "잘못 알아들었어" 버튼 ⑤ 이름이 고정된 표현이 못 찾으면 지우고 AI로 ⑥ 30일 안 쓴 표현은 시작할 때 지워짐(`memory.json`의 `lastUsed`를 31일 전으로 바꿔서).
- [ ] **Step 2: 이 계획의 것** — "하루 열어줘"·"북담 열어줘"·"VS 코드로 열어줘"·"개발 서버 로그 보여줘"·"Build 해줘"가 실제 앱에서 맞게 도는지.
- [ ] **Step 3: 평가** — `EVAL_REPEAT=3 npm run eval`, 기준 점수와 비교해 "기록"에 남긴다.
- [ ] **Step 4: 문서** — 로드맵 3단계에 결과 `[추가]`, CLAUDE.md(이름 추측에 로마자 비교, 힌트 다시 받아쓰기) 고치고 커밋. main에 합치는 것은 사용자에게 묻는다.

## 기록

(작업하면서 채운다)
