# 하루 알아들은 문장 보여주기 구현 계획 (3.5단계 [추가])

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 듣는 동안(단축키·호출어·후속 듣기) 받아쓰는 글을 캐릭터 옆에 실시간으로 보여 주고, 말이 끝나면 Whisper가 읽은 최종 문장으로 바꿔 결과 말풍선·카드 위에 "들은 말" 한 줄로 남긴다.

**Architecture:** 음성 프로세스는 녹음하는 동안 프레임을 이미 띄워 둔 sherpa-onnx 스트리밍 인식기(호출어용)의 **새 스트림**에도 넣어, 글이 바뀌면 `partial{text}`를 보낸다(최대 3번/초). Electron은 `partial`과 `transcript`를 새 IPC `haru:heard`로 렌더러에 넘기고, 렌더러의 작은 상태 기계(`heardLine.ts`, 순수 함수라 테스트 가능)가 언제 무엇을 보일지 정한다. 결과 표시(`Presentation`)와 Orchestrator는 바꾸지 않는다.

**Tech Stack:** Python 3(`voice/haru_voice`, pytest, sherpa-onnx), TypeScript(Electron main·preload·renderer, vitest).

**Spec:** 로드맵 `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md` 3.5단계 `[추가] 알아들은 문장 보여주기`(2026-12-06 사용자 요청), 설계 `docs/superpowers/specs/2026-12-06-haru-general-assistant-design.md` 7절 개인정보.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **실시간 글은 녹음하는 동안만** 보인다. 듣지 않는 동안 호출어 인식기가 듣는 주변 말(영상 소리 등)은 화면에 내지 않는다.
- **호출어 모델이 없으면**(`wakeStatus unavailable`) 실시간 글 없이, 끝난 뒤 최종 문장만 "들은 말"로 보인다.
- **실시간 글은 sherpa, 최종 문장은 Whisper**(로드맵에 적힌 방향). sherpa가 틀린 글을 잠깐 보여도 최종 문장으로 바뀐다. 실시간 글은 흐린 글씨(`live`), 최종 문장은 보통 글씨 앞에 "들은 말:"을 붙인다.
- **최종 문장이 남는 시간**: 그 말의 결과 말풍선·카드가 떠 있는 동안 그 위에 남고, 결과가 닫히면 같이 사라진다. 결과가 5초 안에 안 오면(무시된 말 등) 최종 문장은 3초 뒤 사라진다. 호출어 없이 들려 무시된 말(`route ignore`)과 빈 받아쓰기는 바로 지운다.
- **들은 말은 기록하지 않는다**(`history.jsonl`에 남기지 않음, 지금처럼). 화면에만, PC 밖으로 보내지 않는다.
- 하루를 숨긴 동안에는 실시간 글을 보내지 않는다(숨김이 풀리지 않게). 게임 모드에서는 음성이 꺼져 있어 없다.
- 줄 길이: 실시간·최종 모두 한 줄, 넘치면 앞을 "…"으로 줄여 **끝부분**을 보인다(말하는 끝이 중요).

## Global Constraints

- 브랜치 `feat/heard-text`(main에서). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`, 음성 쪽을 바꾼 Task는 `voice/`에서 `.venv\Scripts\python -m pytest tests -q`도.
- JSON Lines 규약(CLAUDE.md "구조")을 지킨다: 새 출력은 `{"type":"partial","text":…}` 한 종류만 더한다. 모르는 `type`은 Electron이 무시한다(이전 버전과 섞여도 안 깨짐).
- 받아쓰기 정확도와 시간을 해치지 않는다: 녹음 스레드가 sherpa 디코딩 때문에 늦어져 프레임을 잃으면 안 된다(Whisper에 가는 소리는 그대로). 녹음 끝에서 `transcript`까지의 시간이 늘지 않아야 한다(Task 1·4에서 잰다).
- 코드 수정은 Edit/Write(셸 heredoc 금지). Python 코드·주석은 기존처럼 한국어 주석 허용.
- **테스트와 PC 확인은 모두 Claude가 한다**(사용자 결정 2026-12-07). 진짜 마이크 대신 **녹음 파일을 마이크처럼 넣는 시험 모드**(Task 1)로 실제 sherpa·Whisper를 돌리고, 오버레이는 CDP 9333으로 읽는다. 사용자의 `%APPDATA%\Haru`는 백업·되돌림.

## Review Focus

1. 듣지 않는 동안의 주변 말이 화면에 뜨는 것 — `partial`은 `listening` 뒤 `transcript`/`error` 전까지만 나온다(Task 1 테스트).
2. sherpa 디코딩이 녹음을 늦추는 것 — 프레임을 부분 인식기에 넣는 일이 녹음 스레드를 막지 않는다(큐로 넘기고 가득 차면 버림, Task 1 테스트).
3. 무시된 말·빈 받아쓰기·오류 뒤에 지난 글이 화면에 남는 것 — 바로 지워진다(Task 3 테스트).
4. 결과보다 늦게 도착한 `partial`(스레드 순서) — `transcript` 뒤의 `partial`은 버린다(Task 1·3 테스트).
5. 아주 긴 말·줄바꿈·HTML 같은 글 — 한 줄로, `textContent`로만 넣는다(Task 3 테스트, 렌더러는 `innerHTML`을 쓰지 않음).

---

### Task 1: 음성 프로세스의 `partial`

**Files:**
- Create: `voice/haru_voice/partial.py`
- Modify: `voice/haru_voice/recorder.py`(`record(..., on_frame=None)`), `voice/haru_voice/server.py`(`run_server(..., partial_factory=None)`, `record()` 안에서 사용), `voice/haru_voice/wake.py`(`SherpaDetector.rec` 공개), `voice/haru_voice/__main__.py`(부분 인식기 공장을 넘김, `HARU_VOICE_FEED=<wav>` 시험 모드)
- Test: `voice/tests/test_partial.py`, `voice/tests/test_server.py`, `voice/tests/test_recorder.py`

**Interfaces:**
- Produces:
  - `class PartialReader: __init__(self, rec, min_interval_s: float = 0.33); feed(self, frame: np.ndarray) -> Optional[str]` — 글이 바뀌었고 지난 보고에서 `min_interval_s`가 지났을 때만 글을 돌려준다(끝점에서 끝난 조각은 앞에 이어 붙임). `close(self) -> None`.
  - `class PartialPump: __init__(self, reader_factory: Callable[[], PartialReader], emit: Callable[[str], None], max_queue: int = 64); push(frame) -> None`(막히지 않음, 가득 차면 가장 오래된 것 버림), `stop() -> None`(남은 것 버리고 스레드 끝).
  - Recorder.record에 `on_frame: Optional[Callable[[np.ndarray], None]]`: 직전 소리(pre)와 녹음 프레임마다 부른다.
  - 출력 `{"type":"partial","text":str}`.

- [ ] **Step 1: 실패하는 테스트** — 가짜 인식기(`create_stream`, `accept_waveform`, `is_ready`, `decode_stream`, `get_result`가 미리 정한 글을 차례로, `is_endpoint`, `reset`):

```python
def test_reports_only_changes_and_joins_segments():
    rec = FakeRec(results=["", "하", "하루", "하루", "<endpoint>", "서버", "서버 켜"])
    clock = FakeClock(step=0.4)
    r = PartialReader(rec, min_interval_s=0.33, now=clock)
    got = [r.feed(frame()) for _ in range(7)]
    assert [g for g in got if g] == ["하", "하루", "하루 서버", "하루 서버 켜"]

def test_rate_limited():
    r = PartialReader(FakeRec(results=["가", "가나", "가나다"]), min_interval_s=1.0, now=FakeClock(step=0.1))
    assert [g for g in (r.feed(frame()) for _ in range(3)) if g] == ["가"]

def test_pump_never_blocks_and_drops_oldest():
    slow = SlowReader(delay=0.2)
    p = PartialPump(lambda: slow, emit=lambda t: None, max_queue=4)
    t0 = time.monotonic()
    for _ in range(100):
        p.push(frame())
    assert time.monotonic() - t0 < 0.05
    p.stop()
```

  `test_server.py`: 가짜 Recorder가 `on_frame`으로 프레임 3개를 넘기고 가짜 공장이 "하", "하루"를 내면 출력 순서가 `listening`, `partial 하`, `partial 하루`, `transcript`이고, **`transcript` 뒤에는 `partial`이 없다**(펌프를 `transcript` 보내기 전에 `stop`). `partial_factory=None`(호출어 모델 없음)이면 `partial` 없이 지금과 똑같다. 듣지 않는 동안 `WakeLoop.feed`로 들어간 소리는 `partial`을 만들지 않는다.
  `test_recorder.py`: `collect`/`record`가 `on_frame`을 pre 프레임과 이후 프레임마다 한 번씩 부르고, `on_frame`이 예외를 던져도 녹음은 계속된다.
- [ ] **Step 2: 실패 확인** — `voice/`에서 `.venv\Scripts\python -m pytest tests/test_partial.py tests/test_server.py tests/test_recorder.py -q`.
- [ ] **Step 3: 구현** — `PartialReader`는 `rec.create_stream()`으로 자기 스트림을 만든다(호출어 `Spotter`의 스트림과 따로). `PartialPump`는 데몬 스레드 하나가 큐에서 프레임을 꺼내 `reader.feed`를 부르고 글이 있으면 `emit`; `stop()`은 플래그를 세우고 `join(timeout=1)`. 서버 `record()`: `partial_factory`가 있으면 녹음 전에 펌프를 만들고 `recorder.record(..., on_frame=pump.push)`, 받아쓰기 **전에** `pump.stop()`. `out.emit`은 이미 잠금이 있어 스레드 안전. `__main__`: 호출어 감지기를 만들었으면 `lambda: PartialReader(detector.rec)`. 시험 모드 `HARU_VOICE_FEED=<wav 경로>`: 마이크 대신 그 파일(16kHz 모노)을 실시간 속도로 MicBuffer에 넣고 끝나면 조용한 프레임을 넣는다(개발·Claude 시험용, 기본 꺼짐).
- [ ] **Step 4: 통과 확인** — 같은 명령, 그다음 `python -m pytest tests -q` 전체.
- [ ] **Step 5: 손 확인(Claude)** — `voice/data/bench`의 녹음 하나(없으면 Claude가 `haru_voice.train.synth`가 있으면 그것으로, 아니면 이미 있는 테스트 wav)를 `HARU_VOICE_FEED`로 넣고 `python -m haru_voice`에 `{"cmd":"listen"}`를 보내 `partial` 줄이 몇 개, 몇 ms 간격으로 나오는지, 녹음 끝 → `transcript` 시간이 `HARU_VOICE_FEED`만 켜고 부분 인식기를 끈 경우(`HARU_VOICE_NO_PARTIAL=1`, 시험용 스위치)와 비교해 늘지 않는지 "기록"에 적는다. CPU 사용률도 한 줄.
- [ ] **Step 6: 커밋** — `feat(voice): stream partial text while recording`

### Task 2: Electron이 `partial`을 받아 렌더러로

**Files:**
- Modify: `app/src/main/voice/voiceClient.ts`(이벤트 `partial`), `app/src/main/index.ts`(`onVoice`), `app/src/main/overlay.ts`(`heard(h: Heard | null)` 보내기), `app/src/preload/index.ts`·`index.d.ts`(`onHeard`)
- Test: `app/tests/voice/voiceClient.test.ts`, `app/tests/overlay.test.ts`

**Interfaces:**
- Produces: `type Heard = { text: string; final: boolean }`; IPC `haru:heard`(payload `Heard | null`); VoiceEvent `{ type: 'partial'; text: string }`.

- [ ] **Step 1: 실패하는 테스트** — `voiceClient.test.ts`: `{"type":"partial","text":"하루"}` 줄 → 이벤트 `{ type: 'partial', text: '하루' }`, `text`가 문자열이 아니면 무시, 모르는 type은 지금처럼 무시. `partial`은 `busy` 상태를 바꾸지 않는다. `overlay.test.ts`: `heard({ text: '하루 서버 켜줘', final: true })`가 창의 `webContents.send('haru:heard', …)`로 가고, 숨김 상태에서는 `final: false`를 보내지 않는다.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — `index.ts`의 `onVoice`: `partial` → `overlay.heard({ text, final: false })`. `transcript` → 무시된 말이거나 빈 글이면 `overlay.heard(null)`, 아니면 `overlay.heard({ text: e.text, final: true })`를 `orch.handleTranscript` 부르기 **전에**(결과 표시보다 먼저 도착하게). `error`·`crashed` → `heard(null)`.
- [ ] **Step 4: 통과 확인**, 전체 `npm test`·typecheck·build.
- [ ] **Step 5: 커밋** — `feat(overlay): pass heard text from the voice process to the overlay`

### Task 3: 렌더러의 "들은 말" 줄

**Files:**
- Create: `app/src/renderer/heardLine.ts`
- Modify: `app/src/renderer/main.ts`, `app/src/renderer/index.html`, `app/src/renderer/overlay.css`
- Test: `app/tests/heardLine.test.ts`

**Interfaces:**
- Consumes: `Heard`(Task 2).
- Produces: `class HeardLine { constructor(now: () => number); heard(h: Heard | null): void; presented(): void; closed(): void; view(): { text: string; mode: 'live' | 'final' } | null; nextCheckMs(): number | null }`, `fitTail(text: string, max: number): string`.

- [ ] **Step 1: 실패하는 테스트**

```ts
const t = { now: 0 }
const h = new HeardLine(() => t.now)
h.heard({ text: '하루', final: false })
expect(h.view()).toEqual({ text: '하루', mode: 'live' })
h.heard({ text: '하루 서버 켜줘', final: true })
expect(h.view()).toEqual({ text: '하루 서버 켜줘', mode: 'final' })
h.heard({ text: '늦게 온 조각', final: false }) // final 뒤의 live는 버림
expect(h.view()?.text).toBe('하루 서버 켜줘')
h.presented()               // 결과가 뜸: 결과가 닫힐 때까지 남음
t.now = 60_000
expect(h.view()?.mode).toBe('final')
h.closed()
expect(h.view()).toBeNull()
// 결과가 5초 안에 안 오면 final은 3초 뒤(=8초) 사라짐
h.heard({ text: '무슨 말', final: true }); t.now = 60_000 + 7_999
expect(h.view()).not.toBeNull()
t.now = 60_000 + 8_000
expect(h.view()).toBeNull()
// null은 바로 지움
h.heard({ text: '가', final: false }); h.heard(null)
expect(h.view()).toBeNull()
expect(fitTail('가나다라마바사', 5)).toBe('…라마바사')
expect(fitTail('줄\n바꿈', 10)).toBe('줄 바꿈')
```

  새 듣기(`final: false`가 final 뒤 `presented`/`closed`를 지나 다시 오면)는 새 줄로 시작한다: `closed()` 뒤 `heard({text:'다음', final:false})` → live '다음'.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/heardLine.test.ts`.
- [ ] **Step 3: 구현** — `main.ts`: `window.haru.onHeard((h) => { line.heard(h); render() })`, `onPresent`에서 `line.presented()`, `clear()`에서 `line.closed()`, `nextCheckMs()`로 타이머 하나. DOM은 캐릭터 쪽 패널 영역 맨 위의 `<div id="heard">`에 `textContent = (mode === 'final' ? '들은 말: ' : '') + fitTail(text, 40)`, `live`는 `opacity: .6`·기울임. 패널이 열리는 방향(`Side`)에 따라 결과 위(아래로 열리면 결과 위, 위로 열리면 결과 아래가 아니라 **늘 결과와 캐릭터 사이**)에 둔다. `haru:interactive`는 바꾸지 않는다(이 줄은 클릭을 받지 않음, `pointer-events: none`). 패널이 하나도 없을 때 줄만 보이면 `reportPanels()`가 "열림"으로 보고하지 않게(숨긴 상태 복귀 규칙 그대로).
- [ ] **Step 4: 통과 확인**, 전체·typecheck·build.
- [ ] **Step 5: 커밋** — `feat(overlay): show what Haru heard above the result`

### Task 4: PC 확인(Claude)·문서

**Files:**
- Modify: `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`, `CLAUDE.md`, 이 계획 "기록"

- [ ] **Step 1: PC 확인(Claude)** — `%APPDATA%\Haru`를 백업하고, 실제 음성 프로세스를 `HARU_VOICE_FEED`(Task 1의 시험 모드)로 띄워 `npm run dev`(CDP 9333). 녹음 세트의 명령 문장 셋(예: "크롬 켜줘"처럼 결과가 사용자 것을 건드리지 않는 것: "16 곱하기 5는?", "오늘 일정 알려줘"는 Google 연결 시 카드, "아직 모르는 말")을 차례로 넣고 듣기를 시작해(단축키 대신 앱의 듣기 요청: 개발용으로 `voice.listen()`을 부르는 CDP 평가 또는 F8을 Claude가 누름) CDP로 `#heard`의 글을 50ms마다 읽어 기록: ① 실시간 글이 녹음 중에 바뀌는지와 첫 글까지의 시간 ② 최종 문장으로 바뀌는지 ③ 결과 카드가 닫히면 같이 사라지는지 ④ 듣지 않는 동안 녹음 파일을 흘려도 `#heard`가 비어 있는지 ⑤ 녹음 끝 → 결과까지의 시간이 Task 1에서 잰 것과 같은지. 스크린샷 한 장으로 위치(캐릭터와 결과 사이, 겹침 없음)를 확인. 끝나면 되돌림.
- [ ] **Step 2: 문서** — 로드맵 3.5단계 `[추가] 알아들은 문장 보여주기`에 결과, CLAUDE.md "구조"의 JSON Lines 출력 목록에 `partial{text}`, 오버레이 단락에 "들은 말" 줄과 `haru:heard`. 커밋. 최종 리뷰를 고친 뒤 main에 합친다(사용자 결정 2026-12-07: 확인 없이 진행).

## 기록

**Task 1 손 확인(2026-12-07, Claude).** 녹음 세트 `032.wav`("포트 3000번 확인해줘")를 `HARU_VOICE_FEED`로 넣고 `{"cmd":"listen"}`.
- 첫 시도에서 `partial`이 하나도 안 나왔다: 가짜 인식기가 `accept_waveform`을 인식기에 두어서 테스트가 못 잡았고, 실제 sherpa는 스트림이 받는다(`AttributeError`). 가짜를 실제처럼 고쳐 빨간 테스트를 보고 고쳤다.
- 고친 뒤: `partial` 3줄 — 1,313ms "포트", 1,938ms "포트삼천번", 2,563ms "포트삼천번확인해"(약 0.6초 간격), 3,203ms `transcript` "포트 3000번 확인해줘".
- 듣기 시작 → `transcript`: 부분 글 켬 3,203~3,328ms, 끔(`HARU_VOICE_NO_PARTIAL=1`) 3,188~3,297ms. 늘지 않는다(차이는 실행마다의 흔들림 안).
- CPU(음성 프로세스, 녹음 3.2초 동안 코어 하나 기준): 켬 28%, 끔 18%.

**Task 4 PC 확인(2026-12-07, Claude).** `%APPDATA%\Haru` 백업 → 워크트리 앱을 `HARU_VOICE_FEED`로 띄우고(키 없이) 듣기 단축키(이 PC 설정은 Ctrl+Shift+Space, F8은 숨기기)를 Claude가 눌러 CDP로 `#heard`를 50ms마다 읽음. 끝나고 되돌림(해시 같음).
- 032 "포트 3000번 확인해줘": 실시간 1,254ms "포트" → 1,902 "포트삼천번" → 2,530 "포트삼천번확인해" → 3,345 "들은 말: 포트 3000번 확인해줘" → 5,607 결과 말풍선(포트 조회 2.2초). 039 "얼마나 배웠어": 963ms 첫 글, 2,355 최종과 결과. 043 "이 에러 무슨 뜻이야": 1,579 "이애로"(sherpa 오류) → 3,179 최종 "이 에러 무슨 뜻이야?"로 바뀜.
- ① 녹음 중 바뀜 ✓(첫 글 1.0~1.6초) ② 최종 문장으로 바뀜 ✓ ③ 결과가 닫히면 같이 사라짐 ✓(3문장 모두) ④ 듣지 않는 동안 파일을 흘려도 비어 있음 ✓ ⑤ 듣기 → 최종 문장 3.2~3.3초, Task 1과 같음 ✓.
- 스크린샷: 실시간 글은 캐릭터 바로 위 흐린 기울임, 카드(후보 카드)는 캐릭터 옆이라 겹치지 않고, 말풍선은 들은 말 줄 위로 비켜 섬.
- 남은 것(사용자): 진짜 마이크로 말하면서 보기, 호출어로 깼을 때.

**최종 리뷰 고침(2026-12-07).** ① 게임 모드가 녹음 중에 켜지면 실시간 글이 남던 것: 게임 모드를 켤 때 지우고, 끝나지 않은 실시간 글은 20초 뒤 사라짐 ② 줄이 캐릭터 폭으로 여러 줄이 되던 것(계획은 한 줄): 한 줄로, 들어가는 만큼 끝부분, 카드·로그가 있으면 그 위 ③ AI·느린 도구가 8초를 넘기면 결과 전에 줄이 사라지던 것: 하루가 일하는 동안은 기다림. 다시 띄워 확인: 계산 카드 위에 "들은 말: 16 곱하기 5는"(Windows 음성 합성으로 만든 녹음), 긴 문장은 "…에했던대사가정확히무엇이었는지" 한 줄, 말풍선은 줄 위로. `%APPDATA%\Haru` 되돌림(해시 같음).
