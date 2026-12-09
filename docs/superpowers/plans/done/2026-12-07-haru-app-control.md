# 앱 안 조작 (3.5단계 7번) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "답장: 좋아, 7시에 봐"(지금 창에 입력만), "하루야, 받아써줘"(길게 듣고 다듬어 입력), "스포티파이에서 셔플 켜"(UI Automation으로 누르기, 마우스 안 움직임), "디스코드로 민수한테 10분 늦는다고 보내줘"(방 열고 입력까지, 보내기는 사용자)를 처리한다.

**Architecture:** 듣기를 시작한 순간의 앞 창을 `listenTarget`으로 붙잡고, 상주 PowerShell 도우미(`tools/desktopHost.ts`·`desktopNative.ts`)에 `front`·`focusInfo`·`typeText`·`chord`·`uiaList`·`uiaPress` 요청을 더한다. 규칙(`commands/appInputParse.ts`)과 AI 묶음 `ui`가 새 Intent 넷을 만들고, `tools/typing.ts`(넣기 전 검사), `tools/uiControl.ts`(이름 맞추기·버튼 안전), `tools/chat.ts`(카카오톡·Discord 흐름, `tools/appProfiles.ts` 앱별 표)가 실행한다. 받아쓰기는 음성 프로세스의 새 듣기 방식(`listen{dictation:true}`, 최대 60초·쉼 2초)과 `ai/polish.ts`의 다듬기.

**Tech Stack:** Electron 44, TypeScript, PowerShell 5.1 + C#(`Add-Type`, `SendInput`, `System.Windows.Automation` = UIAutomationClient/UIAutomationTypes), Python(`voice/haru_voice/recorder.py`), `@anthropic-ai/sdk`, vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-12-07-haru-app-control-design.md` (큰 틀 `specs/2026-12-06-haru-general-assistant-design.md`)

## Global Constraints

- **보내지 않는다.** 넣는 글의 `\r`·`\n`은 빈칸으로 바꾸고(`cleanForTyping`), 도우미 `typeText`는 줄바꿈이 든 글을 `newline` 오류로 거절한다. `typeText`는 Enter를 보내지 않는다. `chord`의 `enter`는 `tools/chat.ts`의 찾기 칸 확인을 통과했을 때만 부른다.
- **"보내기"·"결제" 이름 버튼은 안전 모드와 상관없이 막는다**(`BLOCK_BUTTON` = 보내기·보내·전송·게시·send·post·submit order·결제·구매·주문·pay·buy·checkout·purchase). 지우기·삭제·제거·제출·delete·remove·submit은 `askOrRun('delete'|'pressButton', …)`. 카카오톡·Discord 창에서는 버튼 누르기 자체를 하지 않는다("카톡·디스코드 버튼은 직접 눌러 주세요").
- 넣는 창 = `listenTarget`(F8 누를 때·`wake` 이벤트 때 도우미 `front`로 잡은 창). 넣기 직전 앞 창이 다르면: 하루 자신이면 `show front`로 되돌리고 넣음, 다른 창이면 넣지 않고 카드.
- 넣지 않는 곳과 문구(정확히): 창 없음·하루·바탕 화면(`Progman`·`WorkerW`)·작업 표시줄(`Shell_TrayWnd`) `입력할 창이 없어요`, 비밀번호 칸 `비밀번호 칸에는 넣지 않아요`, 입력칸이 아님 `입력칸이 아닌 것 같아요`, 관리자 권한 창 `관리자 권한 창이라 넣을 수 없어요`, 창이 바뀜 `창이 바뀌어서 넣지 않았어요`(글 + 복사 버튼).
- 받아쓰기: `"받아쓰는 중이에요. 말을 멈추면 넣어요"`, 말 시작 6초(`FOLLOWUP_START_SECONDS`), 최대 60초(`DICTATION_MAX_SECONDS = 60`), 쉼 2초(`DICTATION_SILENCE_FRAMES = 67`, 30ms 프레임). 받아쓴 글은 명령으로 해석하지 않는다.
- 다듬기: Haiku, `max_tokens` 1024, 한 줄, 결과가 원문 길이의 0.5배 미만·1.5배 초과면 원문. 키 없음·실패면 원문.
- 결과 문구: 입력 `입력했어요. 보내기는 직접 해 주세요`(채팅 앱이면 `민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요`), 방 확인 실패 `'민수' 방이 맞는지 몰라서 넣지 않았어요`(메시지 복사 버튼), 앱 안 켜짐 `카카오톡이 안 켜져 있어요`·`디스코드가 안 켜져 있어요`, 버튼 없음 `'셔플' 버튼을 못 찾았어요`, 누를 수 없음 `누를 수 없는 버튼이에요`, 이미 그 상태 `이미 켜져 있어요`·`이미 꺼져 있어요`, 막힌 버튼 `보내기·결제 버튼은 직접 눌러 주세요`.
- 호출어 없이 들린 말·후속 듣기 답으로는 `typeText`·`dictate`·`pressControl`·`chatMessage`를 하지 않는다. 넷 모두 `NOT_LEARNED`, `isConfirmStep`(묶음·루틴 거절).
- 기록: `history.jsonl`은 `text: null`과 `kind`만. `actions.jsonl`은 `{op, exe, chars}`(버튼은 `{op:'press', exe, control}`), 글·메시지·상대 이름은 남기지 않는다.
- **확인 범위**: Claude는 자기가 띄운 시험 창(`app/scripts/input-test-window.ps1`의 WinForms 창, `msedge --user-data-dir=<임시> --app=file:///…/input-test.html`)에서만 넣고 누른다. 사용자의 카카오톡·Discord·Spotify·메모장에는 넣지도 누르지도 않는다(메모장은 사용자 창에 탭으로 붙을 수 있음). 사용자 앱의 UIA 이름 뽑기(`npm run uia:dump`)는 사용자가 허락하고 대화 내용이 안 보일 때만. 나머지는 로드맵 `[추가]` "사용자 확인 남음"으로.
- OS 호출은 주입된 의존성으로만(테스트는 가짜). 커밋 메시지는 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 검증은 `app/`에서 `npm test` + `npm run typecheck` + `npx electron-vite build`, 음성은 `voice/`에서 `.venv\Scripts\python -m pytest tests -q`. 브랜치 `feat/app-control`.

## Review Focus

1. **찾기 칸이 안 열렸는데 이름 + Enter가 나가는 것** — Ctrl+F/Ctrl+K 뒤 포커스가 메시지 칸이면 이름을 치지 않고 Esc 뒤 멈춰야 한다(Task 5 테스트: 가짜 `focusInfo`가 메시지 칸을 돌려줄 때 `typeText`·`enter`가 한 번도 안 불림).
2. **AI가 다듬은 글·메시지에 줄바꿈이 섞이는 것** — Haiku가 두 줄로 답해도 넣는 글은 한 줄(Task 3·5 테스트, 도우미도 거절: Task 1 TS 테스트).
3. **말하는 사이 사용자가 창을 옮긴 것** — 받아쓰기 60초 사이 다른 창으로 가면 넣지 않고 카드(Task 2 테스트).
4. **"셔플 켜줘"가 앱 켜기로 가는 것과 "크롬 켜줘"가 버튼 누르기로 가는 것** — 앱 규칙과 버튼 규칙의 순서(Task 4 테스트: "크롬 켜줘"는 launchApp, "스포티파이에서 셔플 켜"는 pressControl, "셔플 켜줘"는 규칙 null → AI).
5. **영상 소리가 입력·누르기를 하는 것** — 호출어 없는 "답장 좋아"·"받아써줘"·"셔플 켜"는 무시(Task 2·3·4 테스트).

---

### Task 1: 도우미 요청과 PC 시험 (입력 방식·UIA 정하기)

**Files:**
- Modify: `app/src/main/tools/desktopHost.ts`(HostRequest·HostReply), `app/src/main/tools/desktopNative.ts`(C#: `Front`, `FocusInfo`, `TypeText`, `Chord`, `UiaList`, `UiaPress`, `UiaDump`, 참조 어셈블리 `UIAutomationClient`·`UIAutomationTypes`)
- Create: `app/src/main/tools/uiTypes.ts`, `app/scripts/input-test-window.ps1`, `app/scripts/input-test.html`, `app/scripts/uia-dump.ts`(+ `package.json` `"uia:dump"`)
- Test: `app/tests/tools/desktopHost.test.ts`

**Interfaces:**
- Produces (`uiTypes.ts`):
  - `type ListenTarget = { hwnd: number; pid: number; exe: string; title: string; className: string; elevated: boolean }`
  - `type FocusInfo = { kind: 'edit' | 'password' | 'other' | 'unknown'; name: string; className: string; topHwnd: number }`
  - `type UiControl = { id: string; name: string; type: string; toggle?: 'on' | 'off' }` (`id` = UIA RuntimeId를 `.`로 이은 것)
- Produces (HostRequest 추가): `{op:'front'}`, `{op:'focusInfo'; hwnd}`, `{op:'typeText'; hwnd; text}`, `{op:'chord'; hwnd; keys: 'ctrl+f' | 'ctrl+k' | 'escape' | 'enter'}`, `{op:'uiaList'; hwnd}`, `{op:'uiaPress'; hwnd; id; action: 'press' | 'on' | 'off'}`, `{op:'uiaDump'; hwnd; depth}`. HostReply `ok:true`에 `target?: ListenTarget`(기존 `target: string`과 겹치므로 이름은 `front?`), `focus?: FocusInfo`, `controls?: UiControl[]`, `toggle?: 'on'|'off'`, `dump?: string`.
- 오류 문자열(정확히): `newline`, `not front`, `elevated`, `no pattern`, `gone`, `timeout`.
- C# 규칙: `typeText`·`chord`는 `GetForegroundWindow() == hwnd`가 아니면 `not front`. `typeText`는 `\r`·`\n`이 있으면 `newline`. `uiaList`는 Button·MenuItem·CheckBox·ToggleButton(=Button+TogglePattern)·TabItem·ListItem·Hyperlink만, 이름이 빈 것 제외, 최대 200개·3초(`timeout`이면 모은 것까지). 값(ValuePattern)은 읽지 않는다. `uiaDump`는 ControlType·Name·ClassName만 들여쓰기로.

- [ ] **Step 1: 실패하는 테스트** — `desktopHost.test.ts`에 가짜 HostChild로 새 요청이 JSON 한 줄로 나가고 `front`·`focus`·`controls` 응답이 그대로 돌아오는지(`it('passes front/focusInfo/uiaList replies through')`), `typeText`에 줄바꿈 글을 주면 TS 쪽 `DesktopHost.request`가 보내지 않고 `{ok:false, error:'newline'}`을 돌려주는지(첫 겹을 TS에도 둔다).
- [ ] **Step 2: 실패 확인** — `cd app; npx vitest run tests/tools/desktopHost.test.ts` → FAIL.
- [ ] **Step 3: 구현** — TS 타입과 줄바꿈 검사, C# 함수들. `TypeText`는 먼저 **가(SendInput 유니코드)**: 글자마다 `KEYEVENTF_UNICODE` down/up, 50자씩 보내고 사이 10ms. `UiaPress`는 스펙 3.4 순서(Invoke → Toggle → SelectionItem → ExpandCollapse → LegacyIAccessible `DoDefaultAction`). `Front`는 `GetForegroundWindow`·`GetWindowThreadProcessId`·`GetClassName`·제목, `elevated`는 `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)`+`OpenProcessToken`+`TokenElevation`(못 열면 true).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `npm run typecheck`.
- [ ] **Step 5: PC 시험 (Claude)** — 개발 앱 없이 `app/scripts/uia-dump.ts`와 같은 방식으로 도우미를 직접 띄워(실제 `realHostSpawner`), Claude가 띄운 두 시험 창에 대해:
  1. 한국어 IME를 한글 상태로 두고 `typeText` "좋아, 7시에 봐 — Hello 123" → 창의 글이 정확히 같은지(WinForms는 창이 파일에 글을 쓰게, HTML은 `document.title`에 값을 비춰 `front`의 `title`로 읽음).
  2. 글이 섞이면 넣기 전에 `ImmGetContext`/`ImmNotifyIME(NI_COMPOSITIONSTR, CPS_COMPLETE)`로 조합을 끝내고 다시. 그래도 섞이면 스펙 3.3 나(클립보드: `Clipboard.ContainsText()`이고 글뿐일 때만, 넣은 뒤 원래 글로 되돌림, 아니면 가)로 바꾸고 이 계획 "기록"에 적는다.
  3. `focusInfo`가 TextBox·`<input>`에서 `edit`, `<input type=password>`에서 `password`, 버튼에서 `other`인지.
  4. 시험 페이지의 `<button aria-pressed>`(셔플 흉내)·`<button>`에 `uiaList`가 이름·토글을 주고, `uiaPress`(`on`)가 마우스를 안 움직이고(`GetCursorPos` 전후 같음) 페이지 상태를 바꾸는지. Edge가 처음엔 트리를 안 열면 두 번째 요청에서 열리는지도 적는다.
  5. 관리자 권한 PowerShell 창이 있을 때만 `front`의 `elevated`(없으면 건너뛰고 기록).
- [ ] **Step 6: 사용자 앱 이름 뽑기 (사용자 허락 뒤)** — 사용자에게 묻고, 허락하면 카카오톡 메인 창·채팅 창, Discord(Ctrl+K 열린 상태), Spotify에 `npm run uia:dump -- --exe KakaoTalk --depth 12`. 대화 내용이 안 보이는 화면에서. 찾기 칸·빠른 전환 칸·메시지 칸·셔플 버튼의 ControlType·Name·ClassName을 "기록"에 적고 Task 5의 `appProfiles.ts` 값으로 쓴다. 허락이 없으면 Task 5는 아래 기본값으로 가고 "사용자 확인 남음"에 적는다.
- [ ] **Step 7: 커밋** — `feat(host): add focus, typing and UI Automation requests`

### Task 2: 듣기 대상 잡기와 "답장" 입력

**Files:**
- Create: `app/src/main/tools/typing.ts`, `app/src/main/commands/appInputParse.ts`
- Modify: `app/src/main/commands/types.ts`(Intent `typeText`), `app/src/main/commands/matcher.ts`(파일 규칙 뒤·앱 규칙 앞), `app/src/main/orchestrator.ts`(`typeText` 실행, `NOT_LEARNED`), `app/src/main/learn/macros.ts`(`isConfirmStep`, `confirmStepLabel` → `'입력하기'`), `app/src/main/voice/transcriptRoute.ts`, `app/src/main/index.ts`(F8·`wake` 때 `front`로 `listenTarget` 저장, 의존성 연결), `app/src/main/safety/actionLog.ts` 사용부
- Test: `app/tests/tools/typing.test.ts`, `app/tests/commands/appInputParse.test.ts`, `app/tests/commands/matcher.test.ts`, `app/tests/voice/transcriptRoute.test.ts`, `app/tests/learn/macros.test.ts`

**Interfaces:**
- Consumes: Task 1 `ListenTarget`, `FocusInfo`, 도우미 `front`·`focusInfo`·`typeText`·`show front`.
- Produces:
  - `Intent` `{ kind: 'typeText'; text: string }`
  - `parseTypeText(t: string): string | null` — "답장 좋아 7시에 봐"·"답장: …" → 뒤 글, "○○라고 써줘/적어줘/입력해줘"·"여기에 ○○ 써줘" → ○○. "편지 써줘"·"코드 써줘"·"일기 써"처럼 넣을 글이 없는 말은 null.
  - `cleanForTyping(text: string): string` — `\r\n`·`\n`·`\r`·탭 → 빈칸, 앞뒤 공백 제거, 연속 빈칸 하나로.
  - `type TypingDeps = { target(): ListenTarget | null; front(): Promise<ListenTarget | null>; focus(hwnd: number): Promise<FocusInfo>; bringFront(hwnd: number): Promise<void>; type(hwnd: number, text: string): Promise<{ ok: true } | { ok: false; error: string }>; isHaru(t: ListenTarget): boolean; log(e: { op: string; exe: string; chars: number }): void }`
  - `typeInto(d: TypingDeps, text: string): Promise<TypeResult>`, `type TypeResult = { ok: true; exe: string } | { ok: false; reason: 'noWindow' | 'password' | 'notEdit' | 'elevated' | 'moved' | 'failed'; text: string }`
  - `typeResultPresentation(r: TypeResult, chatName?: string): Presentation` (Global Constraints 문구)

- [ ] **Step 1: 실패하는 테스트**

`typing.test.ts`:
```ts
it('줄바꿈은 빈칸으로', () => expect(cleanForTyping('좋아\r\n7시에  봐\n')).toBe('좋아 7시에 봐'))
it('앞 창이 대상이면 넣는다', async () => { /* front = target, focus edit → type 1번, 인자 (target.hwnd, '좋아 7시에 봐'), log {op:'typeText', exe:'notepad', chars:8} */ })
it('앞 창이 하루면 대상을 앞으로 되돌리고 넣는다', …)   // bringFront 1번 뒤 type
it('다른 창으로 옮겼으면 넣지 않는다', …)              // reason 'moved', type 0번
it('비밀번호 칸이면 넣지 않는다', …)                    // focus password → 'password'
it('버튼에 포커스면 넣지 않는다, unknown이면 넣는다', …)
it('관리자 창이면 넣지 않는다', …)                      // target.elevated → 'elevated'
it('대상이 없거나 바탕 화면·작업 표시줄·하루면 noWindow', …) // className Progman/WorkerW/Shell_TrayWnd
it('log에 글이 없다', …)                                // JSON.stringify(log 인자)에 원문 글자가 없음
```
`appInputParse.test.ts`: `['답장 좋아 7시에 봐','답장: 좋아, 7시에 봐','좋아 7시에 봐라고 써줘','여기에 고마워 라고 적어줘','안녕하세요라고 입력해줘']` → 글, `['편지 써줘','코드 써줘','크롬 켜줘','메모 찾아줘','답장 왔어?']` → null. `matcher.test.ts`: "답장 좋아 7시에 봐" → `{kind:'typeText', text:'좋아 7시에 봐'}`. `transcriptRoute.test.ts`: 호출어 없는 "답장 좋아" → ignore. `macros.test.ts`: `isConfirmStep({kind:'typeText', text:'a'})` true.

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/tools/typing.test.ts tests/commands/appInputParse.test.ts tests/commands/matcher.test.ts tests/voice/transcriptRoute.test.ts tests/learn/macros.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 위 시그니처. `typeInto` 순서: 대상 확인(noWindow·elevated) → `front()`가 대상이 아니면 하루면 `bringFront`, 아니면 `moved` → `focus` 검사 → `type`(`cleanForTyping`한 글) → `not front`면 `moved`, 그 밖 오류 `failed` → `log`. index.ts는 F8 콜백과 VoiceClient `wake` 이벤트에서 `desktopHost.request({op:'front'})`를 기다리지 않고 부르고 결과를 `listenTarget`에 둔다(하루 자신이면 그 전 값을 유지). 실패·결과 카드는 `orchestrator.notify()`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `npm test`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(input): type a reply into the window you were in`

### Task 3: 받아쓰기

**Files:**
- Modify: `voice/haru_voice/recorder.py`(`dictation` 인자, 상수), `voice/haru_voice/server.py`(`{"cmd":"listen","dictation":true}`, `transcript.source = "dictation"`), `app/src/main/voice/voiceClient.ts`(`dictate(): boolean`, `TranscriptSource`에 `'dictation'`), `app/src/main/voice/transcriptRoute.ts`(dictation은 `{kind:'dictation', text}` 경로), `app/src/main/orchestrator.ts`(`dictated(text)`), `app/src/main/commands/appInputParse.ts`(`parseDictate`), `commands/types.ts`(Intent `dictate`), `matcher.ts`, `macros.ts`
- Create: `app/src/main/ai/polish.ts`
- Test: `voice/tests/test_recorder.py`, `voice/tests/test_server.py`, `app/tests/voice/voiceClient.test.ts`, `app/tests/voice/transcriptRoute.test.ts`, `app/tests/ai/polish.test.ts`, `app/tests/commands/appInputParse.test.ts`, `app/tests/orchestrator*.test.ts`(기존 파일에 추가)

**Interfaces:**
- Consumes: Task 2 `typeInto`, `typeResultPresentation`, `listenTarget`.
- Produces:
  - Python: `record(..., dictation: bool = False)` — 시작 대기 `FOLLOWUP_START_SECONDS`, 최대 `DICTATION_MAX_SECONDS = 60`, 끝 `DICTATION_SILENCE_FRAMES = 67`, 짧은 소리로 시작하지 않음(`WAKE_MIN_VOICED_FRAMES`). Whisper 힌트는 넣지 않는다.
  - `VoiceClient.dictate(): boolean`(listen과 같은 거절 조건)
  - `Intent` `{ kind: 'dictate' }`, `parseDictate(t: string): boolean`("받아써줘", "받아쓰기", "받아 적어줘", "받아쓰기 해줘")
  - `polishDictation(ask: AskText | null, raw: string): Promise<string>`, `directSpeech(ask: AskText | null, message: string): Promise<string>`(Task 5에서 씀), 둘 다 결과를 `cleanForTyping`으로 끝낸다.
  - `Orchestrator.dictated(text: string): Promise<void>` — 빈 글이면 `받아쓴 말이 없어요`.

- [ ] **Step 1: 실패하는 테스트**
  - `test_recorder.py`: `dictation=True`면 1.5초 쉼 뒤 계속 듣고 2초 쉼에서 끝남, 60초에서 끊김(가짜 프레임).
  - `test_server.py`: `{"cmd":"listen","dictation":true}` → `transcript.source == "dictation"`.
  - `voiceClient.test.ts`: `dictate()`가 `{"cmd":"listen","dictation":true}`를 쓰고 `source:'dictation'`을 그대로 넘김.
  - `transcriptRoute.test.ts`: source dictation이면 "크롬 켜줘"도 `{kind:'dictation', text:'크롬 켜줘'}`. 호출어 없는 "받아써줘" → ignore.
  - `polish.test.ts`: 가짜 ask가 `'음 그러니까 내일 봐요'`에 `'내일 봐요.\n좋아요'`를 주면 `'내일 봐요. 좋아요'`(한 줄), 0.5배 미만이면 원문, ask null이면 원문, 시스템 프롬프트에 "말을 바꾸거나 더하지 마"가 들어 있음.
  - 오케스트레이터: "받아써줘" → 말풍선 "받아쓰는 중이에요. 말을 멈추면 넣어요"와 `voice.dictate()` 1번, `dictated('…')` → `typeInto`에 다듬은 글.
- [ ] **Step 2: 실패 확인** — `cd voice; .venv\Scripts\python -m pytest tests/test_recorder.py tests/test_server.py -q`, `cd app; npx vitest run tests/voice tests/ai/polish.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 위 시그니처. 기록은 `kind:'dictate'`, `text:null`. 받아쓰기 녹음 중 F8은 지금처럼 거절(바쁨).
- [ ] **Step 4: 통과 확인** — 같은 명령들 → PASS, `npm test`, `npm run typecheck`, pytest 전체.
- [ ] **Step 5: 커밋** — `feat(voice): dictation into the current input box`

### Task 4: 버튼 누르기

**Files:**
- Create: `app/src/main/tools/uiControl.ts`
- Modify: `appInputParse.ts`(`parsePress`), `commands/types.ts`(Intent `pressControl`), `matcher.ts`(앱 켜기·끄기 규칙 **앞**), `orchestrator.ts`, `macros.ts`, `transcriptRoute.ts`, `index.ts`(앱 이름 → 창: `tools/windows.ts`의 창 찾기 재사용), `ai/polish.ts`(`pickControl`)
- Test: `app/tests/tools/uiControl.test.ts`, `appInputParse.test.ts`, `matcher.test.ts`, `transcriptRoute.test.ts`, `ai/polish.test.ts`

**Interfaces:**
- Consumes: Task 1 `UiControl`, `uiaList`·`uiaPress`, Task 2 `listenTarget`, `askOrRun`(`safety/policy.ts`).
- Produces:
  - `Intent` `{ kind: 'pressControl'; app: string | null; control: string; action: 'press' | 'on' | 'off' }`
  - `parsePress(t: string): { app: string | null; control: string; action: 'press'|'on'|'off' } | null` — "스포티파이에서 셔플 켜(줘)" → `{app:'스포티파이', control:'셔플', action:'on'}`, "저장 버튼 눌러줘" → `{app:null, control:'저장', action:'press'}`, "반복 꺼줘(앱에서)" 형식만. "○○에서"나 "버튼/눌러/클릭"이 없으면 null(그래서 "셔플 켜줘"·"크롬 켜줘"는 null → 앱 규칙).
  - `matchControls(spoken: string, controls: UiControl[]): UiControl[]` — 스펙 3.4 순서(같음 → 포함 → `romanize` → `CONTROL_SYNONYMS`), 앞 단계에서 찾으면 멈춤.
  - `buttonSafety(name: string, exe: string): 'block' | 'delete' | 'ask' | 'ok'` — `BLOCK_BUTTON`·카카오톡/Discord exe → block, 지우기 낱말 → delete, 제출 → ask.
  - `pickControl(ask: AskText | null, spoken: string, names: string[]): Promise<number | null>` — 이름 최대 80개·각 40자, 답은 번호 하나.
  - `pressFor(d: PressDeps, i: PressIntent): Promise<ToolOutcome>`, `type PressDeps = { windowFor(app: string | null): Promise<ListenTarget | null>; list(hwnd: number): Promise<UiControl[]>; press(hwnd: number, id: string, action: 'press'|'on'|'off'): Promise<{ ok: true } | { ok: false; error: string }>; pick(spoken: string, names: string[]): Promise<number | null>; safeMode(): boolean; log(e: { op: 'press'; exe: string; control: string }): void }`

- [ ] **Step 1: 실패하는 테스트**
```ts
// uiControl.test.ts
const c = (name: string, toggle?: 'on'|'off') => ({ id: name, name, type: 'Button', toggle })
it('뜻 표로 찾는다', () => expect(matchControls('셔플', [c('Enable shuffle','off'), c('Play')]).map(x=>x.name)).toEqual(['Enable shuffle']))
it('같은 이름이 포함보다 먼저', () => expect(matchControls('저장', [c('다른 이름으로 저장'), c('저장')]).map(x=>x.name)).toEqual(['저장']))
it.each(['보내기','Send','전송','결제하기','Buy now','주문하기'])('%s는 막는다', n => expect(buttonSafety(n,'chrome')).toBe('block'))
it('카톡·디스코드 창의 버튼은 막는다', () => expect(buttonSafety('셔플','KakaoTalk')).toBe('block'))
it.each(['삭제','Delete','휴지통으로 이동'])('%s는 지우기 묻기', n => expect(buttonSafety(n,'chrome')).toBe('delete'))
it('켜기인데 이미 켜져 있으면 누르지 않는다', …)   // press 0번, '이미 켜져 있어요'
it('여럿이면 AI가 고른다, AI가 null이면 후보 카드 5개', …)
it('막힌 버튼은 안전 모드를 꺼도 누르지 않는다', …) // safeMode false, '보내기·결제 버튼은 직접 눌러 주세요'
it('지우기 버튼은 확인 카드', …)                    // ToolOutcome kind 'confirm'
it('no pattern이면 누를 수 없는 버튼이에요', …)
```
`appInputParse.test.ts`/`matcher.test.ts`: Review Focus 4의 세 문장. `transcriptRoute.test.ts`: 호출어 없는 "스포티파이에서 셔플 켜" → ignore.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/tools/uiControl.test.ts tests/commands tests/voice/transcriptRoute.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 위 시그니처. 앱 이름이 있으면 `windowFor`가 그 앱의 창(최소화여도 됨)을, 없으면 `listenTarget`. 창이 없으면 `'○○' 창을 못 찾았어요`. `CONTROL_SYNONYMS`는 스펙 3.4 목록.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `npm test`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(input): press buttons by name with UI Automation`

### Task 5: 카카오톡·Discord 대화방에 넣기

**Files:**
- Create: `app/src/main/tools/appProfiles.ts`, `app/src/main/tools/chat.ts`
- Modify: `appInputParse.ts`(`parseChat`), `commands/types.ts`(Intent `chatMessage`), `matcher.ts`, `orchestrator.ts`, `macros.ts`, `transcriptRoute.ts`, `index.ts`
- Test: `app/tests/tools/chat.test.ts`, `appInputParse.test.ts`, `matcher.test.ts`, `transcriptRoute.test.ts`

**Interfaces:**
- Consumes: Task 1 `chord`·`focusInfo`·`typeText`·`front`, Task 2 `cleanForTyping`·`typeResultPresentation`, Task 3 `directSpeech`.
- Produces:
  - `Intent` `{ kind: 'chatMessage'; app: 'kakao' | 'discord'; to: string; message: string; indirect: boolean }`
  - `parseChat(t: string): Omit<ChatIntent,'kind'> | null` — "디스코드로 민수한테 10분 늦는다고 보내줘" → `{app:'discord', to:'민수', message:'10분 늦는다', indirect:true}`, "카톡으로 엄마한테 '지금 가'라고 보내줘" → `{…, message:'지금 가', indirect:false}`(따옴표나 "라고" 앞이 말 그대로일 때), 앱 낱말 카톡·카카오톡·디코·디스코드, 상대는 "한테/에게/께", 끝은 보내줘·써줘·남겨줘·전해줘. "메시지 보내는 법" 같은 질문은 null.
  - `type ChatProfile = { exe: string; label: string; mainWindow(w: { title: string; className: string }): boolean; openSearch: 'ctrl+f' | 'ctrl+k'; isSearchBox(f: FocusInfo, mainHwnd: number): boolean; isMessageBox(f: FocusInfo): boolean; roomOpened(title: string, to: string): boolean }`
  - `CHAT_PROFILES: Record<'kakao' | 'discord', ChatProfile>` — 기본값(Task 1 Step 6 결과가 있으면 그것으로): 카카오톡 `exe 'KakaoTalk'`, 메인 창 제목 `카카오톡`, 찾기 칸 = `edit` 이고 `topHwnd === mainHwnd`, 방 = 새로 앞에 온 KakaoTalk 창 제목이 `to`를 포함. Discord `exe 'Discord'`, 찾기 칸 = `edit`이고 이름이 `/빠른 전환|Quick switcher|어디로/i`, 메시지 칸 = 이름이 `/^(메시지|Message) /`, 방 = 제목이 `@`·`#` 뒤에 `to`를 포함.
  - `openChatAndType(d: ChatDeps, i: ChatIntent): Promise<Presentation>`, `type ChatDeps = { findMain(p: ChatProfile): Promise<ListenTarget | null>; bringFront(hwnd: number): Promise<void>; front(): Promise<ListenTarget | null>; focus(hwnd: number): Promise<FocusInfo>; chord(hwnd: number, k: 'ctrl+f'|'ctrl+k'|'escape'|'enter'): Promise<boolean>; type(hwnd: number, text: string): Promise<{ ok: true } | { ok: false; error: string }>; wait(ms: number): Promise<void>; rewrite(msg: string): Promise<string>; log(e: { op: 'chat'; exe: string; chars: number }): void }`
- 흐름(순서 고정): 메인 창 찾기(없으면 안 켜짐 문구) → 앞으로 → `chord(openSearch)` → 300ms → `focus`가 `isSearchBox`가 아니면 `chord('escape')` 뒤 `'민수' 방을 못 열었어요` (이름 안 침) → `type(이름)` → 400ms → 카카오톡이면 `front()`가 메인 창인지, Discord면 `focus`가 여전히 찾기 칸이고 `isMessageBox`가 아닌지 확인, 아니면 멈춤 → `chord('enter')` → 최대 1.5초 `front()` 제목으로 `roomOpened` → 아니면 방 확인 실패 문구(메시지 복사 버튼) → `focus`가 `isMessageBox`(Discord)·`edit`(카카오톡)인지 → `indirect`면 `rewrite` → `type(cleanForTyping(메시지))` → 결과 문구. Enter는 이 흐름에서 정확히 한 번, 메시지를 넣은 뒤에는 없다.

- [ ] **Step 1: 실패하는 테스트** (`chat.test.ts`, 가짜 deps가 부른 순서를 배열로 기록)
```ts
it('정상 흐름: Enter는 이름 뒤 한 번, 메시지 뒤에는 없다', …)  // calls: front,ctrl+k,focus,type(민수),focus,enter,front,focus,type(10분 늦을 것 같아)
it('찾기 칸이 안 열렸으면 이름을 치지 않는다', …)              // focus=메시지 칸 → calls에 type·enter 없음, escape 있음
it('카카오톡: Enter 직전 앞 창이 채팅 창이면 멈춘다', …)          // enter 없음
it('방 제목이 안 맞으면 메시지를 넣지 않고 복사 카드', …)
it('rewrite가 두 줄을 줘도 한 줄로 넣는다', …)
it('앱이 안 켜져 있으면 안내', …)
it('log에 이름·메시지가 없다', …)
```
`appInputParse.test.ts`: 위 두 예와 null 예. `transcriptRoute.test.ts`: 호출어 없는 "디스코드로 민수한테 …" → ignore. `macros.test.ts`: `isConfirmStep` true.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/tools/chat.test.ts tests/commands tests/voice tests/learn/macros.test.ts` → FAIL.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `npm test`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(input): open a KakaoTalk or Discord chat and type without sending`

### Task 6: AI 묶음 `ui`와 평가 문장

**Files:**
- Modify: `app/src/main/ai/toolBundles.ts`(`Bundle`에 `'ui'`, `bundlesFor` 낱말, 도구 넷), `app/src/main/ai/claudeInterpreter.ts`(도구 → Intent, `bundleIntent` 검사), `app/eval/cases.ts`
- Test: `app/tests/ai/toolBundles.test.ts`, `app/tests/ai/budget.test.ts`, `app/tests/ai/claudeInterpreter.test.ts`, `app/tests/eval/pipeline.test.ts`

**Interfaces:**
- Consumes: Intent `typeText`·`dictate`·`pressControl`·`chatMessage`(Task 2~5).
- Produces: 도구 `typeText{text}`, `dictate{}`, `pressControl{app?, control, action}`, `chatMessage{app:'kakao'|'discord', to, message}` — strict 아님. 낱말 목록은 스펙 3.8.

- [ ] **Step 1: 실패하는 테스트** — `bundlesFor('스포티파이에서 셔플 좀 켜 줄래')`에 `'ui'`, `bundlesFor('크롬 켜줘')`에 없음. `budget.test.ts`의 묶음 모두 켠 크기 33,000자·strict 20개 한도 그대로 통과(넘으면 도구 설명을 줄인다, 한도는 올리지 않는다). 해석기: `pressControl` 도구 답 → Intent, `to`가 빈 `chatMessage`는 버림. `cases.ts`에 rule 문장(답장·받아써줘·스포티파이에서 셔플 켜·디스코드로 민수한테 …)과 ai 문장("지금 창에 고마워요 쳐 줘", "스포티파이 반복 재생 좀 꺼봐", "카톡 엄마한테 곧 도착이라고 남겨줘"), 아닌 문장("편지 써줘"는 typeText가 아님, "메시지 보내는 법 알려줘"는 chatMessage가 아님).
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ai tests/eval` → FAIL.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`, `npx electron-vite build`. 이어서 실제 키 `EVAL_REPEAT=3 npm run eval`(한 번 약 $0.08)로 기존 문장 점수가 떨어지지 않는지(로드맵 3.5단계 6번 기록 522/522 기준) 확인하고 "기록"에 적는다.
- [ ] **Step 5: 커밋** — `feat(ai): ui tool bundle and eval sentences`

### Task 7: 개발 앱 확인, 문서, 로드맵

**Files:**
- Modify: `docs/architecture.md`(새 절 "앱 안 조작", JSON Lines 절의 `listen` `dictation`·`source:dictation`, 상주 도우미 요청 목록), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`(3.5단계 7번 `[추가]`), 이 계획 "기록"

- [ ] **Step 1: 개발 앱 확인 (Claude, 가짜 음성 `HARU_VOICE_FEED`)** — Claude가 띄운 시험 창 둘만 대상으로:
  ① 시험 창에 포커스 → "답장 좋아 7시에 봐" → 창의 글이 같고 Enter가 안 눌림(WinForms 창이 KeyDown Enter를 파일에 적게 함) ② 듣는 사이 다른 창(Claude가 띄운 두 번째 시험 창)으로 옮기면 "창이 바뀌어서 넣지 않았어요" ③ 비밀번호 칸 거절 ④ "받아써줘" → 두 문장 사이 1.5초 쉼이 든 wav로 받아쓰기 → 한 줄로 들어감, 시간·비용 기록 ⑤ 시험 페이지 "셔플" 토글을 "시험 페이지에서 셔플 켜"로 켜고, 다시 말하면 "이미 켜져 있어요", 마우스 좌표 그대로 ⑥ 시험 페이지의 "보내기" 버튼은 안전 모드를 꺼도 안 눌림 ⑦ `history.jsonl`·`actions.jsonl`에 넣은 글이 없음.
- [ ] **Step 2: 실패가 있으면** `superpowers:systematic-debugging`으로 고치고 테스트를 더한 뒤 다시 Step 1.
- [ ] **Step 3: 문서** — architecture.md, 로드맵 `[추가] 구현·확인 (날짜, 브랜치 feat/app-control, 결과는 계획 "기록")`와 `[추가] 사용자 확인 남음`: ㉠ 진짜 마이크로 "하루야, 받아써줘"(긴 말·쉼) ㉡ 실제 카카오톡: 메인 창이 열린 상태·채팅 창만 열린 상태 각각에서 "카톡으로 (본인 또는 나와의 채팅)한테 시험이라고 보내줘" → 방이 맞게 열리고 **보내지지 않음** ㉢ Discord에서 같은 것 ㉣ Spotify "스포티파이에서 셔플 켜"·"반복 꺼" ㉤ 한국어 IME 조합 중(글자를 치다 말고) F8로 "답장 …" ㉥ Task 1 Step 6을 못 했으면 그 이름 뽑기.
- [ ] **Step 4: 전체 검증** — `npm test`, `npm run typecheck`, `npx electron-vite build`, pytest.
- [ ] **Step 5: 커밋** — `docs: stage 3.5-7 app control`

## 기록

(구현하면서 채운다: Task 1의 입력 방식 결정과 IME 결과, 앱별 UIA 이름, 평가 점수, 개발 앱 확인 결과, 계획과 다르게 한 것.)

### Task 1 PC 시험 (2026-12-07, Claude가 띄운 시험 창만)

시험 창은 `app/scripts/input-test-window.ps1`(WinForms, 글을 파일에 씀)과 `msedge --user-data-dir=<임시> --app=file:///…/input-test.html`(값을 `document.title`에 비춤) 두 개다. 도우미는 실제 `realHostSpawner`로 띄웠다. 시험 창의 IME는 `ImmGetDefaultIMEWnd` + `WM_IME_CONTROL`로 한글 상태로 맞췄고(프로그램으로 바꿀 수 있었다), 조합 중 상태는 그 창이 앞에 있을 때 `SendInput`으로 `R`·`K` 키를 보내 "가"를 조합 중으로 만들어 흉내 냈다.

- **입력 방식은 가(`SendInput` 유니코드)로 정함.** 조합이 없을 때는 "좋아, 7시에 봐 — Hello 123"이 두 창 모두에서 한글 상태·영어 상태 둘 다 정확히 들어갔다. Enter는 한 번도 눌리지 않았다(WinForms 로그 ENTER 없음, 페이지 `enter=0`).
- **조합 중이던 글자는 섞였다**: "가"를 조합하던 중에 넣으면 "|좋아 Hi가"처럼 조합하던 글자가 넣은 글 **뒤로** 갔다. 계획의 `ImmGetContext`/`ImmNotifyIME`는 다른 프로세스 창에서 `ImmGetContext`가 0을 돌려줘서 쓸 수 없었다. 그래서 `TypeText`는 넣기 전에 대상 창의 IME가 열려 있고 한글(native) 상태일 때만, `WM_IME_CONTROL`로 IME를 닫았다가 30ms 뒤에 다시 연다(열림을 확인하고, 안 열렸으면 최대 5번 다시 시도). 이렇게 하면 조합하던 글자가 제자리에서 확정되고 한글 상태도 그대로 남는다. 이 처리를 넣은 뒤 WinForms 3번, Edge 2번 모두 "가|…" 순서가 정확했고, 넣은 뒤에 `R`·`K`를 다시 보내도 "가"가 되었다(한글 상태 유지). 영어 상태에서는 아무것도 하지 않고 영어 상태로 남는다. 넣기 한 번에 약 70ms가 더 든다.
  - (리뷰 뒤 고침) 조용히 넘어가지 않는다. IME에 메시지가 안 가거나(`SendMessageTimeout` 실패: 창이 멈췄거나 시간 초과), 닫은 IME를 5번 시도해도 다시 열지 못하면 `typeText`는 `ime` 오류를 돌려주고 아무것도 넣지 않는다. 다시 못 열었을 때는 한 번 더 열어 보고 끝낸다(원래대로 두려는 시도). 오류 문자열에 `ime`가 더해졌다. 이 실패 길은 시험 창에서 일부러 만들 수 없어 테스트로만 고정했다.
  - (리뷰 뒤 고침) `uiaPress`의 `on`·`off`는 토글이 없는 버튼이면 누르지 않고 `no pattern`을 돌려준다(WinForms 일반 버튼에서 확인, 눌림 기록 없음).
  - 버린 방법 둘: ① 변환 모드를 영어로 바꿨다가 되돌리기. 조합은 확정되지만 그 뒤로 IME가 상태를 틀리게 알려 주고(conv 0인데 한글 조합) 다음 확정이 빠졌다. ② 닫고 바로 열기(사이 대기 없음). IME가 닫힌 채(영어)로 남았다.
  - 클립보드 방식(나)은 쓰지 않았다.
- **`not front`**: 다른 시험 창이 앞에 있을 때 `typeText`와 `chord enter`가 모두 `not front`로 거절되고 아무것도 들어가지 않았다.
- **`focusInfo`**: TextBox·`<input>`은 `edit`, 비밀번호 칸(WinForms `UseSystemPasswordChar`, `<input type=password>`)은 `password`, 버튼은 `other`였다. `topHwnd`는 창 hwnd와 같았다. Chromium 칸의 `className`은 빈 값이다.
- **`uiaList`·`uiaPress`**: Edge 페이지의 `<button aria-pressed>`는 `ToggleButton`과 `toggle`, `<button>`은 `Button`으로 나왔다. 이 시험에서는 Edge를 앞으로 가져온 뒤 첫 요청이 `focusInfo`였고, 그때부터 트리가 다 나왔다(첫 `focusInfo` 106ms, 그 뒤 8ms, `uiaList` 35~74ms).
  - **새로 띄운 Edge가 뒤에 있는 채로 `uiaList`를 먼저 부르면 페이지 버튼이 안 나온다.** 새 프로필 Edge 두 번에서 확인했다. 창 테두리 버튼(최소화·최대화·닫기)과 Edge 안내 말풍선만 나왔다(이름 6개). 바로 다시 불러도, 1초나 3초 뒤에 불러도, 그 사이 `focusInfo`를 불러도(포커스는 다른 창에 있었음) 같았다. 그 창을 `show front`로 앞에 한 번 가져오자 다음 `uiaList`부터 셔플·다음·보내기가 나왔다(이름 9개). 그 뒤로는 계속 나왔다. 그래서 Chromium·CEF 앱(Spotify·Discord)이 뒤에 있으면 처음엔 버튼을 못 찾을 수 있다. Task 4에서 "못 찾음"이면 그 창을 앞으로 한 번 가져와 다시 찾을지 정한다(어차피 누르면 앞으로 온다, 아래 주의). `uiaPress on`은 셔플을 켰고, 이미 켜져 있으면 누르지 않았다. `off`는 껐고, `press`는 "다음"을 눌렀다. 마우스 좌표는 전후가 같았다(1157,590). 없는 id는 `gone`.
  - **주의: 누르면 대상 창이 앞으로 온다.** Edge(Chromium)에서 Invoke·Toggle을 하면 그 버튼에 포커스가 가고 Edge 창이 앞 창이 됐다. WinForms 버튼 Invoke도 그 창이 앞으로 왔고, 이때 `GetForegroundWindow`는 버튼의 자식 hwnd였다. 마우스는 안 움직이지만 포커스는 옮겨지므로, 스펙 3.4의 "포커스는 움직이지 않는다"는 지켜지지 않는다. Task 4에서 누른 뒤 원래 앞 창을 `show front`로 되돌릴지 정한다.
  - WinForms 창은 제목 표시줄 버튼이 두 번 나와서 `uiaList`가 id로 중복을 뺀다.
  - 시험 Edge(새 프로필)에는 Edge의 개인정보 안내 말풍선(링크·"확인" 버튼 등)도 목록에 섞여 나왔다. 누르지 않았다.
- **`uiaDump`**: `npm run uia:dump -- --hwnd <시험 창>`이 ControlType·Name·ClassName 들여쓰기 트리를 찍었다(`--exe`가 맞는 창이 없으면 "No window found."). `--exe`는 프로세스마다 메인 창 하나만 찍어서, 카카오톡 채팅 창처럼 두 번째 창은 `--front`(5초 뒤 앞 창)로 찍는다. 스크립트는 Node 24의 `--experimental-transform-types`로 돈다.
- **`elevated`**: 관리자 권한 창이 없어서 시험하지 못했다. 시험 창은 모두 `elevated:false`. 하루가 관리자가 아닐 때 `typeText`·`chord`는 대상이 관리자 권한이면 `elevated`로 거절한다(두 번째 겹).
- **사용자 앱 이름 뽑기(Step 6)는 하지 않았다**(컨트롤러 결정). 카카오톡·Discord·Spotify의 UIA 이름은 사용자 확인으로 남고, Task 5는 기본값으로 간다.
- 계획과 다르게 한 것: `uiaPress`의 요소 id는 요청 줄에서 `element`로 보낸다(`id`는 요청 번호와 겹친다). TS 타입은 계획대로 `id`다.

### Task 6 AI 묶음 `ui`와 평가 (2026-12-08)

- 묶음 `ui`(`typeText`·`dictate`·`pressControl`·`chatMessage`, strict 아님). 낱말은 스펙 3.8에 `쳐`를 더했다(브리프의 "고마워요 쳐 줘"가 스펙 낱말에 없어서). AI의 `chatMessage.indirect`는 규칙 해석기와 같은 `isReportedSpeech`(…다고·라고·냐고·자고)로 정하고, 받는 사람이 비면 버린다. 크기 한도는 그대로 통과(올리지 않음).
- 평가 문장 11개 추가(rule 6, ai 5: 아닌 문장 둘 포함). "카톡 엄마한테 곧 도착이라고 남겨줘"는 규칙이 읽어서 rule 층에 두고, AI 층에는 어순을 바꾼 "엄마한테 카톡으로 곧 도착한다고 보내줘"를 넣었다.
- 실제 키 `EVAL_REPEAT=3`: **551/555 (99%)**, 기준(3.5단계 6번) 522/522 → 새 문장 33개 중 30개, 기존 522개는 한 번 흔들림. 합계 $0.346(한 번 돌리는 비용 $0.115), AI 오류 0, 중앙값 $0.00021·2.1초.
- 흔들림 2개: "블로그 프로젝트 열어줘" 2/3(기존 문장, 이번 묶음과 무관: `ui` 낱말 없음), "스포티파이 반복 재생 좀 꺼봐" 0/3. 뒤의 것은 `pressControl(Spotify, 반복, off)`로 도구 선택·값 모두 맞았고 앱 이름만 앱 목록의 영어 이름이라 기대값(스포티파이)과 달랐다. 도구 설명은 고치지 않고 기대값을 `Spotify`로 고쳤다(같은 앱). 그래서 재실행은 하지 않았다(1회만 돌림).

### Task 7 개발 앱 확인 (2026-12-08, Claude가 띄운 시험 창만)

방법: `%APPDATA%\Haru`와 `~\.claude\settings.json`을 백업·해시하고, `config.json`의 `safeMode`를 `false`로 바꾼 뒤(⑥용, 끝나고 되돌림) 개발 앱을 실제 키·진짜 음성 프로세스로 띄웠다(`HARU_VOICE_FEED=<wav>`, `HARU_VOICE_NO_PARTIAL=1`, CDP 9333으로 오버레이 글 읽기). 말은 edge-tts(`ko-KR-InJoonNeural`)로 합성한 16kHz wav이고, 이 PC의 듣기 단축키(Ctrl+Shift+Space, F8은 숨기기)를 `keybd_event`로 눌렀다. 대상은 WinForms 시험 창 둘(A·B)과 `--inprivate` Edge의 시험 페이지뿐이다. 끝나고 개발 앱·시험 창·시험 Edge를 모두 닫고 `%APPDATA%\Haru`를 되돌렸다(해시 차이 0).

- ① A에 포커스 → "답장 좋아 7시에 봐"(들은 말 "답장 좋아 7시에 봐.") → A의 글 "좋아 7시에 봐", `.log`에 ENTER 없음. 처음 두 번은 "입력칸이 아닌 것 같아요"였는데, 시험 도구가 창을 앞으로 가져오려고 누른 Alt 때문에 창이 메뉴 모드였다(포커스 요소 "시스템 메뉴 모음", `other`). 제품은 맞게 거절한 것이고, 도구를 F24 키로 바꾼 뒤 통과.
- ② B에서 단축키 → 0.6초 뒤 A를 앞으로 → 카드 "창이 바뀌어서 넣지 않았어요"(글 "지금 가는 중이야", 복사 버튼), A·B 모두 그대로. 복사 버튼은 사용자 클립보드를 덮어서 누르지 않았다.
- ③ A에서 Ctrl+K로 비밀번호 칸 → "답장 비밀번호 시험" → "비밀번호 칸에는 넣지 않아요"(포커스 `password`).
- ④ B에서 "받아쓰기 해줘" → 2.8초에 "받아쓰는 중이에요. 말을 멈추면 넣어요" → 두 문장 사이 1.5초 쉼이 든 wav(8.7초) → 11.6초에 받아쓴 글, 12.8초에 B에 "오늘 회의는 3시에 시작합니다. 자료는 끝나고 정리해서 드릴게요."가 한 줄로(ENTER 없음). 받아쓰기 녹음이 "받아써줘"를 다시 흘리지 않게, "받아써줘"를 흘리는 동안 feed 파일을 수정 시각이 같은 받아쓰기 wav로 바꿨다. 다듬기 호출은 따로 세 번 재어 0.85~1.4초, 227+41 토큰 $0.000043(앱의 `askText`는 비용을 기록에 남기지 않는다). 합성 음성의 "받아써줘"는 Whisper가 "받았어죠?"로 받아써(InJoon·SunHi 둘 다) AI로 갔고 그 뒤 받아쓰기 말이 후속 듣기 답으로 버려졌다 → "받아쓰기 해줘"로 다시 함. 진짜 목소리로는 사용자 확인 ㉠.
- ⑤ A가 앞, 시험 페이지는 뒤 → "시험 페이지에서 셔플 켜". 처음엔 "'시험 페이지' 창을 못 찾았어요": 새 프로필 Edge가 Windows 계정으로 저절로 로그인해 "프로필 동기화" 창이 페이지 창을 막아(창 disabled) get-windows 목록에서 빠졌고, 계정의 확장 프로그램(AdGuard) 안내 창까지 열었다. 그 Edge를 닫고 프로필 폴더를 지운 뒤 `--inprivate --disable-sync`로 다시 띄움(동기화 창의 버튼은 누르지 않음). 그다음엔 켜지긴 했지만 `by: ai`(9.2초, $0.0026)였다 → **고침** 아래. 고친 뒤 새 페이지에서: 들은 뒤 0.6초에 "'셔플' 켰어요", 제목 `shuffle=on`, 커서 (1173,587) 그대로, 앞 창은 A로 돌아옴. 다시 말하면 "이미 켜져 있어요"(누르지 않음).
- ⑥ 안전 모드 꺼짐 상태에서 "시험 페이지에서 보내기 눌러" → "보내기·결제 버튼은 직접 눌러 주세요", 제목 `send=0`, 실행 기록에 누르기 없음.
- ⑦ 확인 동안 쌓인 `history.jsonl` 15줄은 모두 `text:null`과 종류(`typeText`·`dictate`·`pressControl`)뿐이고, 알아듣지 못한 "받았어죠?" 한 줄만 글이 있다(모르는 말은 원래 글을 남김). `actions.jsonl`은 `typeText powershell.exe`(`chars` 8·36)와 `press msedge`(`control: 셔플`) 뿐. 넣은 글("좋아", "7시", "가는 중", "비밀번호", "회의", "자료", "드릴게요")은 두 파일 어디에도 없다. 거절한 입력·막힌 버튼도 `history.jsonl`엔 `result: ok`로 남는다(미룬 작은 것 ⑭).
- **고침 (`fix(input)`)**: 처음 보는 Chromium 창은 첫 `uiaList`에 창 테두리 버튼(최소화·최대화·닫기) 3개만 주고, 바로 다음 `uiaList`(20ms 뒤)에 셔플·다음·보내기까지 6개를 준다(두 번째 새 Edge로 도우미를 직접 불러 확인). Ruling 5의 조건은 "0개"라 다시 보지 않았고, 이름이 안 맞자 AI가 테두리 버튼 중 고르려다 못 골라 "못 찾음" → AI 해석기로 넘어가서야 눌렸다. `pressFor`가 말한 이름이 없으면 한 번 더 보고, 앱 이름을 말했는데 그래도 없을 때만 앞으로 가져와 다시 보게 고쳤다(테스트 2개 추가·2개 고침).
- Ruling 5의 근거도 같은 창이었을 수 있다: Task 1에서 뒤에 있는 새 Edge가 페이지 버튼을 안 보이던 때 목록에 섞여 나온 "Edge 안내 말풍선(링크·'확인')"은 이번에 본 "프로필 동기화" 창과 같아 보이고, 이 창은 페이지 창을 disabled로 만든다. 그렇다면 "뒤의 Chromium 창은 한 번 앞에 띄워야 버튼이 보인다"는 진짜 Chromium의 성질이 아닐 수 있다. 앞으로 띄우는 길은 그대로 두었고(해가 없음), 실제 Spotify로 확인한다(로드맵 사용자 확인 ㉣).
- 시험 Edge의 계정 로그인: 새 프로필 Edge(Task 1의 `edge-profile`~`edge-profile4`, 이번 첫 프로필)는 Windows의 Microsoft 계정으로 저절로 로그인했다(Task 1 프로필 넷 모두 `Preferences`에 계정 정보가 있었음). 그동안 그 계정의 동기화가 켜져 있었을 수 있어서 시험 페이지 방문(`file:///…/input-test.html`)이 다른 기기의 Edge 기록에 남았거나 계정의 동기화 기기 목록에 시험 프로필이 보일 수 있다(여기서는 확인할 수 없음). 임시 프로필 폴더는 모두 지웠다. 앞으로는 `--inprivate --disable-sync`로만 띄운다.
- 계획과 다르게 한 것: 시험 페이지 제목에 "시험 페이지"를 넣었다(앱 이름으로 창을 찾는 길을 확인하려고. "엣지"는 사용자의 Edge와 겹쳐 쓰지 않음). 시험 Edge는 `--inprivate --disable-sync`로 띄운다.

### 최종 리뷰 고침 (2026-12-08)

- 화면 질문 먼저: 매처에서 `parseScreenQuestion`을 `parsePress`보다 앞에 둠(볼륨·미디어·창 배치·화면 질문의 예전 순서는 그대로, 누르기가 그 뒤). `parsePress`는 물음표(`?`·`？`)로 끝나거나 어디·뭐·뭘·어떻게·왜가 동사 앞에 있으면 null, 소리·볼륨·음량·음소거도 null("크롬에서 소리 꺼줘"는 `main`처럼 규칙 없음 → AI).
- 호출어 없는 말: `NEVER_WITHOUT_WAKE`(transcriptRoute.ts) 한 목록을 Orchestrator도 씀. aiOnNameMiss 길에서 AI 답이 규칙과 다른 종류·답·루틴이면 규칙의 못 찾음을 보이고, `runAi`는 호출어 없는 말이면 목록의 종류를 거절.
- 한 번에 하나(Ruling 13): `tools/appControlLock.ts` `OneAtATime`. 자물쇠는 index.ts 의존성이 아니라 Orchestrator 호출 자리(`typeText`·`chatMessage`·`pressControl`의 run, `dictated()`)에 둠 — 의존성에 걸면 `dictated()`가 안에서 부르는 `typeText`가 자기 자신에게 막힌다. 누르기의 확인 카드 yes·고르기도 그때 자물쇠를 잡음. 받아쓴 말이 막히면 복사 카드.
- 카카오톡 메인 창: `ChatDeps.findMain`·`running`을 `windows(p)`로 바꾸고 `chat.ts` `pickMain`이 고름. 카카오톡은 제목이 맞는 창이 하나일 때만(`oneMainWindow`), 앞으로 온 창을 도우미 `front`의 실제 클래스로 다시 `mainWindow`에 보이고, Ctrl+F 전 그 창 안 입력칸에 포커스가 있으면 멈춤(`notMainFocus`). 창 목록(get-windows)에는 클래스가 없고 카카오톡 메인 창 클래스는 재지 않아서(대화방과 같을 수 있음) 클래스는 요구하지 않음 → 로드맵 사용자 확인 ㉪·㉫. 메인 창을 트레이로 닫고 "카카오톡"이라는 방만 열려 있으며 그 방의 입력칸에 포커스가 없을 때는 여전히 막지 못함(남은 위험, 사용자 확인 ㉪).
- 작은 것: 누르기의 `toggle`을 넘겨 바라던 상태가 아니면 "'셔플'을 눌렀는데 아직 꺼져 있어요"(한글 아닌 이름은 "을(를)"). 듣기 대상은 `tools/listenTargets.ts`로 그 듣기에서 잡은 것만(하루가 앞이면 처음 잡은 지 2분 안의 전 대상만, 잡기 실패는 없음), `typeInto`와 앱 이름 없는 `pressFor`가 같은 것을 씀. Discord 첫 찾기 칸 확인에도 `!isMessageBox`. DiscordPTB·DiscordCanary도 버튼 막기. 규칙이 못 맞춘 버튼을 AI가 고르면 확인 카드(미룬 ⑮). 실행 기록에 누르기의 진짜 결과(미룬 ⑭의 실행 기록 쪽, `history.jsonl` 쪽은 남음).
- 검증: `npm test` 108 파일 2096 통과, `npm run typecheck`, `npx electron-vite build` 통과. 실제 평가·앱 실행은 하지 않음.
