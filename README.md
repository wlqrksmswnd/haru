# 하루 (Haru)

Windows 11 화면 구석에 사는 캐릭터형 음성 비서다. 단축키(F8)를 누르거나 "하루야"라고 부른 뒤 한국어로 말하면 PC 일을 처리하고, 결과를 캐릭터의 말풍선·카드·로그 패널로 보여 준다. 목소리 답(TTS)은 없다.

처음에는 개발 잡일 비서로 시작했고, 지금은 PC 전체를 말로 다루는 범용 비서로 넓히는 중이다(개발 일도 잘하는).

> 지금은 개발자 본인 PC에서 쓰는 단계다. 설치 파일과 공개 배포는 로드맵 6·7단계에 있다.

## 할 수 있는 일

| 분야 | 예 |
|---|---|
| 앱·창 | "디스코드 켜줘", "크롬 왼쪽, VS Code 오른쪽", "코드는 큰 화면에" |
| 개발 | "블로그 프로젝트 열어줘", "서버 켜줘"·"서버 로그", "3000번 포트 누가 써?", "테스트 돌려줘", Claude Code 작업 끝 알림 |
| 즉시 명령 | 웹사이트 열기, 계산("16 곱하기 5"), 볼륨·미디어 키, "복사한 거 영어로 바꿔줘", Docker 컨테이너 보기·켜기·끄기 |
| 파일 | 이름·내용으로 찾기(Windows Search), 폴더·최근 파일 열기 |
| 지켜보기·루틴 | "10분 뒤에 알려줘", "다운로드 끝나면 알려줘", "평일 8시마다 일정 요약해줘" |
| Google | Gmail 새 메일·인증번호 알림, 캘린더 일정 저장·옮기기·알림, Tasks |
| 화면 보기 | "이거 뭐야?", "나이트 라이트 어디서 켜?"(화면 위에 위치 짚기) |
| 앱 안 조작 | 버튼 누르기(UI Automation), 지금 앱에 글 입력, 카카오톡·Discord 방에 입력까지(**보내기는 사용자가**), 받아쓰기 |
| 연동 | MCP 서버·웹 API 직접 추가, Spotify("아이유 좋은 날 틀어줘") |
| 맡기는 일 | "바탕 화면 스크린샷들 날짜별 폴더로 정리해줘" → Claude Code가 백그라운드에서 하고 결과 카드 |
| 게임 모드 | 게임을 감지하면 음성·AI를 끄고 GPU에서 모델을 내림(캐릭터는 남음) |

## 어떻게 알아듣나

**쓸수록 AI 없이 빨라지고 싸진다.** 말 하나는 이 순서로 해석한다.

1. **규칙** (`commands/matcher.ts`) — 자주 하는 말은 AI 없이 바로.
2. **배운 표현** — 전에 AI가 풀어 준 말을 기억해 두고 다음부터는 AI 없이.
3. **AI** (`ai/claudeInterpreter.ts`) — 평소 Claude Haiku, 모르거나 고쳐 말하면 Sonnet. 하루의 도구 중 하나를 고른다. 확실하지 않으면 후보 카드를 띄운다.
4. **맡기는 일** — 정해진 도구로 안 되는 열린 일은 `claude -p`(사용자의 Claude 요금제)에 넘긴다.

**안전.** 지우기·보내기·결제·파일 바꾸기·시스템 명령은 확인 카드로 먼저 묻고, 포맷·종료 같은 명령은 항상 막는다. 지우기는 휴지통으로만 한다. 실행한 명령은 `%APPDATA%\Haru\actions.jsonl`에 남는다(트레이 "실행 기록 열기").

**개인정보.** 메일·일정·파일 내용·화면 사진·클립보드는 AI 해석기나 실행 기록에 넣지 않는다. 화면 사진은 저장하지 않는다. 키·토큰은 DPAPI로 암호화해 `%APPDATA%\Haru`에만 둔다.

## 구조

```
Haru/
├─ app/     Electron 앱 (TypeScript): 판단·실행·표시
│  ├─ src/main/      오케스트레이터, 명령 해석, 도구, 안전, 연동
│  ├─ src/renderer/  캐릭터 오버레이 (말풍선·카드·로그)
│  ├─ tests/         vitest 단위 테스트 (실제 PowerShell을 부르지 않음)
│  └─ eval/          AI 해석 평가 세트 (실제 API 키로)
├─ voice/   Python 자식 프로세스: 녹음, 받아쓰기(faster-whisper), 호출어(sherpa-onnx)
└─ docs/    로드맵, 설계, 계획, 구조 문서
```

두 프로세스는 stdin/stdout JSON Lines로 통신한다. 명령 흐름은 `transcript → matcher → orchestrator → tools/* → ToolOutcome → 오버레이`다. 기능별 자세한 구조는 [docs/architecture/README.md](docs/architecture/README.md)에 있다.

## 준비

필요한 것:
- Windows 11 (WSL 비지원). 셸 호출은 Windows PowerShell 5.1을 쓴다.
- Node.js, Python 3 (가상환경 `voice/.venv`)
- NVIDIA GPU가 있으면 음성 모델을 GPU로 돌린다(없거나 실패하면 CPU).
- AI 해석: `ANTHROPIC_API_KEY` 환경 변수. 없으면 규칙·배운 표현으로 처리되는 말만 알아듣는다.
- 맡기는 일: Claude Code(`claude`)가 설치·로그인돼 있어야 한다. 없으면 이 기능만 꺼진다.

### 1. 음성

```powershell
cd voice
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m haru_voice.fetch_model
```

마지막 줄은 호출어 모델(약 160MB, `voice/models/ko-zipformer`)을 받는다. 없으면 호출어 없이 단축키로만 듣는다.

### 2. 앱

```powershell
cd app
npm install
npm run dev
```

앱이 `voice/.venv/Scripts/python.exe -m haru_voice`를 직접 띄운다. 음성 폴더를 옮겼으면 `HARU_VOICE_DIR` 환경 변수로 알려 준다.

### 3. 선택 연결

- Google(Gmail·캘린더·Tasks): [docs/google-setup.md](docs/google-setup.md)
- Spotify: [docs/spotify-setup.md](docs/spotify-setup.md)
- MCP 서버·웹 API: `config.json`의 `integrations` ([docs/architecture/integrations.md](docs/architecture/integrations.md))

## 쓰기

- **F8**: 듣기. 누르고 말하면 된다.
- **"하루야, …"**: 상시 듣기(호출어). 트레이 "호출어 듣기"로 켜고 끈다.
- 확인·선택 카드가 뜨면 6초 동안 호출어 없이 "응"·"아니"·"2번"으로 답할 수 있다.
- 캐릭터 우클릭·트레이 메뉴: 게임 모드, 숨기기, 크기, 불투명도, 재시작, 종료.
- 트레이에만 있는 것: 캐릭터 이미지 바꾸기, Claude Code 알림, Google·Spotify 연결, 연동 상태, 실행 기록 열기.

설정은 `%APPDATA%\Haru\config.json`(사용자 설정), 하루가 쌓는 것(별명, 배운 표현, 기억)은 `memory.json`에 있다. 설정 창은 로드맵 5단계에서 만든다.

## 개발

`app/`에서:

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npx electron-vite build
```

```powershell
npm run eval
```

`npm run eval`은 실제 API 키로 AI 해석 평가 세트를 돌린다(한 번에 몇 센트). 결과는 `app/eval/results/`에 남는다. AI 해석을 바꾸면 `app/eval/cases.ts`에 문장을 더하고 기준 점수와 비교한다. `npm run lint`는 줄바꿈 경고가 많아 통과 기준으로 쓰지 않는다.

`voice/`에서:

```powershell
.venv\Scripts\python -m pytest tests -q
```

작업 규칙(계획을 먼저 쓰기, 미룬 일 적는 곳, 커밋 형식)은 [CLAUDE.md](CLAUDE.md)에 있다.

## 로드맵

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 핵심 루프: 단축키, 음성 인식, 규칙 명령, 개발 서버, 확인 흐름, 오버레이 | 완료 |
| 2 | 호출어 "하루야" | 완료 (오작동 장시간 시험 남음) |
| 3 | AI 해석, 웹 검색, 별명·배운 표현, 개발 흐름, Google | 완료 |
| 3.5 | 범용 비서: 안전, 즉시 명령, 파일, 지켜보기·루틴, 맡기는 일, 화면 보기, 앱 안 조작, 연동 | 1~8번 완료 |
| 3.6 | 뇌와 기억: Hermes Agent(대화·여러 단계 일) + Honcho(장기 기억) | 시험(spike) 중 |
| 4 | 게임 모드, 캐릭터 우클릭 메뉴 | 완료 |
| 5 | 설정 창 | 예정 |
| 6 | 설치 파일 | 예정 |
| 7 | 공개 배포 | 예정 |

전체 로드맵과 남은 일은 [docs/roadmap.md](docs/roadmap.md), 설계는 [docs/superpowers/specs/](docs/superpowers/specs/), 단계별 진행 기록은 [docs/architecture/history.md](docs/architecture/history.md)에 있다.
