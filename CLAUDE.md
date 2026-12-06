# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트

**하루(Haru)**는 Windows 11 화면 구석에 사는 캐릭터형 음성 비서다. 2026-12-06부터 개발 비서에서 Atticus 같은 범용 비서로 넓히는 중이다(로드맵 3.5단계). 단축키(나중에는 호출어 "하루야")를 누르고 한국어로 말하면, 개발 잡일(앱 실행, 포트 확인·종료, VS Code로 프로젝트 열기, 개발 서버 켜기·끄기·로그)을 처리하고 캐릭터의 말풍선·카드·로그 패널로 결과를 보여준다. 목소리(TTS)는 없다. 사용자는 지금 한 명(개발자 본인)이지만 다른 사람도 불편 없이 쓸 수 있게 만든다.

- 대화와 문서는 한국어로 쓴다.
- Windows 11 전용. 셸 호출은 Windows PowerShell 5.1(`powershell.exe -NoProfile -NonInteractive`). WSL 비지원.
- GPU: RTX 4050 Laptop(VRAM 6GB). 음성 모델은 GPU, 실패하면 CPU로 내려간다.

## 로드맵과 계획 (규칙)

**로드맵·설계·계획은 모두 `docs/superpowers/`에 있다.**
- `docs/superpowers/specs/` = 설계 문서. `2026-12-01-haru-design.md`(전체 설계), `2026-12-02-haru-settings-design.md`(4~7단계 결정. 게임 모드는 이 문서가 앞 문서보다 우선), `2026-12-06-haru-general-assistant-design.md`(3.5단계 범용 비서. 처음 설계의 "보던 창을 떠나지 않는다" 원칙과 개발 전용 정의를 대체)
- `docs/superpowers/plans/` = 단계별 구현 계획. `2026-12-01-haru-core-loop.md`의 맨 위에 **전체 로드맵(1~7단계)**이 있다.

**새 단계를 시작할 때는 로드맵과 관련 설계 문서를 먼저 읽고, 그 단계의 구체적인 계획을 `docs/superpowers/plans/YYYY-MM-DD-<주제>.md`로 새로 쓴 뒤 구현한다.** 설계 문서에 "(사용자 결정)"으로 적힌 것은 다시 묻거나 바꾸지 않는다.

**작업 중 "나중에 하자"처럼 미룬 일이나 결정은 메모리가 아니라 로드맵의 해당 단계 아래에 `[추가] … (날짜)`로 적고 커밋한다.** 맞는 단계가 없으면 사용자와 상의해 단계를 정한다.

현재 상태: 1~3단계를 모두 `main`에 합쳤다(2026-12-04). 2단계(호출어)의 수동 E2E 일부는 미룸(로드맵 2단계 `[추가]`). 3단계는 3-1(AI와 검색), 3-2(개발 흐름: Claude Code 알림, 빌드·테스트, 포트 주인), 3-3(말투 학습: AI가 맞힌 표현을 틀로 기억, 후보 카드, 실행 기록, 최근 본 프로젝트. 설계 `specs/2026-12-04-haru-phrase-learning-design.md`, 계획 `plans/2026-12-04-haru-phrase-learning.md`)이고, PC 확인 A(키 없이)·B(키 넣고)까지 마쳤다(결과는 로드맵 3단계 `[추가]`). 3-2의 프로젝트 한 줄 설명·테스트 실패 AI 요약(계획 `plans/2026-12-05-haru-project-descriptions.md`)도 실제 API로 확인하고 `main`에 합쳤다(2026-12-05, 결과는 로드맵 3단계 `[추가]`, 앱을 띄운 확인은 남음). 음성 인식 개선(설계 `specs/2026-12-04-haru-voice-accuracy-design.md`, 계획 `plans/2026-12-04-haru-voice-accuracy.md`)도 시험용 녹음 세트 비교와 PC 확인을 마치고 `main`에 합쳤다(2026-12-05, 후속 듣기·"○○ 열어줘" 포함, 결과는 로드맵 3단계 `[추가]`). Google 연결(Gmail·캘린더, 설계 `specs/2026-12-05-haru-google-design.md`, 계획 `plans/2026-12-05-haru-google.md`, 준비 안내 `docs/google-setup.md`)도 실제 Google 연결까지 확인하고 `main`에 합쳤다(2026-12-06. 메일·일정 알림 PC 확인 ③~⑬은 미룸, 로드맵 3단계 `[추가]`). AI 평가 세트(설계 `specs/2026-12-06-haru-ai-eval-design.md`, 계획 `plans/2026-12-06-haru-ai-eval.md`)도 `main`에 합쳤다(2026-12-06. 평가로 찾은 규칙 버그 2개를 고친 뒤 실제 키로 90/90, 기준 점수는 로드맵 3단계 `[추가] AI 평가 세트`). AI 개선(계획 `plans/2026-12-06-haru-ai-improvements.md`: 평가 반복, 비용 기록, Sonnet 올리기, 배운 표현 일반화, "기억해", 묶음)과 3.5단계 1번 안전(계획 `plans/2026-12-06-haru-safety.md`)은 PC 확인을 마치고 `main`에 합쳤다(2026-12-06, 답 카드 마크다운 지우기·서버 켤 때 `npm install` 포함). 4단계 게임 모드 + 오버레이 조작(계획 `plans/2026-12-06-haru-game-mode.md`)도 PC 확인을 마치고 `main`에 합쳤다(2026-12-06. 단축키는 F7·F8로 나누지 않고 듣기 F8 그대로, 숨기기 키 없음. 사용자 결정). AI 개선 후속(계획 `plans/2026-12-06-haru-ai-followups.md`: 로마자 이름 비교, 매처 고침, 힌트 다시 받아쓰기)은 실제 키 PC 확인과 평가(`EVAL_REPEAT=3` 평균 99%)까지 마치고 `main`에 합쳤다(2026-12-06). 3.5단계 2번 즉시 명령(계획 `plans/2026-12-06-haru-instant-commands.md`)은 구현·평가(최종 387 중 386, 평균 100%)·최종 리뷰·Claude의 PC 확인까지 마치고 `main`에 합쳤다(2026-12-07. 말로 앱을 끌 때 확인 카드는 띄우지 않는다, 사용자 결정 2026-12-07. 미디어 키·클립보드·여러 화면·Docker 켜고 끄기는 사용자 확인 남음, 로드맵 3.5단계 2번 `[추가]`).

## 명령어

앱(Electron, `app/`에서 실행):
```powershell
npm run dev          # 개발 실행 (electron-vite dev, 핫 리로드)
npm test             # vitest 전체
npx vitest run tests/tools/devServer.test.ts   # 파일 하나
npx vitest run -t "logLines"                   # 테스트 이름으로
npm run typecheck    # main/preload(tsconfig.node) + renderer(tsconfig.web)
npx electron-vite build   # 번들만 (npm run build = typecheck + build)
npm run eval         # AI 평가 세트를 실제 키로(ANTHROPIC_API_KEY, 약 2분·2센트), 결과 eval/results/
```
`npm run lint`는 지금 줄바꿈(CRLF) 관련 경고가 수천 개 나와서 통과 기준으로 쓰지 않는다. 검증은 test + typecheck + build로 한다.

음성(Python, `voice/`에서 실행. 가상환경은 `voice/.venv`):
```powershell
.venv\Scripts\python -m pytest tests -q
.venv\Scripts\python -m haru_voice    # 수동 실행: {"cmd":"listen"} 한 줄 입력 후 말하기
.venv\Scripts\python -m haru_voice.fetch_model       # 호출어 모델 받기(약 160MB, 커밋 안 함)
.venv\Scripts\python -m haru_voice.train.live_wake   # 호출어 실시간 시험(--quiet: 오작동 시험)
.venv\Scripts\python -m haru_voice.train.record bench # 받아쓰기 비교용 63문장 녹음(data/bench, 커밋 안 함)
.venv\Scripts\python -m haru_voice.train.bench_asr  # 받아쓰기 설정 비교(--clips 모은 녹음, --hints "단어 …")
```

## 구조 (여러 파일을 읽어야 보이는 큰 그림)

**두 프로세스.** Electron 앱(`app/`)이 모든 판단·실행·표시를 맡고, 녹음·음성 인식은 Python 자식 프로세스(`voice/haru_voice`, faster-whisper)가 맡는다. 둘은 stdin/stdout **JSON Lines**로 통신한다. 입력 `{"cmd":"listen"|"shutdown"}`(`listen`에 `"followup":true`면 후속 듣기), `{"cmd":"wake","enabled","threshold"}`, `{"cmd":"hints","words"}`(Whisper 단어 힌트, 최대 12개. 받아쓴 글이 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓰고, 그것이 빈 글이 아니면 쓴다), 출력 `ready{device}` / `wakeStatus{state:on|off|unavailable,reason?}` / `wake{score}` / `listening` / `partial{text}`(녹음하는 동안 sherpa가 읽은 글, 호출어 모델이 있을 때만, `listening`과 `transcript` 사이에만) / `transcript{text,source:hotkey|wake|followup}` / `error{message}`. 시험용 `HARU_VOICE_FEED=<16kHz wav>`면 마이크 대신 그 파일을 흘린다(듣기를 시작할 때와 파일이 바뀔 때), `HARU_VOICE_NO_PARTIAL=1`이면 실시간 글을 끈다. `app/src/main/voice/voiceClient.ts`가 `voice/.venv/Scripts/python.exe -m haru_voice`를 띄우고, 죽으면 재시작하며, 반복해서 죽으면 포기한다(트레이 "음성 다시 켜기"). 음성 폴더는 `HARU_VOICE_DIR` 환경 변수로 바꿀 수 있다.

**호출어 "하루야"** (`voice/haru_voice/wake.py`, `server.py`의 `WakeLoop`): 듣지 않는 동안의 마이크 프레임을 sherpa-onnx 한국어 스트리밍 인식기(CPU 1스레드, 모델 `voice/models/ko-zipformer`)에 넣고, 받아쓴 글에 "하루야"(핫워드)가 나오면 깬다. "하루 / 야"로 끊기면 1.5초 안에 이어 붙인다. 깨면 Python이 바로 녹음해 Whisper로 받아쓰고 `transcript{source:"wake"}`를 보낸다. Electron(`voice/transcriptRoute.ts`)은 앞의 호출어를 떼고, 호출어가 안 보이면 알아듣는 명령일 때만 처리한다(확인·선택 답은 받지 않음). **후속 듣기**(사용자 결정 2026-12-05): 말로 낸 명령이 답을 기다리는 카드(확인·선택)를 띄우면, 그 카드당 한 번 호출어 없이 듣는다(`voice/followUp.ts`, `Orchestrator.waitingCard`). 말 시작을 6초 기다리고(`FOLLOWUP_START_SECONDS`) 3프레임 이어진 소리부터 말로 본다. 이때는 답(응·아니·N번·잘못 알아들었어·"아니, ○○")만 받고(`ai: false`), 다른 말·침묵·카드가 이미 닫힌 뒤의 답은 조용히 버린다. 호출어가 들어 있으면 보통 명령이다. 그동안 듣기 단축키(F8)를 누르면 그 녹음이 단축키 녹음이 된다(`VoiceClient.listen`). 영상 소리의 "네"가 카드를 누를 수 있는 위험은 받아들였다. 모델이 없으면 `wakeStatus unavailable`이고 단축키만 쓴다. openWakeWord 학습 도구(`haru_voice.train.*`)는 대안으로 남겨 둔 것이고 실행 경로에서는 쓰지 않는다.

**마이크는 앱이 켜져 있는 동안 계속 열려 있다** (`voice/haru_voice/recorder.py`). 듣지 않는 동안 최근 0.5초만 보관하고, 듣기를 시작하면 그 직전 소리부터 녹음한다(단축키 직후 말이 잘리지 않게). 말 시작·끝 판단은 단축키 이후 프레임으로만 한다. 호출어 녹음은 3프레임(90ms) 이어진 소리를 말 시작으로 보고, 3초 안에 시작이 없어도 모은 소리를 받아쓴다("하루야 응"을 한숨에 말하면 "응"이 깨기 전에 끝나서). `HARU_VOICE_CLIPS=<폴더>`면 받아쓴 녹음마다 wav와 `index.jsonl`을 남긴다(개발용, `clips.py`). Whisper와 호출어 모델은 동시에 올린다(`__main__.load_both`).

**명령 흐름** (`app/src/main/`):
`transcript` → `commands/matcher.ts`(규칙 기반 한국어 → `Intent`, 한글 숫자는 `koreanNumber.ts`) → `orchestrator.ts` → 도구(`tools/*`) → `ToolOutcome` → 오버레이.
- 해석 순서: 확인·선택 답, "아니, ○○" 고치기 → 기억·묶음 말("○○ 기억해", "'○○'라고 하면 A하고 B") → **묶음 이름** → 규칙 → **배운 표현**(`learn/phrases.ts`, `memory.json`의 `learnedPhrases`) → AI(`ai/claudeInterpreter.ts`) → **후보 카드**(`learn/candidates.ts`) → "아직 모르는 명령이에요". 규칙이 맞히면 배운 표현은 보지 않는다. 앱·프로젝트 `miss`면 다음 단계로 넘어간다("○○ 열어줘"는 규칙이 앱 켜기로 읽고, 그런 앱이 없으면 같은 이름의 프로젝트를 먼저 열어 본다). 그 전에 호출어가 들렸거나 단축키로 들어온 말이면, 자모가 가까운 아는 이름이 하나뿐일 때 그 이름으로 한 번 더 해 본다(`commands/fuzzyName.ts`, "'크롬'으로 알아들었어요"). 한글로 말한 이름과 영어 이름은 로마자로 바꿔 비교한다(`romanize`: "하루"→Haru, "북담"→bookdam). "○○ 열어줘"는 앱 추측이 없으면 프로젝트 이름도 추측한다. 매처는 문맥이 확실한 받아쓰기 오류를 먼저 고친다(`commands/mishearing.ts`: 숫자 앞 "포토"→포트, 포트·번 곁 "삼촌"→삼천, 문장 전체 "최소"→취소·"일본"→1번, 명령 동사 바로 앞의 영어 "Build"→빌드·"Test(s)"→테스트). "VS 코드로 (○○) 열어줘"는 VS Code로 프로젝트 열기, "VS 코드를 열어줘"는 앱(앱 별명은 공백·대소문자 무시), 앱 이름 끝의 을/를은 뗀다, "개발 서버"의 개발은 프로젝트 이름이 아니다.
- **모델 올리기**(`ai/escalate.ts`, `ai/models.ts`): 평소 Haiku(`claude-haiku-5-5`), 다음 때만 Sonnet(`claude-sonnet-5-5`, effort low, 캐시 5분): ① Haiku가 `unknown`인데 규칙·배운 표현이 명령으로 읽었거나 요청 끝말(…줘·켜·열어·날려 등)일 때 같은 말로 한 번 더 ② 90초 안에 같은 말을 되풀이했고 앞의 것이 모름·못 찾음·"아니"였을 때 처음부터 ③ "아니, ○○"가 규칙·별명으로 안 풀릴 때. 질문(웹 검색)은 Haiku 그대로. AI 호출마다 모델·시간·비용(`costOf`, 단가 표는 `models.ts`)을 `AiResult.usage`로 돌려주고 실행 기록 `ai` 필드에 남긴다. "AI 얼마나 썼어?" → 최근 50번 중앙값·오늘·이번 달(`HistoryLog.aiBudget`, 목표 $0.002·6초를 넘으면 표시). `tests/ai/budget.test.ts`가 프롬프트+도구 크기(기본 29,000자, 묶음을 모두 켜면 33,000자)와 strict 선택 속성 24개·strict 도구 20개(API 한도, 넘으면 요청 전체가 거절됨) 한도를 지킨다.
- **도구 묶음**(`ai/toolBundles.ts`, 3.5단계 2번): 창·미디어·웹·도커 도구는 말에 관련 낱말이 있을 때만 AI에 보낸다(`bundlesFor`: "창·꺼·닫아"→창, "볼륨·소리·곡"→미디어, "사이트·홈페이지·검색"→웹, "도커·컨테이너"→도커). 기본 도구 뒤에 붙여서 묶음 없는 요청의 캐시 앞부분은 그대로이고, 묶음 조합마다 캐시가 따로 생긴다. 묶음 도구는 strict가 아니고(기본 strict 도구가 이미 16개) `bundleIntent`가 모든 값을 다시 검사한다.
- **"기억해" 규칙**(`learn/rules.ts`, `memory.json`의 `rules`, 최대 100개): "블로그는 bookdam이라고 기억해" → 그대로 저장(지금 할 명령·5자 미만·혼잣말은 거절). AI에 보낼 때 사용자 메시지 맨 앞에 붙인다(캐시된 시스템·도구는 그대로): 모두 4,000자 미만이면 전부, 넘으면 낱말이 겹치는 15개. "기억한 거 보여줘", "N번 기억 잊어줘"·"○○ 기억 잊어줘", 저장 5분 안 "잘못 알아들었어"로 되돌림.
- **묶음**(`commands/macroParse.ts`, `learn/macros.ts`, `memory.json`의 `macros`, 최대 30개): "'집중 모드'라고 하면 크롬 켜고 bookdam 서버 켜줘"·"회의 모드는 A, B" → 단계로 나눠(쉼표·그리고·…고) 규칙으로, 못 읽는 단계만 AI(Haiku)로 따로 읽고, 단계 카드에 "응"이면 저장. 확인이 필요한 명령(포트 끄기·일정 저장)과 이름이 그 자체로 명령인 것은 거절. 이름을 말하면(뒤의 "켜줘/시작해"·조사 무시) 규칙보다 먼저 차례로 실행하고 결과를 카드 하나로(하나가 실패해도 계속). 호출어 없는 말은 이름만 받는다. "묶음 보여줘", "○○ 묶음 지워줘". 말투 학습 대상 아님.
- 말투 학습(`learn/`): AI가 맞힌 명령이나 후보 카드에서 고른 명령은 받아들여졌을 때(바로 실행 성공, 또는 확인 카드에 "응"·선택) 틀로 배운다. 값(포트·앱·프로젝트 이름)이 빈칸 `{}`이 된다("{} 날려" → killPort, 키 `port|{} 날려`). 빈칸은 하나, 고정된 말 2글자 이상, 규칙이 다른 명령으로 읽는 말은 안 배움. 배운 표현이라도 확인 카드는 똑같이 뜨고, 그 카드엔 "잘못 알아들었어"(`forget`) 버튼이 붙는다. 실행 5분 안의 "잘못 알아들었어"(그사이 다른 게 화면에 뜨지 않았을 때)나 30초 안의 맨 "아니"는 그 틀을 지운다(`FORGET_TTL_MS`). 이름이 고정된 배운 표현(키 `none|…`)이 실행에서 못 찾으면 그 틀을 지우고 다음 단계(AI)로 넘어간다. 빈칸 표현은 말한 이름이 틀린 것일 수 있어 남긴다. 30일 동안 안 쓴 표현은 지운다(`PHRASE_TTL_MS`). 세 가지는 Atticus의 잊기 방식을 참고했다(2026-12-06). `ai: false`(호출어 없는 말)는 규칙과 배운 표현까지만, 후보 카드는 안 띄운다. 단, 호출어로 깼는데 받아쓰기에서 호출어만 빠진 말을 규칙이 명령으로 읽었고 앱·프로젝트 이름만 못 찾았으면(`aiOnNameMiss`) 비슷한 이름 추측과 AI까지 해 본다("패스믹스 열어줘" → Path Mix, 별명으로 배움. 사용자 결정 2026-12-05).
- **프로젝트 한 줄 설명**(`context/projectInfo.ts`, `context/descriptions.ts`, `ai/oneShot.ts`): 하루가 켜질 때 조용히, 새 프로젝트와 README·package.json 수정 시각이 바뀐 프로젝트만 AI로 한 줄 설명을 만든다(README가 없으면 package.json `description`을 그대로, 키가 없으면 멈춤). AI 해석에 프로젝트 이름과 함께 넘긴다. AI가 설명으로 골랐으면(`sure: false` → `AiResult.unsure`) 실행 전에 "'○○' 말하는 거죠?" 카드를 띄우고, "응"이면 실행하고 말한 표현을 프로젝트 별명으로 저장한다(`Orchestrator.askUnsure`). AI에 보내는 것은 README 글 줄 최대 5줄과 package.json `name`·`description`뿐(경로 없음).
- 빌드·테스트가 실패하면 실패한 부분의 출력 끝 40줄(3,000자)만 AI에 보내 한 줄 요약을 카드 맨 위 `AI` 행으로 붙인다(`summarizeFailure`). 키가 없거나 실패하면 요약 없이 그대로.
- 실행 기록(`learn/history.ts`): `%APPDATA%\Haru\history.jsonl`에 말 하나당 한 줄(누가 알아들었는지·명령·값·결과, 질문은 문장 없이). 최근 2,000줄. 후보 순서, AI에 보내는 이름 순서, "얼마나 배웠어?"(최근 7일 AI 없이 처리한 비율)에 쓴다. PC 밖으로 보내지 않는다.
- `ToolOutcome`은 바로 보여줄 `present` 또는 확인이 필요한 `confirm`(`PendingAction`)이다. 확인 대기는 Orchestrator가 하나만 들고 있고, 30초(`CONFIRM_TTL_MS`)가 지나거나 다른 것이 화면에 뜨면 취소된다. **화면에 띄우는 것은 반드시 `orchestrator.notify()`를 거친다**(카드가 바뀌면 대기 중인 확인도 같이 버려지게).
- 선택지 카드: `PendingAction.choices` + 버튼 id `pick:<i>` + 음성 "2번"(`Intent` `choose`).
- 프로젝트 대상 결정(`context/projects.ts`): 말한 이름 > 앞에 있는 VS Code 창 제목 > 최근 본 프로젝트(`context/recentProjects.ts`: 5초마다 앞 창을 보고 최근 10분 동안 VS Code로 가장 오래 본 것, 메모리에만) > 마지막 프로젝트.
- 개발 서버(`tools/devServer.ts`): package.json에서 서버용 스크립트 후보를 골라 카드로 묻고, 고른 것을 `memory.json`의 `approvedCommands`에 최근 것이 앞에 오게 기억한다. 맨 위에 서버 스크립트가 없으면 바로 아래 하위 폴더의 것을 "app: dev"로 보여 주고 `app> npm run dev`로 기억한다. 서버는 `powershell.exe`로 창 없이 띄우고 하루가 프로세스를 소유한다(끌 때 `taskkill /T /F`). 스크립트 폴더와 프로젝트 맨 위 둘 다 `node_modules`가 없으면 같은 프로세스에서 `npm install` 뒤 서버를 켠다("패키지가 없어서 npm install부터 하고 서버를 켜요", 사용자 결정 2026-12-06).
- 묻지 않은 알림(Claude Code 알림, 빌드·테스트 결과)은 `orchestrator.notifyWhenFree()`로 띄운다. 답을 기다리는 카드가 있으면 그 카드가 끝난 5초 뒤(또는 30초가 지날 때) 마지막 것 하나만 띄운다. 이런 말풍선·카드는 `holdMs`(`HOLD_MS` 10분) 동안 남고 누르면 닫힌다. 말풍선의 `onClick`은 누를 때 보낼 action이다(`showClaude`).
- 빌드·테스트(`tools/taskRunner.ts`): `tools/projectParts.ts`가 프로젝트 맨 위와 하위 폴더 한 단계에서 npm(`package.json`의 `build`·`test`)과 pytest(`pyproject.toml`·`pytest.ini`·`tests/`, `.venv`가 있으면 그 python) 대상을 찾는다. 여러 곳이면 "1번 app / 2번 voice / 3번 모두" 카드, 고른 것은 `approvedCommands`에 `app> npm run test`로 기억한다. `CI=true`·`NO_COLOR` 등으로 창 없이 차례로 돌리고, 10분이 넘으면 끈다. 결과 읽기는 `tools/testOutput.ts`(vitest·jest·pytest).
- 포트 주인(`tools/ports.ts`): 포트를 쓰는 프로세스와 부모들의 명령줄(`processChain`)을 하루가 켠 서버(`DevServerManager.ownedPids()`)·프로젝트 폴더와 맞춰 프로젝트 이름을 말한다. 명령줄은 보여 주지 않는다. 하루가 켠 서버의 포트를 끄면 "서버 끄기"로 처리한다.

**Claude Code 알림** (`app/src/main/claude/`): 트레이 "Claude Code 알림"을 켜면 `~\.claude\settings.json`의 `Stop`·`Notification` 훅에 `curl.exe` 명령을 넣는다(`hookSettings.ts`, 표식 `haru-notify`, 그 표식이 있는 훅만 넣고 뺀다, 고치기 전 `settings.json.haru-bak` 백업, 깨진 파일은 손대지 않음). 훅은 하루의 `127.0.0.1` 수신 창구(`notifyServer.ts`, 기본 포트 47615, 바쁘면 다음 번호로 열고 훅도 고침)에 POST한다. 토큰(`memory.json`의 `claudeNotify`)이 틀리거나 `Origin` 헤더가 있으면 거절한다. `events.ts`가 작업 끝·권한 확인만 골라 "〈폴더〉: Claude Code 작업 끝났어요" 말풍선으로 바꾸고, Claude 앱이 앞에 있으면 띄우지 않는다. 말풍선을 누르거나 "클로드 보여줘"라고 하면 `window.ts`가 Claude 창을 앞으로 가져온다(안 되면 작업표시줄 깜빡임). 테스트는 가짜 파일·포트 0만 쓰고 실제 `settings.json`은 건드리지 않는다.

**Google 연결** (`app/src/main/google/`, 설계 `specs/2026-12-05-haru-google-design.md`): 사용자가 만든 OAuth 데스크톱 클라이언트(`%APPDATA%\Haru\google-client.json`, 준비는 `docs/google-setup.md`)로 트레이 "Google 연결" → `127.0.0.1` loopback + PKCE(`oauth.ts`). 받은 권한에 `gmail.readonly`·`calendar.events`가 다 없으면 연결하지 않는다. refresh token은 `safeStorage`(DPAPI)로 `google-token.bin`에만(`tokenStore.ts`), 계정·본 메일 id·기준 시각·띄운 알림은 `memory.json`의 `google`. Google API는 주입한 `fetch`로 직접 부른다(`client.ts`, 401이면 한 번 갱신, `invalid_grant`면 "끊김" 알림 한 번). 모두 `service.ts`가 묶는다(타이머·파일·브라우저 주입, index.ts는 Electron 함수만 넘김).
- Gmail(`mailWatcher.ts`, 20초, 실패하면 최대 5분까지 늘림, 검색 `in:inbox newer_than:2d (is:unread OR from:me)`): 처음 연결한 확인은 기록만(`seenMail: null`, 그때 시각 `mailSince`), 그 뒤 새 메일만(기준 시각보다 오래된 메일은 무시). 한 번에 알림 하나: 인증번호(`gmail.ts` `findCode`, 프로모션 탭 제외, `notifyWhenFree(p, {priority})`로 일반 알림에 안 밀림) > 한 통(나에게 온 메일은 첨부 저장, 기본 탭 사람 메일은 Gmail 열기) > "새 메일 N통". 첨부는 다운로드 폴더에 이름 다듬어 저장하고 `showItemInFolder`만(`attachments.ts`, 25MB).
- 캘린더(`calendarWatcher.ts`): 5분마다 오늘~모레를 읽고 30초마다 `reminders.ts` `dueReminders`로 고른다(창을 지나면 건너뜀, 띄운 키는 3일 기억). 제목에 "마감"=마감(전날 18시·당일 9시), 시각 있음=회의(10분 전·시작), 종일=할 일(06시 이후 하루 한 번 모아서).
- 말: "내일 오후 3시 치과 일정 잡아줘"는 `dateParse.ts` 규칙 → 확인 카드("일정을 저장할까요?") → 저장. 규칙이 날짜를 못 읽으면 매처가 null을 돌려 AI의 `addEvent`(속성 모두 필수, 연결됐을 때만, 사용자 메시지 앞에 오늘 날짜)로 간다. "오늘/내일 일정", "메일 온 거 있어?"는 카드. Google 명령은 말투 학습 대상이 아니고 실행 기록에는 문장 없이 종류만 남는다. 알림·카드 버튼은 `google:<n>` ActionId(`notices.ts`, 최근 50개). AI·기록에 메일·일정 내용은 보내지 않는다.

**AI 평가 세트** (`app/eval/`, 설계 `specs/2026-12-06-haru-ai-eval-design.md`): `cases.ts`의 90문장을 `harness.ts`가 진짜 `Orchestrator`(규칙·`resolveProject`·`guessName`·AI 해석기)에 넣고, 실행 도구만 가짜로 두어 무엇을 했는지·누가 처리했는지(`learning.record`의 `by`)·확인 카드를 거쳤는지·AI 호출별 토큰·비용·시간을 모은다. 고정 환경은 `fixture.ts`(2026-12-07 월 10시, 지금 프로젝트 Haru, 앱은 임시 폴더의 빈 `.lnk`). 문장마다 `layer`: `rule`은 키 없이도 맞아야 하고 `ai`는 키 없을 때 규칙이 엉뚱한 일을 하면 안 된다(`tests/eval/pipeline.test.ts`, `npm test`에 들어감). `known`은 알려진 규칙 버그로, 고치면 테스트가 실패해 표시를 지우라고 알린다. 해석을 바꾸면 문장을 더하고 `npm run eval`로 기준 점수(로드맵 3단계 `[추가] AI 평가 세트`, 최근 값은 `plans/2026-12-06-haru-ai-improvements.md` "기록")와 비교한다. `EVAL_REPEAT=3`이면 세 번 돌려 평균·최저·최고와 흔들린 문장을 보여 준다. 문장마다 `learned`(미리 배운 표현), `rules`(기억), `macros`(묶음), `expectAll`(여러 실행)을 달 수 있다.

**OS 호출은 모두 주입 가능한 `Exec`/`Spawner`를 거친다** (`shell.ts`). 단위 테스트는 가짜 exec로 돌고 실제 PowerShell을 부르지 않는다. 새 도구도 이 방식을 따른다.

**안전** (`app/src/main/safety/`, 3.5단계 1번, 계획 `plans/2026-12-06-haru-safety.md`): `policy.ts` `classifyCommand(file, args)`가 명령을 read / ask / block으로 나눈다. 셸(`powershell -Command`, `cmd /c`)이면 `;`·`&&`·`|` 등으로 나눈 각 명령의 **첫 낱말**로 판정해서 `-Format`이나 따옴표 안의 낱말은 읽기로 남는다. block은 포맷·디스크·종료·재시작·`bcdedit`과 **휴지통을 거치지 않는 지우기 전부**(`Remove-Item`·`del`·`rm`·`rd` 등), ask는 프로세스 종료(`taskkill` 포함)·파일 바꾸기·레지스트리·서비스. `index.ts`가 도구에 넘기는 `exec`·`spawner`를 `guard.ts`의 `guardExec`·`guardSpawner`로 감싸서 block은 실행하지 않고(code 126, "막힌 명령이라 실행하지 않았어요"), ask와 띄운 명령은 모두 `%APPDATA%\Haru\actions.jsonl`(`ActionLog`, 최근 2,000줄, 트레이 "실행 기록 열기")에 정확한 명령으로 남긴다. read(5초마다 도는 조회)는 기록하지 않고, 기록이 실패해도 명령은 실행된다. 새 기능이 "먼저 묻기"가 필요하면 `askOrRun(risk, config.safeMode, prompt, run)`으로 확인 카드를 만든다(안전 모드를 끄면 바로 실행). 3단계까지의 확인 카드는 이걸 거치지 않고 그대로다. 지우기는 `recycle.ts`(Electron `shell.trashItem`)로만.

**즉시 명령** (3.5단계 2번, 계획 `plans/2026-12-06-haru-instant-commands.md`): 규칙이 먼저 읽고(`commands/windowParse.ts`·`mediaParse.ts`·`sites.ts`·`calc.ts`, 매처의 Docker·클립보드 정규식), 못 읽으면 도구 묶음으로 AI가 읽는다.
- **상주 도우미**(`tools/desktopHost.ts`, `tools/desktopNative.ts`): 창·볼륨·미디어 키는 PowerShell 5.1 하나를 띄워 두고 stdin/stdout JSON Lines로 부른다(C#은 `Add-Type`로 한 번만 컴파일, 첫 시작 0.6~0.9초, 그 뒤 요청 몇 ms). 스크립트는 시작할 때 `userData\desktop-host.ps1`로 쓰고, 음성이 준비되고 5초 뒤 띄운다. `HostSpawner`를 `guardHostSpawner`로 감싸 판정·기록한다. 요청 5초가 넘으면 죽이고 다음 요청 때 다시 띄운다. 좌표는 모두 물리 픽셀(도우미는 모니터별 DPI 인식 v2, Electron 작업 영역은 `screen.dipToScreenRect`로 바꿈).
- 창(`tools/windows.ts`): "크롬 왼쪽, VS Code 오른쪽", "코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에", 최대화·최소화·앞으로, "슬랙 꺼줘"(`WM_CLOSE`, 확인 없음, 묶음 단계로 쓸 수 있음). 창 찾기는 앱 표(`WINDOW_EXES`) → 바로가기의 실행 파일 → 말한 이름 그대로의 exe → 창 제목(끄기는 제목으로 찾지 않는다: "bookdam 꺼줘"가 제목에 bookdam이 든 VS Code 창을 닫지 않게. "모두·전부·탭·이 창"도 앱 이름이 아님). 배운 앱 끄기 표현도 호출어나 단축키가 있어야 실행한다. 하루 자신·도우미·하루가 켠 서버의 창은 빼고, 이름은 세 낱말까지(더 길면 AI). 못 찾으면 `miss`로 다음 단계(배운 표현·AI)로.
- 볼륨·미디어: "볼륨 30으로"·"소리 키워줘"(10씩, 음소거 중 키우면 음소거 풀기)·"음소거", "다음 곡"·"멈춰"(미디어 키라 Spotify·유튜브 모두).
- 사이트(`commands/sites.ts`): "○○ 열어줘"는 바로가기 앱이 먼저, 없으면 사이트 표, 그다음 프로젝트. "○○ 사이트 열어줘"·"○○ 들어가줘"는 바로 사이트. 웹 검색 페이지는 "검색"이라는 말이 있을 때만("유튜브에서 ○○ 찾아줘"처럼 사이트를 짚으면 검색). "○○ 찾아줘"만으로는 검색이 아니다.
- 계산(`commands/calc.ts`): "16 곱하기 5는?", "백의 이십 퍼센트" → AI 없이 카드("320 × 15 = 4800", 복사 버튼). 기록에는 식 없이 종류만.
- 클립보드: "복사한 거 보여줘"(500자), "복사한 거 영어로 바꿔줘"(`askText`로 AI가 바꿔 카드, 4,000자까지). 기록에 글을 남기지 않는다.
- Docker(`tools/docker.ts`): `docker` CLI로 목록·켜기는 바로, 끄기는 `askOrRun('system')` 확인. 한글로 말한 이름은 "으"를 떼고 맞춘다(레디스→redis). 묶음에서 끄기는 거절(`isConfirmStep`).
- 호출어 없이 들린 말로는 앱 끄기·계산·클립보드를 하지 않는다(영상 소리 방지, `transcriptRoute.ts`). 창 배치·볼륨·미디어·사이트는 받는다. 창 배치·볼륨·미디어·사이트·Docker·계산·클립보드는 말투 학습 대상이 아니고, 앱 끄기만 배운다.

**파일** (3.5단계 3번, 계획 `plans/2026-12-07-haru-files.md`): 매처(`commands/fileParse.ts`, 사이트 규칙 뒤·앱 규칙 앞)가 "도쿄 여행 메모 찾아줘"(`findFiles`, 종류 낱말 문서·사진·음악·동영상·폴더는 `kind`로), "다운로드 폴더 열어줘"(`openFolder`, 다운로드·바탕화면·내 문서는 "폴더" 없이도, 사진·음악 등은 "폴더"가 있어야: "사진 열어줘"는 사진 앱), "최근 파일 보여줘"(`recentFiles`)를 읽는다. "유튜브에서 ○○ 찾아줘"는 사이트 검색. `tools/files.ts`: 검색은 상주 도우미의 `search` 요청(ADODB `Search.CollatorDSO`, SQL은 `tools/fileSearch.ts` `searchSql`이 만들고 낱말은 글자·숫자만 남김, 경로는 번역되지 않은 `System.ItemUrl`)으로 사용자 폴더 안의 이름·내용을 찾고, 결과가 없거나 색인을 못 쓰면 바탕 화면·문서·다운로드·사진·음악·동영상을 **이름으로만** 걷는다(깊이 4, 5,000개, 2초, node_modules·AppData·점 폴더 제외. 이 PC의 색인엔 사용자 폴더가 없었다). 카드는 5개(줄마다 "N번 열기" `pick:i`·"N번 폴더" `reveal:i`), 실행 파일(`policy.ts` `isRunnableFile`: exe·ps1·bat·lnk·url 등)은 열지 않고 폴더만 보여 준다. 못 찾으면 `miss`로 AI가 다른 말로 다시 찾을 수 있고, 그래도 없으면 후보 카드 없이 "못 찾았어요". 최근 파일은 `%APPDATA%\Microsoft\Windows\Recent`의 .lnk 대상(도우미 `lnkTarget`) 중 있는 파일 8개. AI에는 `file` 묶음(`findFiles`·`openFolder`·`recentFiles`, 낱말 파일·문서·폴더·찾아·사진·메모·다운로드·내려받·최근 등)으로만 보낸다. 파일 내용은 AI에 보내지 않고, 실행 기록에는 찾기·최근 파일의 문장을 남기지 않는다. `openFolder`만 배운다(`project|{} 폴더 열어`).

**오버레이** (`overlay.ts`, `overlayWindow.ts`, `renderer/`): 투명·항상 위·**포커스를 받지 않는**(`focusable: false`, `showInactive()`) 700×440 창이다. 평소에는 클릭이 통과하고, 캐릭터·카드·로그 패널 위에서만 렌더러가 `haru:interactive`로 마우스를 받는다. 캐릭터를 드래그하면 메인이 커서를 따라 창을 옮기고, 놓으면 `overlayLayout()`이 캐릭터를 작업 영역 안에 두고 패널이 열릴 방향(`Side`: 왼쪽/오른쪽, 위/아래)을 정한다. 위치는 `memory.json`의 `characterPos`에 저장한다. 표시 종류는 `Presentation`의 `bubble`(5초) / `card`(10초, 버튼이 있으면 30초) / `log`(마우스를 올려 두면 안 닫힘)이고, 새 표시가 이전 것을 바꾼다. **들은 말**(`haru:heard`, `voice/heard.ts` `heardFor`, 렌더러 `heardLine.ts`): 녹음하는 동안 `partial`을 흐린 글로, 끝나면 Whisper 문장을 "들은 말: …"로 **한 줄**(넘치면 앞을 "…"로 줄여 끝부분, 최대 40자) 보인다. 카드·로그가 열려 있으면 그 위, 아니면 캐릭터 바로 위(아래로 열리면 아래)이고 말풍선은 그만큼 비켜 선다. 그 말의 결과가 떠 있는 동안 남고 결과가 닫히면 같이 사라진다. 결과가 없으면 8초 뒤(하루가 일하는 동안은 기다림), 끝나지 않은 실시간 글은 마지막으로 바뀐 20초 뒤, 무시된 말·빈 글·오류·게임 모드 켜짐은 바로 지운다. 숨긴 동안에는 실시간 글을 보내지 않는다. 기록에 남기지 않는다. 렌더러 ↔ 메인 IPC 채널은 `haru:*`이며 preload(`src/preload/index.ts`, 타입은 `index.d.ts`)에 모여 있다.

**게임 모드와 메뉴** (4단계, `game/`, `menu.ts`, 계획 `plans/2026-12-06-haru-game-mode.md`): 5초 앞 창 샘플링(`context/foreground.ts` `frontWindow`, get-windows)에 같이 태워 `game/detect.ts` `isGame`으로 판정한다. 순서는 사용자가 "이건 게임 아니야"라고 한 것 > "이것도 게임이야" > 경로의 `\steamapps\common\` > 윈도우 게임 바 목록(`game/gameBar.ts`, 레지스트리 `GameConfigStore\Children`의 `MatchedExeFullPath`, 시작과 30분마다) > 앞 창이 그 모니터 전체를 덮음(작업용 프로그램 `WORK_APPS`와 하루 자신 제외). `game/gameMode.ts` `GameMode`가 자동·손 우선순위를 정한다: 게임이 보이면 켜고 그 pid가 살아 있는 동안 유지(Alt+Tab으로 안 꺼짐), 손으로 켜면 손으로 끌 때까지, 게임 중 손으로 끄면 그 pid가 끝날 때까지 안 켜짐, 재시작하면 자동으로. 켜지면 `VoiceClient.pause()`가 Python 프로세스를 끄고(VRAM·마이크 반납, 충돌로 세지 않음) 캐릭터는 회색(`resting`), 듣기 단축키는 "게임 모드라 쉬는 중이에요". 꺼지면 `resume()`, 준비되면 "다시 듣고 있어요". 알림은 게임 중에도 뜬다. 말로 "이것도 게임이야"/"이건 게임 아니야"는 마지막 샘플의 앞 창 실행 파일 이름을 `memory.json`의 `games.include`/`exclude`에 넣는다(학습·AI 대상 아님). 캐릭터 우클릭(`haru:menu`)과 트레이가 같은 `menuTemplate`을 쓴다: 게임 모드, 숨기기, 크기(100/140/180), 불투명도(100~40%), 다시 시작(개발 모드에선 말풍선만), 종료. 트레이는 그 앞에 캐릭터 이미지 바꾸기·호출어·Claude Code 알림·Google, 음성이 포기 상태일 때만 "음성 다시 켜기". 크기·불투명도·회색은 `haru:look`으로 렌더러의 `--char-size`·`--char-opacity`에 반영하고, 크기를 바꾸면 `OverlayMover.resize`가 레이아웃을 다시 잡는다(창은 700×440 그대로). 숨긴 동안 알림이 오면 잠깐 보였다가 렌더러가 `haru:panels`로 패널이 다 닫혔다고 알리면 다시 숨는다. 숨김은 저장하지 않는다.

**저장소**: `%APPDATA%\Haru\config.json`(사용자 설정: 단축키 `hotkey`·`hideHotkey`, 프로젝트 폴더, 캐릭터 이미지·크기 `characterSize`·불투명도 `characterOpacity`, 바로가기 폴더, 안전 모드 `safeMode` 기본 true)과 `memory.json`(하루가 쌓는 것: 마지막 프로젝트, 승인한 스크립트, 캐릭터 위치, 별명, Claude Code 알림 토큰·포트, 프로젝트 한 줄 설명 `projectDescriptions`, 배운 표현 `learnedPhrases`, 기억 `rules`, 묶음 `macros`, 게임 고치기 `games`). `store/jsonStore.ts`가 기본값 위에 파일 값을 덮어 읽어서 새 키는 자동으로 기본값을 갖는다. 깨진 파일은 `.bad-<시각>`으로 옮겨 두고 기본값으로 시작한다.

## 작업 시 주의

- 이 셸(Claude Code의 Bash)에서 `%APPDATA%\Haru`에 쓴 파일은 사용자가 띄운 하루에 반영되지 않을 수 있다. 사용자 설정을 바꿔야 하면 코드 기본값을 바꾸거나 사용자에게 파일 수정을 부탁한다.
- 셸 heredoc은 코드 속 `\x1b`, `\n` 같은 백슬래시를 바꿔 버릴 수 있다. 코드 수정은 Edit/Write 도구로 한다.
- 전역 단축키로 등록한 키는 다른 프로그램에 전달되지 않는다(VS Code·크롬 디버거 키 F5, F9~F12 주의). 듣기는 F8(`hotkey`)이다. 숨기기/보이기 키(`hideHotkey`)는 기본값이 빈 값이라 등록하지 않고, 숨기기는 우클릭·트레이 메뉴로 한다. 4단계 첫 빌드가 F7 듣기·F8 숨기기로 옮긴 config는 시작할 때 되돌린다(`migrateHotkeys`). F7은 이 PC에서 다른 프로그램과 겹쳤다(2026-12-06 사용자 결정으로 원래대로).
- 커밋 메시지는 영어 conventional 형식(`feat(scope): …`, `fix(…)`, `docs(…)`)을 써 왔다.
