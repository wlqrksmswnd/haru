# 하루 1단계: 핵심 루프 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 단축키를 누르고 한국어로 말하면, 하루가 규칙 기반으로 명령을 알아듣고 실행한 뒤 화면 구석 캐릭터의 말풍선/카드로 결과를 보여준다.

**Architecture:** Electron(TypeScript) 앱이 오버레이 UI와 명령 처리(매칭 → 도구 실행 → 표시)를 맡는다. 녹음과 음성 인식은 Python 자식 프로세스(faster-whisper)가 맡고, 둘은 stdin/stdout JSON Lines로 통신한다. 모든 OS 호출(PowerShell, `code`, taskkill)은 주입 가능한 `exec` 함수를 거쳐서 단위 테스트에서 가짜로 바꿀 수 있다.

**Tech Stack:** Electron + electron-vite (vanilla-ts 템플릿), TypeScript, Vitest, `get-windows`(앞에 있는 창 정보) / Python 3.11+, faster-whisper, sounddevice, numpy, pytest.

**Spec:** `docs/superpowers/specs/2026-12-01-haru-design.md`

**전체 로드맵 (이 문서는 1단계만 다룸)**
단계별 상세 계획은 그 단계에 들어갈 때 쓴다. 4~7단계의 결정은 `docs/superpowers/specs/2026-12-02-haru-settings-design.md`에 있다(2026-12-02 승인).

1. **핵심 루프** (이 계획): 단축키, 음성 인식, 규칙 명령, 프로젝트 판단, 백그라운드 서버, 확인 흐름, 오버레이.
2. 호출어 "하루야": 상시 듣기. 계획: `2026-12-02-haru-wake-word.md`(openWakeWord 학습, 목표 미달), 감지 방식 변경 `2026-12-04-haru-wake-sherpa.md`(sherpa-onnx 한국어 스트리밍 인식 + "하루야" 핫워드).
   - **[추가] 학습 방식으로 돌아갈 경우의 대안** (2026-12-04): sherpa 감지가 실사용에서 목표에 못 미치면 검토한다. openWakeWord 분류기 개선(128×2 + LayerNorm, AdamW·Cosine, 임베딩 잡음), 손실 가중치를 헷갈리는 말 4·일반 음성 2로 나눔, PitchShift ±2반음·TimeStretch 0.85~1.15 증강, "하루야~"·"하루야아"·"하루 야" 텍스트 변형. 학습 도구(`haru_voice.train.*`)는 이를 위해 남겨 둔다. 합성 음성만 섞는 것은 오작동을 3~10배 늘려 효과가 없었다(2026-12-03 측정).
   - **[추가] 호출어 앞단 보강 후보** (2026-12-04): CPU를 더 아끼려면 sherpa 앞에 Silero VAD를 두어 사람 목소리가 있을 때만 인식한다. 영상·TV 말소리 오작동이 실제로 생기면 sherpa-onnx 화자 임베딩으로 주인 목소리인지 확인하는 단계를 선택 기능으로 넣는다.
   - **[추가] 묻는 카드 뒤 바로 한 번 듣기** (2026-12-04 사용자 결정, **2026-12-05 후속 듣기로 구현해 `main`에 합침**: 말로 낸 명령이 띄운 카드마다 한 번, 말 시작을 6초 기다리고 답만 받는다. 계획 `plans/2026-12-04-haru-voice-accuracy.md` Task 10. 스크립트 이름으로 고르기는 아직): 하루가 답을 기다리는 카드(서버 스크립트 고르기, 실행·포트 종료 확인)를 띄우면 단축키·호출어 없이 바로 **한 번만** 듣는다(F8을 누른 것과 같은 녹음: 3초 안에 말 시작, 0.75초 조용하면 끝). 거기서 들린 "응"/"아니"/"2번"은 그 카드의 답으로 받는다. 못 들었거나 놓치면 지금처럼 F8이나 "하루야"로 답한다. 카드가 떠 있는 30초 내내 듣는 방식은 TV·옆 사람 소리가 되돌릴 수 없는 일을 승인할 위험이 있어 택하지 않았다. 함께 검토할 것(사용자 미정, 내 추천): 서버를 고를 때 "2번"뿐 아니라 "dev"처럼 스크립트 이름으로도 고르기.
   - **[추가] 호출어 수동 E2E와 마무리** (2026-12-04 미룸): 구현·테스트는 끝났고 "하루야 + 명령" 실제 감지도 확인했다. 남은 것은 `2026-12-04-haru-wake-sherpa.md` Task 4의 나머지: "하루 / 야" 끊어 말하기, "오늘 하루 종일"·"하루하루" 무반응, F8·트레이 켜고 끄기, 영상·음악 1시간 오작동(로그 `[haru_voice] wake` 줄 수), CPU 5% 이하 확인, 결과에 따라 튜닝 기록. 이게 끝나면 로드맵 2단계에 "(완료)"를 적는다. 3단계와 같이 진행해도 된다. **PC 확인 결과 (2026-12-04, 사용자)**: 한숨에·쉬고·끊어 말하기 모두 처리, "오늘 하루 종일"·"하루하루" 반응 없음, F8·트레이 켜기/끄기 정상, Python CPU 0.7%. 남은 것은 영상·음악 1시간 오작동 시험뿐.
3. AI와 기억: Claude Haiku 5.5 해석(규칙에 안 걸리는 말), 웹 검색 요약 카드, 별명·프로젝트 설명 학습, "그 파일" 해석(VS Code 열린 파일).
   - **[추가] '포트' 없는 포트 끄기 표현** (2026-12-01 결정): "8081에 있는 거 꺼줘", "8081 꺼줘". 지금 규칙 매처는 문장에 '포트'가 있어야 `killPort`/`checkPort`로 알아듣는다. 규칙에 추가하지 않고 AI 해석이 `killPort`로 바꾸게 하며, 3단계 테스트 케이스에 이 문장을 넣는다.
   - **[추가] 3단계를 3-1·3-2로 나눔** (2026-12-04 사용자와 결정): 사용자가 가장 번거로웠던 것은 창을 바꿔 검색하기, Claude Code 확인하기, VS Code 터미널 확인하기다.
     - **3-1 AI와 검색**: 설계 `specs/2026-12-04-haru-ai-search-design.md`(방식 A: 하루 명령을 Claude 도구 목록으로, 검색은 Claude API 웹 검색 도구, 별명 기억, "아니, ○○" 고치기).
       - **[추가] 3-1 실제 호출 확인과 문서** (2026-12-04 미룸): 계획 `plans/2026-12-04-haru-ai-search.md`의 Task 1~4는 구현·커밋 완료(`feat/ai-memory`, 테스트 319개). 사용자가 아직 API 키를 넣을 수 없어 Task 5(키 넣기 → 실제 호출 7가지 확인, 웹 검색 도구 버전 `web_search_20250305` 확인, `ai usage` 토큰 기록, CLAUDE.md·로드맵 정리)를 미룬다. 키를 넣으면 Task 5부터 이어서 한다.
     - **3-2 개발 흐름**: 설계 `specs/2026-12-04-haru-dev-flow-design.md`(2026-12-04, 순서: Claude Code 알림 → 빌드·테스트 → 포트 주인 → 한 줄 설명. 시킬 말 전달·`claude -p`는 보류). 아래는 처음 적은 후보:
       - **[추가] 3-2 구현 완료, PC 확인은 사용자와 함께** (2026-12-04): 계획 `plans/2026-12-04-haru-dev-flow.md` Task 1~8은 구현·커밋 완료(`feat/ai-memory`). Task 9 Step 1(PC 확인)은 사용자와 PC 앞에서 한다. 확인할 것: ① Claude 데스크톱 앱에서 `~\.claude\settings.json` 훅이 실제로 도는지, 어떤 이벤트(`Stop`, `Notification`)가 오고 훅 입력에 `cwd`·`message`가 있는지(안 돌면 알림 설계를 다시 봄) ② 하루가 꺼져 있을 때 훅이 Claude Code를 느리게 하지 않는지(2초 이하) ③ 말풍선 클릭·"클로드 보여줘"로 Claude 창이 앞으로 오는지, 안 되면 깜빡이는지 ④ Claude 앱의 실제 프로세스 이름과 창 제목(`claude/window.ts`의 `CLAUDE_PROCESS`를 고침) ⑤ 트레이 "Claude Code 알림"을 켜고 끈 뒤 `settings.json`에서 하루 훅만 바뀌는지 ⑥ 하루 저장소에서 "테스트 돌려줘" → app/voice 카드 → 실제 결과, vitest가 한 번 돌고 끝나는지, 한글이 안 깨지는지 ⑦ 다른 터미널에서 켠 서버에도 "3000번 포트 확인해줘"가 프로젝트 이름을 말하는지 ⑧ 이미 열려 있던 Claude Code 세션이 하루가 넣은 훅을 바로 쓰는지, 새 세션이나 훅 검토(`/hooks`)가 필요한지 ⑨ 훅 명령의 `|| exit 0`·`-o NUL`이 문법 오류 없이 도는지. Claude Code가 훅을 Git Bash나 cmd로 돌린다고 가정했는데, PowerShell로 돌리면 `||`가 문법 오류다. 오류가 나면 훅 명령을 그 셸에 맞게 고친다(①과 같이 봄) ⑩ "테스트 멈춰"·"빌드 멈춰"가 돌고 있는 테스트를 실제로 끄는지(⑥과 같이) ⑪ 알림을 처음 켤 때 `settings.json.haru-bak`이 생기고, 껐다 켜도 그 원본이 그대로인지(⑤와 같이). 결과는 그 계획 문서 끝 "기록"에 적는다.
       - **[추가] 3-2 최종 리뷰에서 미룬 사소한 것** (2026-12-04, 같은 날 ①~⑤ 고침): 끄기가 실패하면 계속 추적하고 "멈추지 못했어요"라고 말한다. 하루가 건드리지 않은 빈 항목은 남긴다. 백업은 처음 한 번만 만든다. 문구를 고치고 "빌드 멈춰"·"빌드 로그"를 알아듣는다. 남은 한계: 사용자가 둔 빈 `"hooks": {}`·`"Stop": []`에 하루가 훅을 넣었다가 빼면, 하루가 만든 것과 구별할 수 없어서 지워진다(동작에는 차이 없음). 훅 셸 문제는 위 PC 확인 ⑨로 옮겼다. 처음 적은 내용: ① "테스트 멈춰"의 taskkill이 실패하면 테스트가 계속 도는데 하루는 추적을 놓음 ② 10분 시간 초과 때 끄기가 실패해도 "멈췄어요"라고 말함 ③ 알림을 끌 때 사용자가 원래 두었던 빈 `"hooks": {}`·`"Stop": []`도 지워짐 ④ `settings.json.haru-bak`이 쓸 때마다 덮여서 하루 이전 원본이 남지 않음(처음 한 번만 백업하는 게 나음) ⑤ 문구: 빌드에도 "돌고 있는 테스트가 없어요"·"테스트 로그가 아직 없어요", `cwd`가 비면 "Claude Code: Claude Code 작업 끝났어요", 여러 곳 카드는 매번 묻는데 "기억해 둘게요"라고 씀, "빌드 멈춰"를 못 알아들음. PC 확인 뒤 같이 손본다. 또 훅 명령의 `|| exit 0`·`-o NUL`은 Claude Code가 훅을 Git Bash나 cmd로 돌린다고 가정한다. PowerShell로 돌리면 문법 오류이니 PC 확인 ①에서 함께 본다.
       - **[추가] 프로젝트 한 줄 설명과 테스트 실패 AI 요약** (2026-12-04 미룸): 설계 3-2의 4번(한 줄 설명·설명으로 찾기)과 빌드·테스트 실패의 AI 한두 줄 요약은 API 키가 있어야 확인할 수 있어 3-1 Task 5(실제 호출 확인) 뒤에 별도 계획 `YYYY-MM-DD-haru-project-descriptions.md`로 쓴다. → 계획 `plans/2026-12-05-haru-project-descriptions.md`(2026-12-05, 키를 넣어 이제 진행). 구현 끝(2026-12-05, 브랜치 `feat/project-descriptions`): 시작 시 설명 만들기(`memory.json` `projectDescriptions`), AI 해석에 설명 붙이기와 `sure: false`면 "'○○' 말하는 거죠?" 확인 후 별명 저장, 빌드·테스트 실패 카드의 AI 한 줄 요약. 테스트 646개·typecheck·build 통과. 실제 API 확인(2026-12-05, 음성 없이 모듈로): 바탕화면 프로젝트 10개 중 README 있는 7개에 설명 생성(약 6초), 다시 돌리면 +0. "플레이리스트 만드는 거 열어줘"·"친구들이랑 일정 맞추는 프로젝트 서버 켜줘"·"책 리뷰 사이트 테스트 돌려줘"·"암호 푸는 게임 빌드해줘"는 맞는 프로젝트를 `unsure`로 골랐고, 이름을 말하면 확인 없이, "날씨 알려주는 앱"은 모르겠음. 확인 카드 → "응" → 열기·별명 저장까지 오케스트레이터로 확인. 실패한 테스트의 AI 요약이 카드 맨 위에 붙음(약 2초), 키 없음·틀린 키는 요약 없이 그대로이고 설명 만들기는 멈춤. 이 확인에서 strict 도구의 선택 속성 한도(24개)를 넘겨 AI 해석이 모두 400으로 실패하던 문제를 찾아 `sure`를 필수로 바꿈. 앱(`npm run dev`)을 띄운 상태의 확인은 남음.
       - 포트 주인 프로젝트 알려 주기: "3000번 포트 확인해줘"에 어느 프로젝트인지 말한다. 하루가 켠 서버면 그 프로젝트, 아니면 그 프로세스와 부모 프로세스의 명령줄 경로를 하루가 아는 프로젝트 폴더와 맞춘다. 못 찾으면 지금처럼 프로세스 이름과 PID만 말한다(명령줄을 보여 주지 않음, 사용자 결정). 포트 끄기 확인 카드에도 프로젝트 이름을 넣는다. AI 없이 규칙으로.
       - Claude Code(사용자는 데스크톱 앱 사용): ① 작업이 끝나거나 확인이 필요할 때 `~\.claude\settings.json` 훅으로 하루에 신호를 보내 말풍선("Claude Code 작업 끝났어요"). 데스크톱 앱에서 훅이 도는지 먼저 작은 시험으로 확인. ② 새로 시킬 일·생각을 이어 가는 대화는 하루가 데스크톱 앱 창을 앞으로 불러오고 말한 내용을 클립보드에 넣어 붙여넣기만 하게 한다(열린 대화에 바깥에서 넣는 공개 방법이 없어서). 창 없는 `claude -p`로 따로 시키는 방식은 보류.
       - 빌드·테스트: "빌드해줘", "테스트 돌려줘"를 하루가 창 없이 실행하고 통과/실패를 말풍선으로, 실패하면 에러 부분만 카드로(길면 AI가 한두 줄 요약). 서버 로그 보기는 이미 있음.
       - 프로젝트 한 줄 설명 자동 생성(설계 5.8, README·package.json으로).
     - **[추가] 3-3 말투 학습** (2026-12-04 사용자와 결정): OpenJarvis의 "실행 기록으로 학습"을 참고해, AI가 맞힌 표현을 틀("{포트} 날려" → 포트 끄기)로 기억하고, AI도 모르면 후보 카드로 배우고, 실행 기록을 `history.jsonl`에 쌓는다. 설계 `specs/2026-12-04-haru-phrase-learning-design.md`(방식 B: 틀로 기억). 받아쓰기보다 해석이 먼저(사용자: "모르는 명령"이 더 답답함). 3-1 실제 호출 확인(키)과 이어서 한다.
       - **[추가] 3-3 구현 완료, 실제 확인은 키를 넣은 뒤 3-1 Task 5와 함께** (2026-12-04): 계획 `plans/2026-12-04-haru-phrase-learning.md` Task 1~7 구현·커밋 완료(`feat/ai-memory`, 테스트 521개). 설계 뒤에 정한 것: 프로젝트를 빼고 말하면 최근 10분 동안 VS Code로 가장 오래 본 프로젝트를 고른다(사용자), AI 모델은 Haiku 5.5 유지(사용자). 구현하며 정한 것: "AI 없이 처리한 비율"에서 질문·모르는 말은 뺀다, 키가 없거나 AI가 없어도 후보 카드로 배운다, 호출어 없이 들어온 말도 배운 표현에 맞으면 처리한다(확인 카드는 그대로), "잘못 알아들었어"·"얼마나 배웠어"는 호출어 없이는 받지 않는다. PC에서 확인할 것: ① "8081 날려" → AI → 확인 카드 → 응 → "· '8081 날려'를 기억했어요", 다시 "3000 날려" → 콘솔에 `ai usage` 없음 ② "잘못 알아들었어"로 지워지는지, 배운 표현의 확인 카드에 "잘못 알아들었어" 버튼 ③ 키 없이 모르는 말 → 후보 카드 → "1번" → 다음부터 바로 처리 ④ VS Code로 프로젝트를 보다 크롬으로 넘어가 "서버 켜줘" → 그 프로젝트 ⑤ "얼마나 배웠어?" ⑥ `%APPDATA%\Haru\history.jsonl`에 줄이 쌓이고 질문은 문장 없이 남는지 ⑦ 5초마다 앞 창을 보는 PowerShell 호출이 CPU를 눈에 띄게 쓰지 않는지.
       - **[추가] 3-3 리뷰에서 미룬 사소한 것** (2026-12-04): ① `history.jsonl`은 2,500줄까지 늘었다가 2,000줄로 잘린다(매번 자르지 않으려고). ② 호출어 없이 들어온 말도 배운 표현에 맞으면 앱 켜기·프로젝트 열기는 확인 없이 실행된다(설계상 되돌릴 수 없는 일만 확인 카드). 영상 소리로 실제 문제가 생기면 호출어 없는 말은 배운 표현도 확인 카드로 묻게 바꾼다. 최종 리뷰는 서브에이전트 없이 셀프 리뷰로 했다.
      - **[추가] 3-3 새 리뷰어 검토** (2026-12-04): 구현을 모르는 서브에이전트가 전체를 다시 봤다. 고친 것: ① "됐어"·"그만"도 배운 표현을 지우던 것(이제 맨 "아니" 계열만) ② 이름이 틀에 고정된 표현을 "아니, ○○"로 고치면 정식 이름(예: Discord)에 별명이 붙어 규칙 명령까지 바뀌던 것(이제 별명 없이 그 틀을 지움) ③ 후보 카드에 "응"이라고 하면 1번이 실행·학습되던 것(이제 "몇 번인지 골라 주세요") ④ 후보로 고른 명령에 이어진 확인 카드에 잊기 버튼이 없던 것. 미룬 사소한 것: ㉠ 포트 빈칸이 "이 날려"의 '이'를 포트 2로 읽음(확인 카드가 막음, 후보처럼 한 글자 한글 숫자는 빼면 됨) ㉡ "8081 날려"로 배운 틀이 "3000번 날려"에는 안 맞아 AI를 다시 부름(포트 빈칸 뒤 '번' 허용) ㉢ 후보 카드 흐름은 기록이 두 줄(모름 + 고름, 통계 영향 없음). 판단해서 그대로 둔 것: "{} 띄워" 같은 두 글자 앱 틀이 규칙이 못 읽는 "로그 띄워"를 앱 켜기로 보낼 수 있음(앱 켜기는 확인 없이 되돌릴 수 있는 일), 키 없음·AI 실패 기록 줄에는 문장이 남음(설계는 AI가 답한 질문만 뺌).
      - **[추가] PC 확인 A(키 없이) 결과** (2026-12-04, 사용자): 3-2 PC 확인 ①~⑪ 통과. 알림 말풍선이 잘 뜨지만 Claude 데스크톱 앱 자체 알림과 겹쳐 불편하다(사용자가 앱 알림 끄기를 고려 중). 하루가 꺼져 있어도 느려지지 않음, Claude 창 앞으로 오기 정상, 프로세스 이름은 `claude`(코드와 같음), 하루 훅만 바뀌고 백업 정상, 이미 열린 세션도 훅을 씀. 훅 명령은 Git Bash·cmd에서 정상이고 PowerShell에서만 `||` 오류인데, 알림이 실제로 오므로 Claude Code는 PowerShell로 훅을 돌리지 않는 것으로 본다. "테스트 돌려줘"·"테스트 멈춰"·포트 주인 프로젝트 이름 정상. 3-3: 후보 카드로 배우기, 배운 "3000 날려", 최근 본 프로젝트, "얼마나 배웠어", `history.jsonl` 기록(질문 문장 없음), CPU 1.1% 정상. 잊기·잊기 버튼은 미룸. 테스트 중 "음성이 씹힘"의 원인과 조치: ① Whisper가 "하루야"를 "다루야"·"바로야"·"자로야"·"카루야"로 적어 호출어 없는 말로 취급돼 "응"·"얼마나 배웠어"가 버려지고 "카루야,"가 프로젝트 이름에 붙었다 → 첫 낱말이 "○루야/○로야"면 호출어로 보게 고침 ② "포트 3000번 확인해줘"를 못 읽음 → 고침. 남은 것(받아쓰기 학습 몫): "삼천"을 "삼촌"으로, "포트"를 "포토"로 적음, 호출어 뒤 빈 받아쓰기 2회(원인 미확인), "에딕셔너리"(Addictionary)는 AI 별명으로.
      - **[추가] 음성 인식 개선 (미룸)** (2026-12-04, 사용자: B 검증 뒤로): ① 호출어 뒤 받아쓰기가 자주 빈다(`wake ignored: empty transcript`). 원인을 가리는 진단 로그를 넣었다(`no speech start … peak rms`면 마이크 소리가 기준 0.01보다 작음, `whisper empty …`면 Whisper가 못 받아씀). 로그를 모아 기준값이나 녹음 방식을 고친다. ② 음성 시작이 약 8초(Whisper 4.7초 + 호출어 모델 3.4초를 차례로 올림). 둘을 동시에 올리면 약 5초로 줄일 수 있다. 2026-12-04 B 확인 로그: `no speech start in 3s (peak rms 0.0483, … longest run 4 frames)` — 소리는 충분히 컸는데 이어진 소리가 호출어 녹음 기준(`WAKE_MIN_VOICED_FRAMES` 5프레임)보다 한 프레임 짧았다. "응" 같은 짧은 후속 말이 버려지는 유력한 원인이다.
      - **[추가] PC 확인 B(키 넣고) 결과** (2026-12-04, 사용자 + 로그·기록 확인): ① "포트 8081 확인" 정상(비어 있다고 답함) ② "디코"를 "뒤코"·"뒷콕"으로 받아써서 AI가 모른다고 답함(받아쓰기 학습 몫) ③ 후속 음성이 씹혀 못 함(위 음성 인식 개선) ④ 질문 답은 나왔지만 복사 버튼이 백틱 속 "5173"만 복사했고 출처가 없었다(모델이 검색 없이 답함) → 공백이 없는 백틱 한 단어는 명령으로 보지 않게 고침 ⑤ 정상 ⑥ 웹 검색 2회 정상(400 오류 없음, 입력 약 2.3~2.5만 토큰) ⑦ "808을 날려"(Whisper가 8081을 808로 받아씀) → 포트 808에 아무것도 없어 확인 카드 없이 끝났고, 바로 실행 성공이라 설계대로 `{}을 날려`를 배움 ⑧ 못 함 ⑨ `history.jsonl`에 질문은 문장 없이(`text: null`), 명령은 정상 기록. A에서 후보 카드 1번(확인)을 골라 "3000 날려"는 포트 확인으로 배워져 있다. 잊으려면 실행 직후 "잘못 알아들었어".
      - **[추가] AI 응답 속도·답 닫기** (2026-12-04, 사용자 요청): 로그상 일반 호출은 입력 약 7천 토큰(캐시 0), 생각 토큰 58~354개. 고친 것: ① 생각 끄기(`thinking: disabled`, effort low 그대로. 3-1 계획의 "thinking 안 보냄"을 바꿈, 되돌리기는 `THINKING` 한 줄) ② 도구+시스템 프롬프트를 1시간 캐시(system 블록에 `cache_control`) ③ 콘솔에 `[haru] ai <ms>`로 걸린 시간 표시 ④ 짧은 답 말풍선은 30초 남고 누르면 닫힘, 답 카드는 버튼 밖을 누르면 닫힘. PC에서 확인할 것: 첫 호출 `cache_creation_input_tokens` > 0, 다음 호출 `cache_read_input_tokens` > 0, ms가 전보다 줄었는지, 생각을 꺼도 말한 명령이 답 카드가 아니라 실행으로 가는지. 앱·프로젝트 이름 순서가 자주 쓴 순서라 순위가 바뀌면 캐시가 한 번 새로 만들어진다(그대로 둠). PC 확인(사용자): 두 번째 호출부터 캐시 읽힘, 체감 빨라짐. 하지만 생각을 끄자 말한 명령이 웹 검색 후 답 카드로 떴다(기록에 `question`, 검색 1회) → 생각 끄기는 되돌리고(Haiku 기본 adaptive, effort low) 캐시는 유지, 시스템 프롬프트에 "할 수 있는 일을 시키는 말이면 웹 검색하지 말고 도구 호출"을 넣었다. 참고: 생각 0토큰·출력 7토큰 호출도 약 3.6초(첫 캐시 쓰기 포함)라 남은 대기는 대부분 네트워크·입력 처리다.
      - **[추가] 음성 인식 개선 계획** (2026-12-04, 사용자 결정): 위의 녹음 문제(A)와 아래 받아쓰기 학습 중 Whisper 힌트·고침(B)을 한 계획으로 묶었다. 모델은 그대로 두고 설정·앞뒤 처리로 올린다. 사용자 녹음으로 비교해 보니, beam 5 + hotwords + 타임스탬프 끔(VAD 유지)에서 "하루야 + 명령"의 CER이 10.9%에서 4.9%로 내려갔다. large-v3도 재 봤지만 조금 낫고 느리고 무거워서 turbo를 유지한다(모델 바꾸기 옵션도 두지 않음, 사용자 결정). 시험용 녹음 세트(63문장)로 설정과 고침 표를 정한다. 설계 `specs/2026-12-04-haru-voice-accuracy-design.md`, 계획 `plans/2026-12-04-haru-voice-accuracy.md`. 2026-12-04 `feat/voice-accuracy`에 Task 1~8 구현(Python 테스트 148, 앱 571). 다시 잰 결과(`bench_asr`): 이전 한숨 명령 CER 10.2%, 고정 힌트 4개만 8.4%, 앱 이름까지 힌트 4.6% → 효과의 대부분은 앱 힌트에서 온다. 남은 것: 시험용 녹음 세트 녹음(Task 6 Step 6), PC 확인(Task 9 Step 3). 2026-12-05 PC 확인 일부(사용자): 크롬 학습 정상, "응"→"음"·"아니"→"아멘" 한 번씩(다시 말하면 정상), "디코 열어줘"는 모르는 말로 후보 카드. → "○○ 열어줘"를 앱 켜기로 읽고(앱이 없으면 그 이름의 프로젝트), "디코" 별명 추가. 후속 대답은 호출어 없이 받도록 후속 듣기를 넣었다(사용자 결정, 계획 Task 10). 2026-12-05 시험용 녹음 세트(63문장) 결과(`bench_asr`, 실제 앱 힌트 = 고정 4개 + 크롬·디코·디스코드·스팀 + Path·Mix·Addictionary·Haru): 세트 명령 CER 이전 3.7% → 지금 3.8%, 세트 한숨 13.3% → 8.3%(호출어 20/20), 짧은 대답 정답 11/14로 같음, 예전 녹음의 한숨 명령 10.2% → 6.7%. 고정 힌트만이면 세트 명령 7.4%·한숨 10.6%라서 앱·프로젝트 힌트를 유지한다. "테스트"를 힌트에 더해 봤지만 전체로는 나아지지 않았다(명령 4.8%). 힌트에 프로젝트 이름 "Haru"가 들어가면 Whisper가 호출어를 "Haru야"로 쓴다 → 앱과 `bench_asr` 모두 호출어로 받는다. 모든 설정에서 똑같이 틀린 말은 고침 표에 넣었다: 문장 전체 "최소"→취소, "일본"→1번("이 번"은 원래 2번으로 읽음), "서버 열어줘"→서버 켜기. 남은 것: 짧은 "응" 하나는 "다음 영상에서 만나요" 같은 환각이 됐다(후속 듣기에선 답이 아니라 버려짐), "서버 꺼줘"를 "켜줘"로(모든 설정, 서버 켜기는 이미 켜져 있으면 해가 없음), "8081"을 "팔 공 팔"로. 일반 문장(AI 질문) CER은 앱 힌트에서 2.0% → 9.3%로 나빠진다(힌트 단어가 끼어듦) — 질문은 AI가 뜻으로 읽으므로 받아들이고, 문제가 되면 다시 본다.
      - **[추가] 받아쓰기(귀) 학습** (2026-12-04 미룸, **2026-12-05 음성 인식 개선으로 처리해 `main`에 합침**: 실행 기록 빈도순 앱·프로젝트 이름 힌트, `mishearing.ts` 고침 표, 비슷한 이름 추측. 고쳐 준 이름은 별명으로 배움): 3-3 다음 차례. 자주 쓰는 프로젝트·앱 이름과 고쳐 준 단어를 Whisper 힌트로 주고, 자주 틀리는 받아쓰기를 고침 사전으로 바로잡는다. 3-3의 실행 기록을 재료로 쓴다.
      - **[추가] 받아쓰기 모델 비교** (2026-12-06, 사용자 녹음 210개 = `bench_asr` 세트 전부, 진짜 규칙 매처로 명령 채점): Whisper large-v3-turbo(지금) vs Qwen3-ASR-0.6B·1.7B, 각각 힌트 있음/없음. VibeVoice-ASR-BitNet은 C++ 빌드 도구가 없어 빼고 ONNX판도 뺐다. 명령 정답률(매처의 조사·"개발 서버" 버릇을 맞춰 센 값): Whisper 힌트 89.5%·힌트 없음 83.2%, Qwen 1.7B 힌트 93.7%·없음 89.5%, Qwen 0.6B 88.4%·71.6%. 그 외: Qwen은 잡음 40개 모두에 글을 내고(Whisper 4개), 힌트를 주면 잡음·짧은 말에 힌트 목록을 통째로 받아쓴다("하루야 서버 꺼줘"도 한 번). 숫자를 "팔공팔일"처럼 한글로 쓰고, 한 번에 0.45~0.47초(Whisper 0.27초), VRAM 1.7B 4.6GB(Whisper 1.2GB). **모델은 그대로 둔다**(1.7B의 4점 차이보다 힌트 덤프·잡음 환각·VRAM이 더 위험). 오류의 상당수는 모델이 아니라 앞뒤 처리 몫: ① "VS 코드로/를 열어줘"를 앱 이름 "VS 코드로"로 읽음(조사가 이름에 붙음) ② "개발 서버 로그"의 "개발"을 프로젝트 이름으로 읽음 ③ "Build 해줘"·"Test 멈춰"처럼 영어로 받아쓴 명령을 못 읽음 ④ "크롬"→"크롭" ⑤ 짧은 "응"이 힌트 단어 "Addictionary"로 나옴 ⑥ "꺼줘"→"켜줘", "테스트"→"리스트"(모든 모델). ①~⑤를 고치면 Whisper 그대로 명령 정답률이 더 오를 것으로 본다. ①~⑤ 고치기는 미룸(2026-12-06 사용자).
      - **[추가] AI 개선 후속** (2026-12-06, 계획 `plans/2026-12-06-haru-ai-followups.md`, 브랜치 `feat/ai-followups`, 결과는 계획 "기록"): 위 ①~⑤를 고쳤다. 한글로 부른 영어 이름은 로마자로 바꿔 비교한다("하루"→Haru, "북담"→bookdam, `fuzzyName.romanize`), "○○ 열어줘"는 앱이 안 맞으면 비슷한 프로젝트 이름도 본다. AI 지시문 10번 줄(하루가 프로젝트 이름일 수 있음). 매처: "VS 코드로 (○○) 열어줘"=VS Code로 프로젝트 열기, "VS 코드를 열어줘"=앱(앱 별명은 공백·대소문자 무시), 앱 이름 끝 을/를 떼기, "개발 서버"의 개발은 프로젝트가 아님, 영어 "Build/Test"는 명령 동사 바로 앞에서만 빌드/테스트로. 음성: 받아쓴 글이 힌트 단어뿐이면 힌트 없이 한 번 더 받아쓴다(녹음 210개 점수는 그대로, 그 "응" 녹음은 힌트 없이도 "다음 영상에서 만나요."라는 환각이라 여전히 다시 말해야 함). 느린 테스트 두 개는 실제 파일 쓰기라 제한을 15초로. PC 확인(Claude, 가짜 음성·키 없이)에서 배운 표현 잊기 ①~⑥과 기억·묶음 통과, "○○ 기억 잊어줘"를 못 읽던 버그를 찾아 고침. 사용자가 키를 넣은 뒤 실제 키 PC 확인(AI 이름 고르기·묶음 단계·비용, 캐시 뒤 한 번 $0.0002~0.0003·약 2초)도 통과. 평가(`EVAL_REPEAT=3`, 112문장) 평균 99%(최저 99%), rule 174/174, learned 24/24, ai 135/138, 한 번 $0.041 — 기준 F(98%, 최저 96%)보다 같거나 나음.
     - **[추가] Google 연결 (새 단계 후보)** (2026-12-04 사용자와 결정, 3-3 뒤 4단계 앞에 새 단계로 제안): OpenJarvis의 연결 항목을 참고. 아침 브리핑·Notion·Slack은 뺐다(사용자 결정). 시작할 때 따로 설계한다. 지금까지 나온 것:
       - Gmail: 알릴 메일은 인증메일, 다른 사람이 보낸 메일, 나에게 보낸 메일(사용자 결정). 인증번호는 말풍선으로 보여 주고 누르면 복사(입력은 사용자가 함). 사람 메일은 Gmail 기본 탭만. 나에게 보낸 메일은 주로 파일이라 누르면 첨부를 다운로드 폴더에 저장하고 탐색기에서 선택(실행하지 않음). 20초마다 확인, 본문은 AI에 보내지 않음, 알림은 10분 남김(내 제안).
       - Google 캘린더: 말로 일정 저장(저장 전 확인 카드), 회의·마감·할 일 알림(사용자 결정). 회의는 10분 전+시작, 마감은 전날 18시+당일 아침, 할 일은 그날 처음 켤 때 모아서. 폰·웹에서 넣은 일정도 알림. 날짜 말 해석은 규칙이냐 AI냐를 설계 때 정함(내 제안).
       - 다른 사람용 Google 앱 등록 절차는 7단계(공개 배포)에서.
       - **2026-12-05 설계·구현** (`feat/google`, 설계 `specs/2026-12-05-haru-google-design.md`, 계획 `plans/2026-12-05-haru-google.md`, 준비 안내 `docs/google-setup.md`). 사용자 결정(2026-12-05): 일정 종류는 캘린더만(제목 "마감"=마감, 시각 있음=회의, 종일=할 일), 날짜는 규칙 먼저·못 읽으면 AI, 말로 묻기는 일정+메일 둘 다, 연결은 본인 OAuth 데스크톱 클라이언트 + 앱 "프로덕션"(테스트 상태면 7일마다 로그인이 풀림), 토큰은 DPAPI로 `%APPDATA%\Haru`에만. 단위 테스트 827개 통과, typecheck·build 통과. 실제 AI 호출 확인(2026-12-06): "다음 주 셋째 금요일 오후 2시에 치과 일정 잡아줘" → addEvent 2026-12-18 14:00, "오늘 거 스케줄" → showSchedule today, "받은 편지함에 새로 온 거" → showMail, 400 없음(선택 속성 18개 그대로). 남은 것: 실제 Google 연결과 아래 PC 확인, 그다음 `main`에 합치기.
       - **[추가] Google PC 확인 목록** (2026-12-06): ① `docs/google-setup.md`대로 클라이언트 만들고 `google-client.json` 넣기, 앱 "프로덕션" ② 트레이 "Google 연결" → 브라우저 로그인("확인되지 않은 앱" → 고급 → 이동) → "Google에 연결했어요 (메일)" ③ 연결 직후 이미 있던 안 읽은 메일 알림이 안 뜨는지 ④ 다른 계정에서 나에게 메일 → 20초 안에 "보낸이: 제목", 누르면 Gmail에서 그 메일이 열리는지(`u/0/#all/<threadId>` 주소, 브라우저에 Google 계정이 여럿이면 다른 계정으로 열릴 수 있음 → 그러면 `?authuser=<메일>`로 고침) ⑤ 인증 메일(예: 네이버·카카오 로그인 인증) → "… 인증번호 ○○ · 누르면 복사", 눌러서 붙여넣기 ⑥ 폰에서 나에게 사진 첨부 메일 → 눌러서 다운로드 폴더 저장·탐색기 선택(실행 안 됨). Gmail이 나에게 보낸 메일을 읽음으로 넣어도 잡히게 `from:me`도 본다(안 뜨면 이 부분을 본다) ⑦ "내일 오후 3시에 치과 일정 잡아줘" → 확인 카드 → "응" → 폰 캘린더에 보이는지 ⑧ "다음 주 셋째 금요일 회의 잡아줘"(AI) ⑨ "오늘 일정 알려줘"·"메일 온 거 있어?" 카드 ⑩ 폰에서 15분 뒤 회의를 넣고 5분 안에 읽혀 "10분 뒤 회의" 알림이 뜨는지, 시작 알림 ⑪ 다음 날 아침 하루를 켜면 "오늘 할 일" 한 번 ⑫ 하루 재시작 뒤 같은 알림이 다시 안 뜨는지 ⑬ 트레이 "Google 연결 끊기" 뒤 메일 알림이 멈추는지. 결과에 따라 인증번호 신호 단어·메일 주소 형식을 고친다. 알려 둘 판단: 한 번의 확인에 인증 메일과 다른 메일이 같이 오면 인증 알림만 뜨고 다른 메일은 알림 없이 "본 것"이 된다("메일 온 거 있어?"로 볼 수 있음). 여러 일정 알림이 같은 30초에 겹치면 마지막 것만 보인다.
       - **[추가] Google PC 확인 진행** (2026-12-06): ①② 됨(실제 연결 성공). 그 과정에서 고친 것: 클라이언트 파일이 `google-client.json.json`·`client_secret_….json`이어도 찾음, 프로덕션 게시엔 브랜딩 URL이 필요하다는 안내와 테스트 사용자 대안을 준비 문서에 추가, 로그인 중 403으로 Google이 돌아오지 않을 때 "Google 연결"을 다시 누르면 새로 열리게 함. ③부터 남음.
       - **[추가] Google PC 확인 ③~⑬ 미룸** (2026-12-06 사용자 결정): 연결까지 확인하고 `main`에 합쳤다. 메일·인증번호·첨부·일정 저장·알림 확인은 나중에 위 목록대로 한다. 결과에 따라 인증번호 신호 단어·Gmail 주소(`u/0`) 형식을 고친다.
     - **[추가] 배운 표현 잊기 보강** (2026-12-06, 사용자 결정: Atticus 방식 중 추천 3개): Atticus는 다음 말이 "no/wrong/i meant"로 시작하면 10분·마지막 3번 대화 안에서 지우고, AI가 실패 불평을 알아채 `[unlearn]`을 붙이고, 다시 실행이 실패하면 지우고 새로 배우고, 설정 목록에서 지우고, 30일 안 쓴 것을 지운다. 하루에 넣은 것: ① "잘못 알아들었어"·잊기 버튼을 30초에서 5분까지(그사이 다른 게 화면에 뜨면 무효), 맨 "아니"는 평소 말이라 30초 유지 ② 이름이 고정된 배운 표현이 못 찾으면 지우고 AI로(빈칸 표현은 남김) ③ 30일 안 쓴 배운 표현 지우기. 넣지 않은 것: AI가 불평을 판단하는 방식(매번 AI 호출), 목록에서 지우기는 5단계 "배운 표현 보기·지우기". 잊기 PC 확인(3-3의 ②)은 여전히 남음.
     - **[추가] AI 평가 세트** (2026-12-06, 사용자 결정: Atticus를 참고해 "하루 전체 흐름" 평가부터): 설계 `specs/2026-12-06-haru-ai-eval-design.md`, 계획 `plans/2026-12-06-haru-ai-eval.md`. 90문장(`app/eval/cases.ts`)을 진짜 오케스트레이터에 넣고 실행 도구만 가짜로 둔다. 키 없는 모드는 `npm test`(규칙 문장은 맞아야, AI 문장은 규칙이 엉뚱하게 실행하면 안 됨), 실제 키는 `npm run eval`(결과 `app/eval/results/`, 커밋 안 함). **기준 점수 (2026-12-06, Haiku 5.5, 두 번)**: 86/90 → 88/90, 규칙 단계 40/41, AI 단계 46~48/49, 맞힌 것 중 AI 없이 45~47%, AI 호출 48번 합계 약 $0.022~0.024, 호출 하나 중앙값 $0.0002·약 1.9~2.1초(최대 6.9~7.7초, 웹 검색·첫 캐시 쓰기), AI 오류 0. 설명으로 고르는 5문장은 모두 확인 카드를 거쳐 맞음. 실행마다 흔들린 것: "하루 열어줘"(한 번 AI가 모른다고 함), "배포는 내일 하자"(한 번 AI가 내일 '배포' 일정으로 읽음, 실제로는 저장 확인 카드가 막음). 평가로 찾은 규칙 버그(`known`, 고치면 테스트가 알려 줌): ① "8080번 포트 날려"를 규칙이 포트 **확인**으로 읽음(끄기 동사에 '날려' 없음) ② "크리스마스 이브 저녁 7시 파티 일정 잡아줘"를 규칙이 **오늘** 19시로 저장하려 함(모르는 날짜 말을 버림, 확인 카드가 있지만 날짜가 틀림). 한글 이름으로 영어 폴더를 부르는 "하루 서버 켜줘" 등은 규칙만으로는 못 찾고 AI(또는 배운 별명)가 필요하다. **같은 날 두 버그를 고침**: ① 포트 끄기 동사에 '날려' 추가 ② 규칙이 못 읽는 날짜 말(크리스마스·이브·설날·추석·연휴·연말·새해·다음 달 등)이 제목에 남으면 AI로 넘김. 고친 뒤 실제 키로 **90/90**, 규칙 41/41, AI 49/49, 잘못 실행 0, AI 호출 49번 합계 $0.022, 중앙값 $0.0002·1.8초. 다음 후보: 배운 표현 단계도 채점하기, 모델·프롬프트를 바꿀 때마다 이 점수로 비교하기, 흔들리는 문장을 여러 번 돌려 안정성 재기. **같은 날 오후 다시 잼 (4단계 브랜치, 92문장)**: 91/92, 잘못 실행 0, AI 호출 49번 약 $0.022~0.024. 틀린 하나는 "하루 열어줘"(AI가 `unknown`, 화면엔 "'하루' 바로가기를 못 찾았어요")로 세 번 모두 같았고, 오전에 90/90이던 `25df1c1`과 그 뒤 `1c19233`에서 돌려도 똑같이 틀려 코드 변화가 아니라 AI 답이 바뀐 것이다. 할 일: 앱·프로젝트 이름이 모두 빗나간 "○○ 열어줘"에서 AI 프롬프트가 프로젝트 목록 쪽도 보도록 하거나, 한글 이름 → 영어 폴더 별명을 규칙으로 찾기(로마자 읽기 비교).
     - **[추가] 3단계 남은 일 모음** (2026-12-06, 사용자 요청으로 한곳에 정리. 자세한 내용은 각 항목에):
       - PC 확인(사용자와 PC 앞에서): ① Google 메일·일정 ③~⑬(위 "Google PC 확인 목록") ② 프로젝트 한 줄 설명을 `npm run dev`로 띄운 앱에서 ③ 2단계 호출어 영상·음악 1시간 오작동 시험 ④ 마이크로 직접 짧은 "응"을 말해 보기(AI 개선 후속: 녹음 하나는 Whisper 환각 "다음 영상에서 만나요."). ~~배운 표현 잊기~~는 2026-12-06 Claude가 확인함(AI 개선 후속 계획 "기록"). ⑤ **즉시 명령(3.5단계 2번, 2026-12-07 추가)**: Claude가 사용자 것을 건드리지 않으려고 하지 않은 것들(자세한 것은 `plans/2026-12-06-haru-instant-commands.md` "기록") — ㉠ 미디어 키: 유튜브·Spotify를 틀어 두고 "멈춰"·"다음 곡"·"이전 곡"(아무것도 안 틀 때 "멈춰"가 오히려 트는지도) ㉡ 클립보드: 글을 복사하고 "복사한 거 보여줘", "하루야, 복사한 거 영어로 바꿔줘"(AI 카드, 복사 버튼) ㉢ 여러 화면: 모니터를 연결하고 "코드는 큰 화면에, 크롬이랑 터미널은 노트북 화면에", "크롬 다른 화면으로", 특히 배율이 다른 두 화면 사이에서 왼쪽·오른쪽 반이 맞는 크기로 놓이는지(C# 다시 놓기는 컴파일과 한 화면에서만 확인) ㉣ Docker: Docker Desktop을 켜고 "컨테이너 뭐 떠 있어?", "○○ 컨테이너 켜줘", "○○ 컨테이너 꺼줘"(확인 카드) ㉤ 한글 이름 바로가기(.lnk)로 설치된 앱을 "○○ 왼쪽으로"·"○○ 꺼줘"로 찾는지. ⑥ **파일(3.5단계 3번, 2026-12-07 추가)**: ㉠ 내용으로 찾기 — 설정 → 개인 정보 및 보안 → Windows 검색에서 문서·바탕 화면을 색인에 넣거나 "고급" 모드를 켠 뒤, 파일 안의 말로 "○○ 찾아줘"(지금 이 PC 색인엔 사용자 폴더가 없어 이름으로만 찾음) ㉡ 찾은 카드에서 "1번 열기"로 문서가 기본 앱으로 열리는지(Claude는 메모장이 사용자의 'Haru api.txt' 창에 탭으로 붙을 수 있어 누르지 않음). ⑦ **들은 말(2026-12-07 추가)**: 진짜 마이크로 단축키·"하루야"로 말하면서 캐릭터 위에 실시간 글이 흐리게 바뀌다가 "들은 말: …"로 바뀌는지, 읽기 편한지(위치·크기·시간), 틀리게 들었을 때 알아볼 수 있는지. 카드에 답을 기다리는 동안(후속 듣기 6초)은 주변 소리(영상)도 흐린 실시간 글로 잠깐 보였다가 사라지는데 거슬리지 않는지. ⑧ **지켜보기·루틴(3.5단계 4번, 2026-12-07 추가)**: ㉠ Google Tasks — 트레이 "Google 연결"을 다시 눌러 동의 화면에서 '할 일' 항목을 체크한 뒤 "할 일에 ○○ 추가해줘"(확인 카드)·"할 일 보여줘"(준비는 `docs/google-setup.md`의 Tasks API 켜기) ㉡ 진짜 마이크로 "10분 뒤에 알려줘", "평일 8시마다 일정 요약해줘", "이거 끝나면 알려줘"(설치 창 등)를 말해 보기 ㉢ 실제 Chrome 다운로드로 "다운로드 끝나면 알려줘" ㉣ 쇼핑·배송 페이지를 띄워 두고 "'품절' 풀리면 알려줘"처럼 웹 페이지 글자를 지켜볼 때 OCR이 잘 읽는지(Claude는 콘솔 창으로만 확인).
       - AI 개선 (2026-12-06 바로잡음, 계획 `plans/2026-12-06-haru-ai-improvements.md`): 앞서 적은 후보 목록이 Atticus 원문과 섞여 있어 고쳤다. Atticus에서 온 것: 예산(비용·시간 기록 + 프롬프트·스키마 크기 테스트), **모델 올리기**(빠뜨렸던 것: 평소 Haiku, 모름·되풀이·"아니" 고치기면 Sonnet), 배운 표현 일반화(조사 떼기·어순, 3-3 리뷰 ㉠㉡ 포함), "기억해" 규칙, 묶음 명령. 평가 세트 강화(반복 실행·배운 표현 단계)는 이 계획의 자로 먼저 한다. "그거 아니야"를 AI가 판단해 지우기는 원문에 없어 뺐다.
         - **[추가] 구현 결과** (2026-12-06, 브랜치 `feat/ai-improvements`, **PC 확인 2026-12-06 통과**, 2026-12-06 main에 합침, 결과는 계획 "기록"): A~F 모두 구현·커밋. 평가(`EVAL_REPEAT=3`, 103문장) 평균 98~99%, rule 129/129, learned 24/24, 한 번 돌리는 데 약 $0.043(A 기준 $0.023, 늘어난 몫은 대부분 Sonnet 5분 캐시 쓰기). 항목별 점수와 계획과 다르게 한 것은 계획 문서 "기록"에. 남은 것: 모르는 말을 두 번 했을 때 두 번째(Sonnet)가 맞는지 PC 확인. ("AI 얼마나 썼어?"·기억·묶음 PC 확인과 "하루 열어줘" 0/3은 2026-12-06 AI 개선 후속에서 끝남.)
       - 작은 것: `tests/learn/history.test.ts`·`phrases.test.ts`가 PC가 바쁠 때 5초 제한을 넘김(2026-12-06 한 번, 다시 돌리면 통과). 자주 그러면 제한 시간을 늘림. → 2026-12-06 제한 15초로 늘림(AI 개선 후속 Task 5).
     - **미룸 (맞는 단계 없음, 필요해지면 상의)**: VS Code 확장. "그 파일 열어줘"(VS Code에서 열린 파일)와 VS Code에서 직접 띄운 터미널 읽기에 필요하다. 하루가 직접 돌리는 서버·빌드·테스트로 대부분 대신하므로 비용 대비 뒤로.
3.5. **범용 비서** (2026-12-06 사용자 결정: 개발 비서에서 Atticus 같은 범용 음성 비서로. 설계 `specs/2026-12-06-haru-general-assistant-design.md`). "보던 창을 떠나지 않는다" 원칙을 없앤다. 두뇌는 섞기: 자주 하는 일은 규칙·배운 표현·Haiku 도구(말과 관련 있는 도구만 AI에), 열린 일은 Claude Code(`claude -p`, 사용자 요금제) 백그라운드 에이전트. 계획은 하위 부분마다 하나씩, 이 순서로 쓴다. `feat/ai-improvements` 위에서 시작.
   1. 안전: 묻는 일(지우기·보내기·결제·파일 바꾸기·시스템 명령) 공통 판정, 항상 막는 명령, 휴지통, `actions.jsonl` 실행 기록, 안전 모드. 계획 `plans/2026-12-06-haru-safety.md`, 구현 2026-12-06(`feat/safety`), PC 확인 2026-12-06(트레이 "실행 기록 열기"는 사용자가 확인), 2026-12-06 main에 합침.
   2. 즉시 명령: 창 배치(여러 화면), 웹사이트 열기, 계산, 볼륨·미디어 키, 클립보드, **Spotify**·**Docker** 연동.
      - **[추가] 계획** (2026-12-06): `plans/2026-12-06-haru-instant-commands.md`(창·앱 끄기·볼륨·미디어 키·사이트·계산·클립보드·Docker). **Spotify는 따로 계획**(곡을 골라 트는 것은 사용자의 Spotify 개발자 앱과 Premium이 필요한 독립된 부분, 재생·멈춤·다음 곡은 이 계획의 미디어 키로 됨). 그 계획을 쓸 때 사용자 준비를 함께 정한다.
      - **[추가] 구현·평가·PC 확인** (2026-12-07, `feat/instant-commands`): 상주 PowerShell 도우미(첫 시작 0.6~0.9초, 그 뒤 몇 ms), 창 배치·앱 끄기, 볼륨·미디어 키, 사이트·검색, 계산, 클립보드, Docker, AI 도구 묶음. 실제 키 평가 최종 387 중 386(평균 100%, 최저 99%, `EVAL_REPEAT=3`, 한 번 $0.039, 리뷰 고침 뒤). 평가에서 strict 도구가 21개가 되어 API가 요청을 거절하는 버그를 찾아 고침(묶음 도구는 strict 아님, 테스트로 20개 한도 검사). Claude의 PC 확인: 계산·창 배치·최대화·최소화·끄기·볼륨·사이트를 실제로 확인(AI 없는 말 0.1~0.6초). **사용자 확인 남음**: 미디어 키, 클립보드 보기·바꾸기, 여러 화면 문장, Docker 켜기·끄기(Docker Desktop이 꺼져 있었음). 자세한 것은 계획 "기록".
      - **[추가] 즉시 명령 다듬기** (2026-12-07, 최종 리뷰에서 미룬 것): ① "멈춰"·"정지"가 재생·일시정지 토글이라 아무것도 안 틀 때는 오히려 틀고, 호출어 없이도 받는다 ② ~~비슷한 이름 추측으로 앱을 끌 때 확인 카드가 없다~~ → 확인 없이 바로 끄기로 정함(2026-12-07 사용자 결정) ③ 안전 모드를 끄면 호출어 없는 말로도 Docker 컨테이너를 끈다 ④ "크롬 왼쪽 위로" 같은 겹친 자리는 못 읽는다(앱 이름이 "크롬 왼쪽") ⑤ `docker` 명령에 시간 제한이 없다(Docker Desktop이 켜지는 중이면 오래 기다림) ⑥ "클립보드 기록 지워줘"가 클립보드 글 바꾸기로 AI에 간다 ⑦ 한글 이름 바로가기(.lnk)의 대상 읽기는 PC 확인 필요.
   3. 파일: 내용으로 찾기(Windows Search), 폴더·최근 파일 열기.
      - **[추가] 계획** (2026-12-07): `plans/2026-12-07-haru-files.md`(색인 검색은 상주 도우미 `search`, 실행 파일은 폴더만, `file` 도구 묶음).
      - **[추가] 구현·확인** (2026-12-07, 브랜치 `feat/files`, 결과는 계획 "기록"): 찾기·폴더 열기·최근 파일, AI `file` 묶음. 이 PC의 Windows 검색 색인에는 사용자 폴더(바탕 화면·문서)가 없어서 색인이 아무것도 못 찾으면 사용자 폴더를 이름으로만 걷는 대체 경로를 더했다. 내용으로 찾기는 색인에 폴더가 들어 있어야 한다(아래 ⑥).
   4. 지켜보기·루틴: "끝나면 알려줘"(기다리는 동안 AI 없음), 타이머·리마인더, 정한 시각 루틴, **Google** 넓히기(일정 옮기기·지우기, Tasks).
      - **[추가] 계획** (2026-12-07): `plans/2026-12-07-haru-watch-routines.md`(타이머·루틴 저장과 스케줄러, 다운로드·창 닫힘·창 글자(OCR) 지켜보기, 일정 옮기기·지우기는 먼저 묻기, Tasks는 있으면 좋은 권한).
      - **[추가] 구현·평가·PC 확인** (2026-12-07, 브랜치 `feat/watch-routines`, 결과는 계획 "기록"): 타이머·리마인더(껐다 켜면 1분 넘게 늦은 것은 "놓친 알림"으로 모아서, 하루 지난 것은 버림), 요일·시각 루틴(단계는 묶음처럼 확인 카드), 다운로드·창 닫힘·창 글자(OCR, 상주 도우미 `ocr`) 지켜보기(AI 없이 5초마다, 최대 5개·3시간), 일정 옮기기·지우기(먼저 묻기), Google Tasks(있으면 좋은 권한), AI `watch`·`gcal` 묶음. 실제 키 평가 456 중 454(평균 100%, 최저 99%, `EVAL_REPEAT=3`, 한 번 $0.041). 평가에서 "치과 약속 하루 미뤄줘"가 0/3이라 `moveEvent`에 `shiftMinutes`를 더함. Claude의 PC 확인(가짜 음성으로 띄운 앱) ①~⑧ 통과: 놓친 알림, 2분 뒤 루틴 실행 카드, 다운로드 끝(이름이 바뀐 뒤 9초), 창 닫힘(3초), 콘솔 창의 "배송 완료"(5초 안, OCR 감시 중 CPU 한 코어의 약 1%), 지켜보는 동안 AI 호출 0, 시험 일정 저장·4시로 옮기기·지우기, Tasks 권한 없을 때 안내(연결은 유지). PC 확인에서 다운로드 폴더에 오래 남은 `env.download`가 지켜보기를 끝나지 않게 하는 문제를 찾아, 10분 넘게 안 바뀐 받는 중 파일은 무시하게 고침. 사용자 확인 남음: 로드맵 3단계 `[추가]` PC 확인 목록 ⑧.
   5. 맡기는 일: `delegate` 도구 → 백그라운드 에이전트, 결과 카드. Chrome 웹 작업(실제 Chrome·로그인을 쓸지는 이 계획에서 사용자와 정함).
   6. 화면 보기: "이거 뭐야?", 누른 채 동그라미·가리키기(키는 이 계획에서 사용자와 정함), 화면 위 위치 짚기.
   7. 앱 안 조작: UI Automation 버튼 누르기, 지금 앱에 입력(보내지 않음), 카카오톡·Discord 입력, 받아쓰기.
   8. 연동 나머지: 직접 추가하기(MCP·웹 API). 다른 서비스(카카오톡 나에게 보내기, OBS, Steam, 날씨 등)는 필요할 때 `[추가]`로.
   9. 그 밖(해 볼지 그때 정함): 가르치기·그리기, 회의 도우미.
   - **[추가] 알아들은 문장 보여주기** (2026-12-06 사용자 요청, Atticus에서 봄): 말하는 동안 받아쓰는 글을 캐릭터 옆에 실시간으로 보여 주고, 말이 끝나면 Whisper가 다시 읽은 최종 문장으로 바꿔 그대로 남긴다(결과 말풍선·카드 위에 "들은 말" 한 줄). 잘못 알아들었을 때 바로 알 수 있고, 받아쓰기 오류를 고치는 단서가 된다. 실시간 글은 호출어용으로 이미 띄워 둔 sherpa 스트리밍 인식기를 쓸 수 있는지 먼저 본다(Whisper는 한 번에 읽는 방식). 음성 프로세스 출력에 `partial{text}`를 더해야 한다. 하위 부분과 따로 놀지 않는 작은 일이라 1(안전) 앞이나 2(즉시 명령)와 같이 해도 된다. 계획을 쓸 때 정한다. → 계획 `plans/2026-12-07-haru-heard-text.md`(2026-12-07, 따로 계획). **구현·Claude의 PC 확인 완료(2026-12-07)**: 녹음 파일을 마이크처럼 넣는 시험 모드(`HARU_VOICE_FEED`)로 실제 sherpa·Whisper를 돌려, 실시간 글이 듣기 시작 1.0~1.6초부터 약 0.6초마다 바뀌고, 최종 문장으로 바뀌고, 결과가 닫히면 같이 사라지고, 듣지 않는 동안의 소리는 안 뜨는 것을 확인했다. 받아쓰기 시간은 늘지 않았다(3.2~3.3초 그대로), CPU는 녹음하는 동안 18%→28%(코어 하나 기준). 사용자가 진짜 마이크로 말하며 볼 것만 남음(아래 사용자 확인).
4. 게임 모드 + 오버레이 조작 (설계 문서 5.2~5.4). 계획: `2026-12-06-haru-game-mode.md` (2026-12-06):
   - 게임 모드 **새 정의**: 음성 인식·호출어·AI를 끄고 모델을 GPU에서 내리되, **캐릭터는 화면에 남긴다** (기존 "캐릭터 숨김"을 없앰). 쉬는 중은 회색조로 표시.
   - 게임 감지: Steam 폴더, 전체 화면, 말로 고친 기록에 **윈도우 게임 바가 인식한 게임 목록**을 더한다.
   - 손으로 켜고 끄기와 자동 감지의 우선순위: 손으로 켜면 끌 때까지 유지, 게임 중 손으로 끄면 그 게임이 끝날 때까지 유지, 재시작하면 자동 감지로.
   - 단축키: ~~F7 = 듣기, F8 = 숨기기~~ → **듣기는 F8 그대로, 숨기기 키 없음**(2026-12-06 사용자 결정: F7이 다른 프로그램과 겹쳐서 원래대로. 숨기기는 우클릭·트레이 메뉴. `hideHotkey`를 config에 적으면 그 키로 숨김).
   - 캐릭터 우클릭 메뉴(트레이 메뉴와 같은 목록): 게임 모드 켜기/끄기, 하루 숨기기, 캐릭터 크기(작게/보통/크게), 불투명도(100/80/60/40%), 재시작, 종료. "설정 열기"는 5단계에서 추가.
   - **[추가] 구현 (2026-12-06)**: `feat/game-mode` 브랜치에 Task 1~8 구현, `npm test` 976개·typecheck·build 통과. 남은 것은 PC 확인(계획 Task 9). 게임 바 레지스트리 값 `MatchedExeFullPath`는 이 PC에 있는 것을 확인했다. 확인할 것: get-windows 창 크기(화면 픽셀)를 `screen.screenToDipRect`로 바꿔 모니터와 비교하는데, 배율이 125%·150%인 화면에서 전체 화면 판정이 맞는지. 리뷰로 고친 것: 숨긴 동안 연달아 뜨는 표시가 숨겨지던 문제, 최대화 창(테두리 8px 바깥)을 전체 화면으로 보던 문제(이제 모니터와 2px 안), 호출어 없이 들린 게임 말 무시. AI 평가 91/92(틀린 "하루 열어줘"는 4단계와 무관, 3단계 AI 평가 세트 항목에 기록). 숨긴 동안 F7·호출어로 듣기 시작할 때는 아직 하루가 보이지 않고 결과가 뜰 때 보인다(PC 확인 2번에서 볼 것).
   - **[추가] PC 확인과 main 합침** (2026-12-06, Claude가 함, 결과는 계획 "기록"): ①~⑩ 중 F7 듣기만 실패(이 PC에서 다른 프로그램이 F7을 잡고 있음), 전체 화면 영상은 실제로 안 틀어 봄. 게임 감지·음성 내리기(GPU 1181→151MiB)·메뉴·크기·불투명도·말로 고치기 모두 통과.
   - **[추가] 듣기 단축키 충돌** (2026-12-06): F7이 다른 프로그램(Wuwa Tappo로 보임)과 겹쳐 등록되지 않았다. → 같은 날 사용자 결정으로 듣기 F8로 되돌리고 숨기기 키는 없앰(F7·F8로 옮긴 config는 시작할 때 되돌림). 5단계 설정 창에서 키를 바꿀 수 있게 한다.
   - **[추가] 캐릭터를 누르면 포커스가 하루로** (2026-12-06 PC 확인에서 찾음, 1단계부터): 캐릭터 클릭·우클릭 메뉴·카드 버튼을 누르면 키보드 포커스가 하루 창으로 가고 돌아오지 않는다. 고칠지(누르기 전 창으로 되돌리기)는 사용자와 정한다.
5. **설정 창** (설계 문서 5.1, 5.5): 하루 안의 설정 창. 탭은 모양(강조색, 상태별 캐릭터 이미지, 크기, 불투명도, 위치 초기화, 말풍선 표시 시간), 일반(자동 실행, 단축키 변경, 마이크), 앱 별명(직접 입력 + 3단계에서 배운 것), 프로젝트(찾을 폴더, 기억한 서버 스크립트), 호출어(켜기/끄기, 민감도), AI(API 키). 캐릭터 상태에 **완료·실패**를 더해 대기/듣는 중/고민 중/완료/실패 다섯 가지로 하고, 상태마다 이미지를 따로 넣을 수 있게 한다. 우클릭·트레이에 "설정 열기"를 추가한다. 2·3단계가 끝난 뒤를 전제로 한다.
   - **[추가] 내 목소리로 호출어 학습** (2026-12-02): 2단계 호출어 모델은 개발자 본인 녹음으로 학습해서 다른 사람 목소리에는 잘 안 맞는다. 호출어 탭에 "내 목소리 녹음 → 다시 학습" 흐름을 넣는다(2단계의 `haru_voice.train.record`/`train`을 화면으로 감싼다). 여러 사람 녹음이나 한국어 합성 음성으로 기본 모델을 일반화할지는 6단계 설치 파일 전에 정한다. 2026-12-04: 감지를 sherpa-onnx 음성 인식으로 바꿔 지금은 학습이 필요 없다. 다른 사람 목소리에서 감지율이 낮으면 다시 검토한다.
   - **[추가] 배운 표현 보기·지우기** (2026-12-04): 3-3에서 배운 표현(`memory.json`의 `learnedPhrases`)을 "앱 별명" 탭 옆에서 보고 지울 수 있게 한다.
   - **[추가] 호출어 민감도 슬라이더 연결** (2026-12-04): sherpa 감지기의 점수는 0 또는 1이라 지금 `wakeThreshold`는 효과가 없다(쿨다운만 동작). 민감도 슬라이더는 sherpa 핫워드 점수(지금 2.0)에 연결하고, 값을 바꾸면 인식기를 다시 만든다.
6. **설치 파일** (설계 문서 5.6): electron-builder 설치 프로그램, Python·음성 프로그램 동봉, 음성 모델은 첫 실행 때 받기, 부팅 시 자동 실행. 서명 없이도 동작하게 만들고 "추가 정보 → 실행" 안내를 둔다.
   - **[추가] 호출어 모델 학습 데이터 라이선스** (2026-12-02): 2단계 호출어 학습에 openWakeWord 공개 음성 특징(`davidscripka/openwakeword_features`, CC BY-NC-SA 4.0, 비상업·동일조건)을 쓴다(`haru_voice.train.fetch_negatives`). 이걸로 학습한 모델을 설치 파일에 넣어 배포하면 이 조건을 따라야 할 수 있다. 배포 전에 조건을 확인하고, 안 되면 다른 음성 데이터로 다시 학습한다. 합성 음성(edge-tts, Microsoft 온라인 음성, `haru_voice.train.synth`)으로 만든 학습 데이터도 이용 조건을 함께 확인한다(2026-12-03). 2026-12-04: 하루 실행 경로는 더 이상 이 학습 모델을 쓰지 않는다(sherpa로 바꿈). 학습 방식으로 돌아갈 때만 해당한다.
   - **[추가] 호출어 인식 모델 배포** (2026-12-04): 호출어 감지 모델(`kangkyu/icefall-asr-ko-streaming-zipformer-174m`, Apache-2.0, 약 160MB)은 커밋하지 않고 `python -m haru_voice.fetch_model`로 받는다. 설치 파일에서는 첫 실행 때 이 도구로 받거나 동봉한다. 개인 저장소의 모델이라 사라질 수 있으니 배포 전에 사본을 둘 곳을 정한다.
7. **공개 배포**: 랜딩 페이지, 설치 파일을 올릴 곳, 코드 서명 여부, NVIDIA 라이브러리 재배포 조건 확인. 시작할 때 따로 기획한다.

## Global Constraints

- Windows 11 전용. 셸은 Windows PowerShell 5.1 (`powershell.exe -NoProfile -Command`). WSL 비지원.
- GPU: RTX 4050 Laptop (VRAM 6GB). 음성 모델은 GPU에서, 실패 시 CPU로 내려간다.
- 목소리(TTS) 없음. 결과는 말풍선·카드 글자로만.
- 결과는 지금 보던 창을 바꾸지 않고 보여준다 (오버레이는 포커스를 뺏지 않음: `focusable: false`, `showInactive()`).
- 짧은 결과(한두 문장) = 머리 위 말풍선, 5초 뒤 사라짐. 목록·선택 필요 = 캐릭터 옆 카드.
- 되돌릴 수 없는 일(프로세스 종료 등)은 매번 확인. 처음 실행하는 서버 명령은 프로젝트별로 한 번 확인 후 기억.
- 개발 서버는 창 없이 백그라운드 실행 (`windowsHide: true`). 하루가 프로세스를 소유.
- 사용자 데이터는 `app.getPath('userData')` 아래 `config.json`, `memory.json`, `character.<ext>`.
- 유료 API는 1단계에서 쓰지 않는다.

## Review Focus

1. 녹음이 비었거나 잡음만 있음 → "잘 못 들었어요" 말풍선, 아무것도 실행 안 함. (Task 7 테스트)
2. 규칙에 없는 말 → "아직 모르는 명령이에요" 말풍선 (3단계에서 AI로 대체). (Task 7 테스트)
3. Whisper가 숫자를 한글로 적음("삼천번 포트") → 3000으로 이해. (Task 2 테스트)
4. CUDA 로드 실패 → CPU 모델로 자동 전환하고 계속 동작; Python 프로세스가 죽으면 에러 말풍선 후 재시작. (Task 1, Task 6 테스트)
5. VS Code가 앞에 없고 마지막 프로젝트 기록도 없음 / `dev`·`start` 스크립트 없음 → 무엇이 없는지 말풍선으로 알리고 실행 안 함. (Task 4, Task 5 테스트)

---

## 파일 구조

```
Haru/
  .gitignore                      # node_modules, out, .venv, __pycache__, .superpowers/
  app/                            # Electron (electron-vite)
    src/main/index.ts             # 앱 시작, 창·트레이·단축키·의존성 연결
    src/main/shell.ts             # Exec 타입, runPowerShell, realExec
    src/main/commands/types.ts    # Intent, Presentation, ToolOutcome
    src/main/commands/matcher.ts  # 문장 → Intent (규칙)
    src/main/commands/koreanNumber.ts
    src/main/tools/ports.ts       # 포트 확인, 프로세스 종료
    src/main/tools/apps.ts        # 앱 실행 (별칭 + 시작 메뉴 바로가기)
    src/main/tools/vscode.ts      # VS Code로 열기
    src/main/tools/devServer.ts   # 백그라운드 서버 관리
    src/main/context/projects.ts  # 프로젝트 목록, VS Code 제목 파싱, 대상 결정
    src/main/store/jsonStore.ts   # config/memory 읽고 쓰기
    src/main/voice/voiceClient.ts # Python 프로세스 관리, JSON Lines
    src/main/orchestrator.ts      # 전체 흐름, 확인 대기 상태
    src/main/overlay.ts           # 오버레이 BrowserWindow 생성/위치
    src/preload/index.ts          # window.haru API
    src/renderer/index.html, main.ts, overlay.css, default-character.svg
    tests/...                     # src/main 구조를 그대로 따름
  voice/
    requirements.txt
    haru_voice/__main__.py        # python -m haru_voice
    haru_voice/server.py          # JSON Lines 루프
    haru_voice/recorder.py        # 마이크 녹음 (침묵 감지로 종료)
    haru_voice/transcriber.py     # faster-whisper 래퍼
    tests/test_server.py, tests/test_recorder.py
```

---

### Task 1: Python 음성 서비스

**Files:**
- Create: `Haru/.gitignore`, `voice/requirements.txt`, `voice/haru_voice/__init__.py`, `__main__.py`, `server.py`, `recorder.py`, `transcriber.py`
- Test: `voice/tests/test_server.py`, `voice/tests/test_recorder.py`

**Interfaces:**
- Produces (프로토콜, JSON 한 줄에 객체 하나, UTF-8):
  - 입력: `{"cmd":"listen"}`, `{"cmd":"shutdown"}`
  - 출력: `{"type":"ready","device":"cuda"|"cpu"}`, `{"type":"listening"}`, `{"type":"transcript","text":str}`, `{"type":"error","message":str}`
- `run_server(stdin: TextIO, stdout: TextIO, recorder: Recorder, transcriber: Transcriber) -> None`
- `class Recorder: record() -> numpy.ndarray` (16kHz mono float32)
- `class Transcriber: transcribe(audio: numpy.ndarray) -> str`, `device: str`
- `load_transcriber(model: str = "large-v3-turbo") -> Transcriber`
- `is_speech_finished(rms_history: list[float], threshold: float, silence_frames: int) -> bool`

- [ ] **Step 1: 저장소 초기화**

Run: `cd Haru; git init; python -m venv voice/.venv; voice/.venv/Scripts/pip install faster-whisper sounddevice numpy pytest nvidia-cublas-cu12 nvidia-cudnn-cu12`
Expected: 설치 성공. `requirements.txt`에 같은 목록 기록. `.gitignore`에 `node_modules/ out/ .venv/ __pycache__/ .superpowers/`.

- [ ] **Step 2: 실패하는 테스트 작성**

```python
def test_listen_emits_listening_then_transcript():
    stdin = io.StringIO('{"cmd":"listen"}\n{"cmd":"shutdown"}\n')
    stdout = io.StringIO()
    run_server(stdin, stdout, FakeRecorder(np.ones(16000, "float32")), FakeTranscriber("서버 켜줘", device="cuda"))
    lines = [json.loads(l) for l in stdout.getvalue().splitlines()]
    assert lines == [{"type":"ready","device":"cuda"}, {"type":"listening"}, {"type":"transcript","text":"서버 켜줘"}]

def test_transcriber_exception_becomes_error_line_and_server_continues():
    # transcribe가 RuntimeError("boom") → {"type":"error","message":"boom"}, 다음 listen도 처리됨

def test_unknown_cmd_emits_error():
    # {"cmd":"dance"} → {"type":"error","message":"unknown cmd: dance"}

def test_speech_finished_after_silence():
    assert is_speech_finished([0.2]*10 + [0.001]*25, threshold=0.01, silence_frames=25) is True
    assert is_speech_finished([0.001]*40, threshold=0.01, silence_frames=25) is False  # 말이 시작된 적 없음
    assert is_speech_finished([0.2]*10 + [0.001]*5, threshold=0.01, silence_frames=25) is False
```

- [ ] **Step 3: 실패 확인** — Run: `voice/.venv/Scripts/python -m pytest voice/tests -v` → FAIL (import error)

- [ ] **Step 4: 구현**
  - `run_server`: 시작 시 `ready` 출력, 줄마다 파싱, 출력 후 매번 `flush()`.
  - `Recorder.record()`: sounddevice 16kHz mono, 30ms 프레임, RMS 기록 → `is_speech_finished(threshold=0.01, silence_frames=25)`(약 0.75초 침묵) 또는 최대 10초에 종료. 말이 3초 안에 시작 안 되면 빈 배열 반환.
  - `load_transcriber`: `WhisperModel(model, device="cuda", compute_type="int8_float16")` 시도, 예외 시 `WhisperModel("small", device="cpu", compute_type="int8")`로 대체하고 `device="cpu"`.
  - `transcribe`: 빈 배열이면 `""`. `language="ko"`, `vad_filter=True`, `beam_size=1`, 세그먼트 텍스트를 이어 붙이고 strip.
  - `__main__.py`: stdin/stdout을 UTF-8로 재설정(`sys.stdin.reconfigure(encoding="utf-8")`) 후 실제 Recorder/Transcriber로 `run_server`.

- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS

- [ ] **Step 6: 실제 마이크 수동 확인** — Run: `cd voice; .venv/Scripts/python -m haru_voice` 후 `{"cmd":"listen"}` 입력하고 "서버 켜줘"라고 말함 → `transcript`에 비슷한 문장, `ready`의 device가 `cuda`.

- [ ] **Step 7: Commit** — `git add .gitignore voice && git commit -m "feat(voice): JSON Lines speech service with faster-whisper"`

---

### Task 2: Electron 뼈대 + 명령 매처

**Files:**
- Create: `app/` (electron-vite vanilla-ts 템플릿), `src/main/commands/types.ts`, `matcher.ts`, `koreanNumber.ts`
- Test: `app/tests/commands/matcher.test.ts`, `koreanNumber.test.ts`

**Interfaces:**
- Produces (`types.ts`):
```ts
export type Intent =
  | { kind: 'launchApp'; app: string }
  | { kind: 'checkPort'; port: number }
  | { kind: 'killPort'; port: number }
  | { kind: 'openProject'; project?: string }
  | { kind: 'startServer'; project?: string }
  | { kind: 'stopServer'; project?: string }
  | { kind: 'restartServer'; project?: string }
  | { kind: 'showLogs'; project?: string }
  | { kind: 'confirm'; yes: boolean };
export type CardRow = { label: string; value: string };
export type Presentation =
  | { kind: 'bubble'; text: string }
  | { kind: 'card'; title: string; rows: CardRow[]; actions?: { id: 'yes' | 'no'; label: string }[] };
export type PendingAction = { prompt: Presentation; run: () => Promise<Presentation> };
export type ToolOutcome = { present: Presentation } | { confirm: PendingAction };
```
- `matchIntent(text: string): Intent | null`
- `parseKoreanNumber(s: string): number | null`

- [ ] **Step 1: 뼈대 생성** — Run: `cd Haru; npm create @quick-start/electron@latest app -- --template vanilla-ts; cd app; npm i; npm i -D vitest; npm i get-windows` 그리고 `package.json`에 `"test": "vitest run"`. Expected: `npm run dev`로 기본 창이 뜸.

- [ ] **Step 2: 실패하는 테스트 작성**

```ts
test.each([
  ['디스코드 켜줘', { kind: 'launchApp', app: '디스코드' }],
  ['크롬 실행해줘.', { kind: 'launchApp', app: '크롬' }],
  ['3000번 포트 쓰고 있어?', { kind: 'checkPort', port: 3000 }],
  ['삼천번 포트 확인해줘', { kind: 'checkPort', port: 3000 }],
  ['포트 5173 확인', { kind: 'checkPort', port: 5173 }],
  ['3000번 포트 꺼줘', { kind: 'killPort', port: 3000 }],
  ['path mix 프로젝트 열어줘', { kind: 'openProject', project: 'path mix' }],
  ['프로젝트 열어줘', { kind: 'openProject' }],
  ['서버 켜줘', { kind: 'startServer' }],
  ['북담 서버 켜줘', { kind: 'startServer', project: '북담' }],
  ['서버 꺼줘', { kind: 'stopServer' }],
  ['서버 다시 켜줘', { kind: 'restartServer' }],
  ['서버 재시작해줘', { kind: 'restartServer' }],
  ['로그 보여줘', { kind: 'showLogs' }],
  ['응', { kind: 'confirm', yes: true }],
  ['어 그래', { kind: 'confirm', yes: true }],
  ['아니', { kind: 'confirm', yes: false }],
  ['취소해', { kind: 'confirm', yes: false }],
])('%s', (text, intent) => expect(matchIntent(text)).toEqual(intent));

test('unknown sentence → null', () => expect(matchIntent('오늘 날씨 어때')).toBeNull());
test('empty → null', () => expect(matchIntent('  ')).toBeNull());

test.each([['삼천', 3000], ['팔천팔십', 8080], ['오천백칠십삼', 5173], ['3000', 3000], ['포트', null]])
  ('%s', (s, n) => expect(parseKoreanNumber(s)).toBe(n));
```

- [ ] **Step 3: 실패 확인** — Run: `npm test` → FAIL

- [ ] **Step 4: 구현** — 정규화(앞뒤 공백, 끝의 `.?!` 제거, 연속 공백 하나로) 후 규칙을 순서대로 검사: confirm(문장 전체가 예/아니 표현) → 포트(`(\S+)\s*번?\s*포트` 또는 `포트\s*(\S+)` + 꺼/종료/죽 → killPort, 아니면 checkPort) → 서버(다시 켜/재시작 → restart, 꺼/종료 → stop, 켜/실행/시작 → start; `서버` 앞의 말 = project) → 로그 → `(.+?)\s*프로젝트\s*열어` / `프로젝트 열어` → `(.+?)\s*(켜|실행)` = launchApp. 숫자는 `parseKoreanNumber`(아라비아 숫자 또는 일~구/십/백/천/만 조합).

- [ ] **Step 5: 통과 확인** — `npm test` → PASS

- [ ] **Step 6: Commit** — `git add app && git commit -m "feat(app): electron scaffold and rule-based Korean intent matcher"`

---

### Task 3: 셸 래퍼, 포트 도구, 앱 실행 도구

**Files:**
- Create: `src/main/shell.ts`, `src/main/tools/ports.ts`, `src/main/tools/apps.ts`
- Test: `tests/tools/ports.test.ts`, `tests/tools/apps.test.ts`

**Interfaces:**
- Produces:
```ts
export type ExecResult = { stdout: string; stderr: string; code: number };
export type Exec = (file: string, args: string[], opts?: { cwd?: string }) => Promise<ExecResult>;
export const realExec: Exec;                                   // child_process.execFile, windowsHide
export function runPowerShell(exec: Exec, script: string): Promise<ExecResult>; // powershell.exe -NoProfile -NonInteractive -Command
export type PortOwner = { pid: number; name: string };
export function findPortOwner(exec: Exec, port: number): Promise<PortOwner | null>;
export function killProcessTree(exec: Exec, pid: number): Promise<void>;     // taskkill /PID n /T /F
export function checkPortTool(exec: Exec, port: number): Promise<ToolOutcome>;
export function killPortTool(exec: Exec, port: number): Promise<ToolOutcome>;
export const APP_ALIASES: Record<string, string>; // 디스코드→Discord, 크롬→Google Chrome, 스팀→Steam, 스포티파이→Spotify, 브이에스코드→Visual Studio Code
export function findShortcut(name: string, dirs: string[]): Promise<string | null>;
export function launchAppTool(exec: Exec, app: string, dirs: string[]): Promise<ToolOutcome>;
```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('findPortOwner parses PowerShell JSON', async () => {
  const exec = fakeExec({ stdout: '{"Id":18244,"ProcessName":"node"}', stderr: '', code: 0 });
  expect(await findPortOwner(exec, 3000)).toEqual({ pid: 18244, name: 'node' });
});
test('findPortOwner empty output → null', async () => { /* stdout '' → null */ });
test('checkPortTool in use → bubble "3000번 포트는 node가 쓰고 있어요 (PID 18244)"');
test('checkPortTool free → bubble "3000번 포트는 비어 있어요"');
test('killPortTool returns confirm with card title "3000번 포트 프로세스 종료" and yes/no actions; run() calls taskkill /PID 18244 /T /F and returns bubble "종료했어요"');
test('killPortTool free port → bubble "3000번 포트는 비어 있어요" (no confirm)');
test('findShortcut matches alias case-insensitively in temp dir', async () => {
  // tmp/Discord.lnk 생성 → findShortcut('디스코드', [tmp]) === path.join(tmp,'Discord.lnk')
});
test('launchAppTool unknown app → bubble "\'뭔앱\' 바로가기를 못 찾았어요"');
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL

- [ ] **Step 3: 구현** — 포트 스크립트: `Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { Get-Process -Id $_.OwningProcess | Select-Object Id,ProcessName } | ConvertTo-Json -Compress`. 바로가기 폴더 기본값: `%ProgramData%\Microsoft\Windows\Start Menu\Programs`, `%AppData%\Microsoft\Windows\Start Menu\Programs` (재귀, `.lnk`, 파일명에 별칭 또는 원래 이름 포함). 실행은 `runPowerShell(exec, "Start-Process -FilePath '<lnk>'")`. 성공 시 bubble "디스코드 켰어요".

- [ ] **Step 4: 통과 확인** — `npm test` → PASS

- [ ] **Step 5: Commit** — `git commit -am "feat(tools): port check/kill and app launcher"` (새 파일은 `git add app/src app/tests` 먼저)

---

### Task 4: 저장소, 프로젝트 판단, VS Code 열기

**Files:**
- Create: `src/main/store/jsonStore.ts`, `src/main/context/projects.ts`, `src/main/tools/vscode.ts`
- Test: `tests/store/jsonStore.test.ts`, `tests/context/projects.test.ts`, `tests/tools/vscode.test.ts`

**Interfaces:**
- Produces:
```ts
export type Config = { hotkey: string; projectRoots: string[]; characterImage: string | null; shortcutDirs: string[] };
export const DEFAULT_CONFIG: (home: string) => Config; // hotkey 'F8', projectRoots [home/Desktop]
export type Memory = { lastProject: string | null; approvedCommands: Record<string, string[]> }; // projectPath → 승인된 명령들
export class JsonStore<T> { constructor(file: string, defaults: T); get(): T; update(fn: (t: T) => void): void } // 파일 없거나 깨지면 defaults, update는 즉시 저장
export type Project = { name: string; path: string };
export function listProjects(roots: string[]): Project[];   // roots 바로 아래 폴더 중 package.json 또는 .git 있는 것
export function projectFromVSCodeTitle(title: string): string | null; // "a.ts - Path Mix - Visual Studio Code" → "Path Mix"
export function normalizeName(s: string): string;           // 소문자, 공백·-·_ 제거
export type ForegroundInfo = { title: string; processName: string } | null;
export type Resolution = { project: Project } | { error: string };
export function resolveProject(spoken: string | undefined, fg: ForegroundInfo, lastProject: string | null, projects: Project[]): Resolution;
export function openProjectTool(exec: Exec, project: Project): Promise<ToolOutcome>; // code "<path>"
```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('projectFromVSCodeTitle', () => {
  expect(projectFromVSCodeTitle('index.ts - Path Mix - Visual Studio Code')).toBe('Path Mix');
  expect(projectFromVSCodeTitle('● index.ts - bookdam - Visual Studio Code')).toBe('bookdam');
  expect(projectFromVSCodeTitle('Path Mix - Visual Studio Code')).toBe('Path Mix');
  expect(projectFromVSCodeTitle('YouTube - Chrome')).toBeNull();
});
const P = [{ name: 'Path Mix', path: 'C:/d/Path Mix' }, { name: 'bookdam', path: 'C:/d/bookdam' }];
test('spoken name wins', () => expect(resolveProject('pathmix', vscodeFg('bookdam'), null, P)).toEqual({ project: P[0] }));
test('foreground VS Code used when no name', () => expect(resolveProject(undefined, vscodeFg('bookdam'), 'C:/d/Path Mix', P)).toEqual({ project: P[1] }));
test('falls back to lastProject when VS Code not in front', () => expect(resolveProject(undefined, chromeFg, 'C:/d/Path Mix', P)).toEqual({ project: P[0] }));
test('nothing known → error "어느 프로젝트인지 모르겠어요. 프로젝트 이름을 말해 주세요"');
test('unknown spoken name → error "\'zzz\' 프로젝트를 못 찾았어요"');
test('JsonStore returns defaults for missing/corrupt file and persists update');
test('listProjects finds folders with package.json or .git only (temp dir)');
test('openProjectTool calls code with path and returns bubble "Path Mix 열었어요"');
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL
- [ ] **Step 3: 구현** — `code`는 `exec('cmd.exe', ['/c', 'code', path])`로 호출(`code.cmd` 대응). 이름 매칭은 `normalizeName` 완전 일치 우선, 없으면 포함 관계.
- [ ] **Step 4: 통과 확인** — `npm test` → PASS
- [ ] **Step 5: Commit** — `git add app && git commit -m "feat(context): config/memory store, project resolution, open in VS Code"`

---

### Task 5: 백그라운드 개발 서버 관리

**Files:**
- Create: `src/main/tools/devServer.ts`
- Test: `tests/tools/devServer.test.ts`

**Interfaces:**
- Consumes: `Exec`, `killProcessTree`, `Project`, `JsonStore<Memory>`, `ToolOutcome`
- Produces:
```ts
export function findDevCommand(pkgJson: unknown): string | null; // scripts.dev → 'npm run dev', 없으면 scripts.start → 'npm run start'
export function extractUrl(line: string): string | null;         // http://localhost:5173/ 등 첫 URL
export type Spawner = (cmd: string, cwd: string) => ChildLike;  // 실제는 spawn('powershell.exe',['-NoProfile','-Command',cmd],{cwd,windowsHide:true})
export type ChildLike = { pid: number; onLine(cb: (l: string) => void): void; onExit(cb: (code: number | null) => void): void };
export class DevServerManager {
  constructor(spawn: Spawner, exec: Exec, memory: JsonStore<Memory>, notify: (p: Presentation) => void, readPkg: (dir: string) => unknown);
  start(project: Project): Promise<ToolOutcome>;
  stop(project: Project): Promise<ToolOutcome>;
  restart(project: Project): Promise<ToolOutcome>;
  logs(project: Project, n?: number): ToolOutcome;               // 기본 20줄, 링버퍼 500줄
}
```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('findDevCommand', () => {
  expect(findDevCommand({ scripts: { dev: 'vite' } })).toBe('npm run dev');
  expect(findDevCommand({ scripts: { start: 'node .' } })).toBe('npm run start');
  expect(findDevCommand({})).toBeNull();
});
test('first start asks confirm "Path Mix에서 npm run dev 실행할까요?"; after yes, command is remembered in memory.approvedCommands');
test('second start of approved command spawns immediately and returns bubble "Path Mix 서버 켜는 중이에요"');
test('URL in output → notify bubble "Path Mix 서버가 http://localhost:5173/ 에서 켜졌어요"');
test('nonzero exit → notify bubble "Path Mix 서버가 꺼졌어요 (코드 1). 로그 보여줘 라고 하면 볼 수 있어요"');
test('start when already running → bubble "Path Mix 서버는 이미 켜져 있어요"');
test('no dev/start script → bubble "Path Mix에는 dev나 start 스크립트가 없어요"');
test('stop kills process tree and returns bubble "Path Mix 서버 껐어요"; stop when not running → "켜진 서버가 없어요"');
test('logs returns card titled "Path Mix 로그" with last n lines as rows');
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL
- [ ] **Step 3: 구현** — 프로젝트 path를 키로 실행 중 프로세스 맵 유지. stop은 `killProcessTree`(사용자가 하루에게 끄라고 명시했으므로 확인 없음). 의도적 stop은 종료 알림을 띄우지 않음.
- [ ] **Step 4: 통과 확인** — `npm test` → PASS
- [ ] **Step 5: Commit** — `git add app && git commit -m "feat(tools): background dev server manager with remembered approvals"`

---

### Task 6: 음성 클라이언트 (Electron ↔ Python)

**Files:**
- Create: `src/main/voice/voiceClient.ts`
- Test: `tests/voice/voiceClient.test.ts`

**Interfaces:**
- Consumes: Task 1 프로토콜
- Produces:
```ts
export type VoiceEvent = { type: 'ready'; device: string } | { type: 'listening' } | { type: 'transcript'; text: string } | { type: 'error'; message: string } | { type: 'crashed' };
export type ProcLike = { write(line: string): void; onLine(cb: (l: string) => void): void; onExit(cb: (code: number | null) => void): void; kill(): void };
export class VoiceClient {
  constructor(start: () => ProcLike, onEvent: (e: VoiceEvent) => void);
  listen(): void;        // ready 전이면 무시하고 false 상태 유지
  get isReady(): boolean;
  dispose(): void;       // shutdown 보내고 kill
}
```
실제 `start`: `spawn('voice/.venv/Scripts/python.exe', ['-m','haru_voice'], { cwd: <Haru>/voice, env: {...process.env, PYTHONIOENCODING:'utf-8'} })`, 줄 단위 분리는 `readline`.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('parses JSON lines and forwards events');
test('listen writes {"cmd":"listen"} only after ready');
test('malformed line is ignored, not thrown');
test('unexpected exit → emits {type:"crashed"} and restarts once via start(); second crash within 60s does not restart');
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `npm test` → PASS
- [ ] **Step 5: Commit** — `git add app && git commit -m "feat(voice): electron voice client with crash restart"`

---

### Task 7: 오케스트레이터 (흐름과 확인 대기)

**Files:**
- Create: `src/main/orchestrator.ts`
- Test: `tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 2~5의 함수들
- Produces:
```ts
export type HaruState = 'idle' | 'listening' | 'working';
export type Deps = {
  match: (t: string) => Intent | null;
  launchApp: (app: string) => Promise<ToolOutcome>;
  checkPort: (p: number) => Promise<ToolOutcome>;
  killPort: (p: number) => Promise<ToolOutcome>;
  resolveProject: (spoken?: string) => Promise<Resolution>;
  openProject: (p: Project) => Promise<ToolOutcome>;
  servers: Pick<DevServerManager, 'start' | 'stop' | 'restart' | 'logs'>;
  rememberProject: (p: Project) => void;   // memory.lastProject 갱신
  present: (p: Presentation) => void;
  setState: (s: HaruState) => void;
};
export class Orchestrator {
  constructor(deps: Deps);
  handleTranscript(text: string): Promise<void>;
  handleAction(id: 'yes' | 'no'): Promise<void>;  // 카드 버튼
}
```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('empty transcript → bubble "잘 못 들었어요", no tool called');
test('unmatched → bubble "아직 모르는 명령이에요: 오늘 날씨 어때"');
test('confirm outcome presents prompt card; "응" runs it and presents result');
test('card button "yes" works the same as saying 응');
test('"아니" cancels → bubble "취소했어요"');
test('confirm intent with nothing pending → bubble "확인할 게 없어요"');
test('new command while confirm pending cancels the pending one and runs the new command');
test('project intents call resolveProject(spoken) and on {error} present bubble with that error');
test('successful project intents call rememberProject');
test('state goes working → idle around tool execution; tool throwing → bubble "문제가 생겼어요: <message>" and state idle');
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `npm test` → PASS
- [ ] **Step 5: Commit** — `git add app && git commit -m "feat: orchestrator with confirmation flow"`

---

### Task 8: 오버레이 UI, 트레이, 단축키, 연결

**Files:**
- Create: `src/main/overlay.ts`, `src/renderer/default-character.svg`, `src/renderer/overlay.css`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/main.ts`
- Test: `tests/overlay.test.ts`

**Interfaces:**
- Consumes: 전부
- Produces:
```ts
export function overlayBounds(workArea: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: 380; height: 440 }; // 작업 영역 오른쪽 아래, 여백 12px
// preload: window.haru = { onPresent(cb), onState(cb), onCharacter(cb: (url: string) => void), action(id: 'yes'|'no'), setInteractive(on: boolean) }
```
IPC 채널: `haru:present`, `haru:state`, `haru:character`, `haru:action`, `haru:interactive`.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('overlayBounds bottom-right with 12px margin', () => {
  expect(overlayBounds({ x: 0, y: 0, width: 1920, height: 1032 })).toEqual({ x: 1528, y: 580, width: 380, height: 440 });
});
```

- [ ] **Step 2: 실패 확인 후 `overlayBounds` 구현, 통과 확인** — `npm test`

- [ ] **Step 3: 오버레이 창** — `BrowserWindow({ transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, hasShadow: false })`, `setAlwaysOnTop(true, 'floating')`, `setIgnoreMouseEvents(true, { forward: true })`, `showInactive()`. 렌더러는 캐릭터·카드 위에 마우스가 올라가면 `setInteractive(true)`, 벗어나면 `false`.

- [ ] **Step 4: 렌더러** — 캐릭터 이미지(기본은 `default-character.svg`, 디자인 문서 시안의 분홍 얼굴 자리표시 그림), 상태 클래스 `idle`/`listening`(테두리 빛남)/`working`(통통 튀는 애니메이션). bubble은 머리 위, 5초 뒤 사라짐. card는 캐릭터 왼쪽, actions가 있으면 버튼("예"/"아니오"), 없으면 10초 뒤 또는 클릭 시 닫힘. 새 present가 오면 이전 것을 교체.

- [ ] **Step 5: `index.ts` 연결** — 시작 시 `JsonStore`로 config/memory 로드 → VoiceClient 시작 → `globalShortcut.register(config.hotkey)` 누르면 `voice.listen()` + state `listening` → transcript를 `Orchestrator.handleTranscript`로. `ready` 전에 단축키를 누르면 bubble "준비 중이에요". VoiceEvent `crashed` → bubble "음성 인식이 멈춰서 다시 켜는 중이에요". 트레이 메뉴: "캐릭터 이미지 바꾸기"(png/gif/webp 선택 → userData/character.<ext>로 복사 → config 저장 → `haru:character`), "종료". 앞에 있는 창은 `get-windows`의 `activeWindow()`로 `{title, processName}`.

- [ ] **Step 6: 수동 E2E 확인** — Run: `cd app; npm run dev`. 확인 목록:
  - 오른쪽 아래에 캐릭터가 뜨고, 다른 창을 클릭해도 포커스를 뺏지 않는다.
  - 단축키 → 테두리 빛남 → "3000번 포트 쓰고 있어?" → 말풍선.
  - VS Code에 프로젝트를 띄워 둔 상태에서 "서버 켜줘" → 확인 카드 → "응" → 말풍선에 localhost URL. 다시 "서버 꺼줘" → "껐어요". 다시 "서버 켜줘" → 확인 없이 실행.
  - "로그 보여줘" → 카드.
  - "디스코드 켜줘" → 디스코드 실행.
  - 트레이에서 캐릭터 이미지를 바꾸면 즉시 반영되고, 앱을 다시 켜도 유지된다.

- [ ] **Step 7: Commit** — `git add app && git commit -m "feat: overlay pet UI, tray, hotkey, end-to-end wiring"`
