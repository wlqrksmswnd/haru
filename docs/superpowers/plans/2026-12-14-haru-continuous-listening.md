# 3.6단계 ①-2 계속 듣기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 하루를 한 번 부르면 돌려보낼 때까지 끊김 없이 듣고, "하루야" 없는 말은 해가 적은 명령만 하게 한다.

**Architecture:** Python은 곁에 있는 동안 마이크 소리를 별도 스레드에서 말 단위로 자르고(Silero VAD), 받아쓰기는 메인 스레드가 차례로 한다. Electron은 `VoiceSession`(쉬는 중/곁에 있음)이 상태를, `routeSession`이 "이 말을 할지"를, `SessionRunner`가 말 번호(`seq`)별 흐름을 맡는다. 마지막에 마이크를 숨은 Electron 창으로 옮기고 named pipe로 Python에 흘린다(에코 시험을 통과했을 때만).

**Tech Stack:** Python 3(faster-whisper의 Silero VAD v6, sherpa-onnx, pytest), TypeScript/Electron 44(vitest, AudioWorklet, Windows named pipe). 제품 코드에 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-14-haru-conversation-voice-design.md`의 5.1, 6.1~6.5, 6.8, 7절(①-2), 8절.

## Global Constraints

- Windows 11, PowerShell 5.1. 단위 테스트는 실제 마이크·모델·PowerShell·소리 창을 부르지 않는다.
- 받아쓰기 모델과 호출어 감지기는 바꾸지 않는다.
- 값: 말 시작 90ms(3프레임), 말 끝 0.9초(30프레임), 최대 30초(1000프레임), 받아쓰기 대기 5개, "하루야"/F8 뒤 첫 마디 10초, 카드 답 6초.
- 말로 돌려보내기는 문장 전체가 "이제 가 봐", "가 봐", "들어가", "들어가 봐", "이만 들어가"일 때만. **"됐어"는 돌려보내지 않는다.**
- 시간이 지나도 혼자 돌아가지 않는다. 저절로 돌아가는 것은 게임 모드, PC 잠금·절전, 종료·다시 시작, 음성 포기, 마이크를 다시 못 여는 때뿐이다.
- 넘긴 말은 화면·실행 기록·배운 표현·콘솔 로그·녹음 모음(`HARU_VOICE_CLIPS`)·`voiceStats.jsonl` 어디에도 글로 남기지 않는다. 로그에는 이유만 적는다.
- 결과는 `orchestrator.notify()`/`notifyWhenFree()`로만 띄운다. 듣기 안내는 카드를 지우지 않는 "들은 말" 줄(`haru:heard`)의 새 안내 모양(`note`)을 쓴다. 그냥 보내면 "들은 말: "이 앞에 붙어 사용자가 한 말처럼 보인다.
- `continuousListening: false`면 지금 동작(한 번에 한 명령, 카드 뒤 6초 후속 듣기)이 그대로여야 한다. 기존 테스트를 고쳐서 통과시키지 않는다.
- 커밋은 영어 conventional + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 코드 수정은 Edit/Write로(heredoc은 백슬래시를 바꾼다).
- **[사용자와 함께]**가 붙은 단계는 사용자의 허락이나 진짜 마이크가 필요하다. 서브에이전트에 맡기지 않고 주 세션에서 한다.
- 검증: `app/`에서 `npm test`, `npm run typecheck`, `npx electron-vite build`. `voice/`에서 `.venv\Scripts\python -m pytest tests -q`.

**①-2에 넣지 않는 것(②-2로):** 판단 요청, 호출어 없는 명령의 확인 카드, 대답 중에 말 걸기, 목소리 재생, 하루 목소리 글 막기(6.4의 "글로 한 번 더 막기"). 멈출 수 있는 대답이 아직 없어서 6.2 표의 "말하거나 쓰는 중"과 "일하는 중" 칸도 ②·②-2에서 한다.

**설계와 다르게 하는 것 둘:**

1. 6.2는 음악이 재생 중이면 호출어 없는 "멈춰"를 바로 하라고 한다. 지금 하루는 음악이 재생 중인지 모르고 미디어 키는 켜고 끄기가 같아서, 영상의 "멈춰"가 음악을 **켤** 수 있다. 재생 여부를 알 수 있을 때까지 카드가 없을 때의 "멈춰"는 "하루야"를 붙여야 한다.
2. 6.5의 5번은 카드가 떠 있어도 해가 적은 명령을 바로 한다. 그런데 결과를 띄우면 기다리던 확인 카드가 사라지므로(`notify`), 영상 소리가 사용자의 카드를 지울 수 있다. 카드가 기다리는 동안에는 이 명령도 "하루야"를 붙여야 한다. 미리 실행도 지금 같은 이유로 카드가 있으면 하지 않는다.

## Review Focus

1. **통화 속 평범한 말이 앱 켜기로 읽힘**("문 열어 줘", "불 켜 줘"): 못 찾으면 아무것도 띄우지 않고 떠 있는 확인 카드도 그대로 둔다 → Task 8 `quiet miss shows nothing and keeps the card`.
2. **영상이 쉬지 않고 말함**: 30초마다 나뉘고, 대기는 5개를 넘지 않고, 버린 말도 `seq`가 닫힌다 → Task 3 `test_splits_at_30s`, Task 5 `test_sixth_waiting_utterance_drops_oldest`.
3. **마이크를 뽑거나 바꿈**: 조용히 안 듣는 상태가 되지 않고, 다시 열어 보고 안 되면 돌려보내며 알린다 → Task 4 `test_reopens_then_reports_mic_lost`, Task 10 `mic loss dismisses and tells`.
4. **말하는 중에 음성 프로세스가 죽음**: 듣는 중 표시가 멈춰 있지 않고, 다시 켜지면 부르지 않아도 계속 듣는다 → Task 6 `a restarted process gets the session again`, Task 10 `a crash clears open utterances but stays beside`.
5. **앞 명령이 끝나기 전에 다음 명령**("크롬 켜 줘", "왼쪽에 둬"): 말한 순서대로 하나씩 한다 → Task 10 `commands run one at a time in spoken order`.

---

## 파일 구조

| 파일 | 할 일 |
|---|---|
| `voice/haru_voice/segmenter.py` (새) | `StreamingVad`, `Segmenter`: 프레임 → 말 시작·끝 |
| `voice/haru_voice/session.py` (새) | `SessionLoop`: 마이크 스레드, 실시간 글, 다시 열기. `UtteranceQueue`: 대기 5개 |
| `voice/haru_voice/recorder.py` | `open_stream`·`next_frame`·`close_stream`·`note_noise` |
| `voice/haru_voice/server.py`, `transcriber.py` | `session` 명령과 이벤트, 글을 로그에 안 찍는 받아쓰기 |
| `voice/haru_voice/mic_pipe.py` (새) | `PipeRecorder`: 앱이 보낸 소리를 마이크처럼 |
| `app/src/main/voice/voiceClient.ts` | 세션 명령·이벤트, 다시 켜지면 다시 보내기 |
| `app/src/main/voice/session.ts` (새) | `VoiceSession`: 쉬는 중/곁에 있음, 첫 마디 10초 |
| `app/src/main/voice/sessionPolicy.ts` (새) | 명령 종류마다 `now`/`judge`/`confirm`/`answer` |
| `app/src/main/voice/sessionRoute.ts` (새) | 곁에서 들린 말을 어떻게 할지(순수 함수) |
| `app/src/main/voice/sessionRunner.ts` (새) | `seq`별 시간·창·글, 차례대로 실행, 카드 답 |
| `app/src/main/orchestrator.ts` | `runQuiet`, `cancelCard`, `closePanel`, 출처 `session` |
| `app/src/main/tools/listenTargets.ts` | 말마다 따로 기억한 창 |
| `app/src/main/trayIcon.ts` (새), `menu.ts`, `index.ts`, 렌더러 | 듣는 중 표시, 돌려보내기, F8, 잠금·절전 |
| `app/src/main/voice/{micPipe,micHealth,micWindow}.ts`, `preload/audio.ts`, `renderer/{audio.html,audio.ts,public/mic-worklet.js}` (새) | 마이크를 Electron으로 |

---

### Task 1: 에코 시험 (버릴 코드, 관문) [사용자와 함께]

Task 3~11은 결과와 상관없이 진행한다. Task 12~13은 통과했을 때만 한다.

**Files:**
- Create: `spikes/echo/{main.cjs,index.html,renderer.js,count.py}` (커밋하지 않음)
- Modify: `.gitignore`(`spikes/` 한 줄), `docs/roadmap.md` (결과)

- [ ] **Step 1: 들려줄 소리 만들기.** `voice/.venv`의 `edge-tts`(이미 있는 의존성)로 개인정보 없는 정해진 설명 문장을 `ko-KR-SunHiNeural`로 만들어 약 5분이 되게 잇는다. 문장은 Microsoft에 전달되므로 프로젝트 내용은 넣지 않는다.
- [ ] **Step 2: 시험 창.** `app/`의 Electron으로 `spikes/echo/main.cjs`를 띄운다. 창은 그 소리를 재생하면서 마이크를 16kHz 모노 wav로 저장한다. 방식 셋을 차례로 잰다.
  - `A`: `echoCancellation: "all"` + `<audio>` 재생
  - `B`: `echoCancellation: true` + 로컬 `RTCPeerConnection` 두 개를 이어 원격 소리로 재생(예전 Chrome은 원격 소리만 지웠다)
  - `C`: `echoCancellation: false` (비교 기준)

  `track.getSettings().echoCancellation`도 같이 적는다(요청한 값이 정말 적용됐는지).
- [ ] **Step 3: 조용히 5분.** 방식마다 말없이 녹음하고, `count.py`가 faster-whisper(`vad_filter=True`)로 받아써 글이 나온 조각 수를 센다. 통과: 0개.
- [ ] **Step 4: 재생 중 말하기.** 사용자가 정해진 명령 문장 20개를 재생 중에 말한다. 통과: 18개 이상 받아쓰고, 조용할 때 말한 같은 문장과 명령 뜻이 같다.
- [ ] **Step 5: 다른 앱 소리.** 유튜브를 같은 크기로 1분 틀고 `A`와 `C`의 평균 RMS를 비교해 적는다. 통과 조건은 아니다.
- [ ] **Step 6: 헤드폰으로 Step 4를 5문장만** 다시 해서 소리가 잘리지 않는지 본다.
- [ ] **Step 7: 결과를 로드맵에 적고 커밋.** `[추가] ①-2 에코 시험 결과 (날짜)`에 방식별 숫자와 고른 방식(`A`가 통과하면 `A`, 아니면 `B`)을 적는다. 둘 다 실패하면 설계 5.1의 다음 방식(Windows API → 소프트웨어)을 정하기 위해 **사용자에게 알리고**, Task 12~13은 건너뛴다.

```bash
git add .gitignore docs/roadmap.md
git commit -m "docs(roadmap): record echo cancellation test"
```

### Task 2: 목소리 듣기 시험 (버릴 코드) [사용자와 함께]

목소리 구현은 ②-2지만, 설계가 ①-2의 첫 일로 정했다. 뒤의 태스크는 이 결과를 기다리지 않는다.

**Files:**
- Create: `spikes/voices/{sentences.txt,supertonic_gen.py,index.html}` (커밋하지 않음)
- Modify: `docs/superpowers/specs/2026-12-14-haru-conversation-voice-design.md` (5.3), `docs/roadmap.md`

- [ ] **Step 1: 문장 10개를 `sentences.txt`에 쓴다.**

```text
네, 크롬 켰어요.
오늘 일정은 두 개예요. 오후 세 시에 회의가 있고, 저녁 일곱 시에 약속이 있어요.
음… 이상하다, 안 보이네요. 다른 이름이었을까요?
하하, 아, 그건 저도 몰랐네요!
포트 3000번을 쓰는 건 노드예요. 끌까요?
잠깐만요, 찾아보고 있어요.
GitHub에서 pull request 두 개가 기다리고 있어요.
비가 올 확률이 70퍼센트예요. 우산 챙기는 게 좋겠어요.
아이고, 그건 좀 속상했겠어요. 조금 쉬었다 할까요?
간단히 말하면 이래요. 앞쪽은 화면을 그리고, 뒤쪽은 데이터를 다뤄요. 둘이 약속한 모양으로 주고받아서, 한쪽을 고쳐도 다른 쪽은 그대로 쓸 수 있어요.
```

- [ ] **Step 2: 받기 전에 허락을 받는다.** "Supertonic 3 모델, Hugging Face `supertone-oss-archive/supertonic-3`, 약 400MB, 그리고 PyPI의 `supertonic` 패키지"라고 알리고 답을 기다린다. 패키지는 `voice/.venv`가 아니라 `spikes/voices/.venv`에 깐다. 허락하지 않으면 Supertonic을 빼고 간다.
- [ ] **Step 3: Supertonic 소리를 만든다.** 여자 목소리 `F1`~`F5`, `lang="ko"`, `total_steps=8`. 웃음 문장은 `<laugh>` 태그를 넣은 것도 만든다. 문장마다 만드는 시간과 CPU 사용률을 적는다.
- [ ] **Step 4: 클라우드 후보는 사용자가 웹에서 받는다.** ElevenLabs "Yunhae - Natural & Clear Female"(웃음 문장은 `[laughs]`, 모델은 v4 Turbo가 보이면 그것)와 타입캐스트에서 찾은 목소리로 같은 문장을 만들어 `spikes/voices/<후보>/01.mp3` 식으로 넣어 달라고 부탁한다. 결제나 API 키는 요구하지 않는다.
- [ ] **Step 5: 듣고 고르기.** `index.html`은 문장마다 후보를 나란히 재생한다. 사용자에게 자연스러움, 감정, 매일 듣기 괜찮은지를 묻는다.
- [ ] **Step 6: 고른 것(또는 "모두 아님")을 설계 5.3과 로드맵에 적고 커밋한다.** 클라우드를 골랐으면 "첫 소리까지의 시간은 ②-2에서 유료 키로 잰다"고 남긴다.

```bash
git add docs/roadmap.md docs/superpowers/specs/2026-12-14-haru-conversation-voice-design.md
git commit -m "docs(specs): record voice listening test"
```

### Task 3: 말 단위로 자르기

**Files:**
- Create: `voice/haru_voice/segmenter.py`
- Test: `voice/tests/test_segmenter.py`

**Interfaces:**
- Consumes: `recorder.rms`, `FRAME_SAMPLES`(480)
- Produces:

```python
START_FRAMES = 3; END_FRAMES = 30; MAX_FRAMES = 1000; LEAD_FRAMES = 10
VAD_ON = 0.5; VAD_OFF = 0.35

class StreamingVad:
    def __init__(self, session=None): ...       # None이면 faster_whisper.vad.get_vad_model().session
    def push(self, frame: np.ndarray) -> float  # 512 샘플이 모일 때마다 새로 계산, 마지막 확률을 돌려줌
    def reset(self) -> None

@dataclass(frozen=True)
class SpeechStart: seq: int; frames: list[np.ndarray]   # 말 앞 여유를 포함한 프레임
@dataclass(frozen=True)
class SpeechFrame: seq: int; frame: np.ndarray
@dataclass(frozen=True)
class SpeechEnd: seq: int; audio: np.ndarray

class Segmenter:
    def __init__(self, vad: Callable[[np.ndarray], float], threshold: Callable[[], float],
                 on_quiet: Callable[[float], None] = lambda r: None): ...
    def push(self, frame: np.ndarray) -> list[SpeechStart | SpeechFrame | SpeechEnd]
    def reset(self) -> None     # 모으던 말은 버린다. seq는 이어진다
```

- [ ] **Step 1: 실패하는 테스트.** 도우미: `loud()`=0.1로 채운 480 샘플, `quiet()`=0. 가짜 vad는 `1.0 if rms(f) > 0.05 else 0.0`, 문턱은 `lambda: 0.01`.

```python
def test_three_frames_start_and_thirty_quiet_frames_end():
    ev = run([quiet()] * 20 + [loud()] * 10 + [quiet()] * 30)
    assert [type(e) for e in ev if not isinstance(e, SpeechFrame)] == [SpeechStart, SpeechEnd]
    assert ev[0].seq == 1 and len(ev[0].frames) == LEAD_FRAMES + START_FRAMES

def test_two_loud_frames_are_not_speech():
    assert run([loud()] * 2 + [quiet()] * 40) == []

def test_pause_under_900ms_keeps_one_utterance():
    assert ends(run([loud()] * 5 + [quiet()] * 29 + [loud()] * 5 + [quiet()] * 30)) == [1]

def test_next_utterance_gets_next_seq():
    assert ends(run(([loud()] * 5 + [quiet()] * 30) * 2)) == [1, 2]

def test_splits_at_30s():
    ev = run([loud()] * 2500)
    assert ends(ev) == [1, 2] and all(e.audio.size == 1000 * 480 for e in ev if isinstance(e, SpeechEnd))
    assert starts(ev) == [1, 2, 3]          # 나뉜 뒤에는 앞 여유 없이 바로 이어진다

def test_loud_noise_that_is_not_voice_is_ignored():
    assert run([loud()] * 50, vad=lambda f: 0.1) == []

def test_voice_like_but_below_level_is_ignored():
    assert run([np.full(480, 0.005, "float32")] * 50, vad=lambda f: 1.0) == []

def test_quiet_frames_between_utterances_report_noise():   # on_quiet는 말하는 동안 불리지 않는다
    levels = []; run([quiet()] * 5 + [loud()] * 5, on_quiet=levels.append); assert len(levels) == 5

def test_reset_drops_open_utterance_and_keeps_counting(): ...   # loud*5, reset, loud*5+quiet*30 → ends == [2]

def test_streaming_vad_keeps_state_between_calls():
    # 가짜 onnx session이 받은 입력을 기록한다: input (1, 576) = 직전 64샘플 + 512샘플, h·c는 앞 호출의 출력
```

- [ ] **Step 2:** `.venv\Scripts\python -m pytest tests/test_segmenter.py -q` → `ModuleNotFoundError`로 실패.
- [ ] **Step 3: 구현.** 말 시작은 `vad >= VAD_ON`이고 `rms >= threshold()`인 프레임이 3개 이어질 때. 시작한 뒤에는 `vad >= VAD_OFF`만 본다(말끝이 작아져도 안 잘리게). `MAX_FRAMES`는 `SpeechEnd.audio` 길이 기준이라 앞 여유도 센다. `StreamingVad`는 `SileroVADModel.__call__`을 쓰지 않는다(부를 때마다 상태를 지운다). `session.run(None, {"input", "h", "c"})`를 직접 부르고 h·c(모양 `(1,1,128)`)와 마지막 64샘플을 간직한다.
- [ ] **Step 4:** 같은 명령 → 모두 통과. 이어서 진짜 모델로 `data/bench`의 녹음 한 개를 넣어 말 하나가 나오는지 손으로 본다.
- [ ] **Step 5: Commit** `feat(voice): split continuous audio into utterances`

### Task 4: 마이크 스레드와 다시 열기

**Files:**
- Modify: `voice/haru_voice/recorder.py`
- Create: `voice/haru_voice/session.py`
- Test: `voice/tests/test_recorder.py`, `voice/tests/test_session.py`

**Interfaces:**
- Consumes: `Segmenter`, `StreamingVad`, `PartialPump`, `speech_threshold`
- Produces:

```python
# Recorder
def open_stream(self, carry: bool) -> list[np.ndarray]   # carry면 쌓인 직전 소리 전부(약 2초), 아니면 0.5초. 마이크가 안 열리면 예외
def next_frame(self) -> Optional[np.ndarray]             # 1초 안에 안 오면 None
def close_stream(self) -> None
def reopen(self) -> None                                 # 스트림을 닫고 새로 연다. 실패하면 예외
def note_noise(self, level: float) -> None               # 잡음 바닥에 더한다
def threshold(self) -> float

# session.py
class UtteranceQueue:            # 여러 스레드에서 씀
    def put(self, seq: int, audio: np.ndarray) -> Optional[int]   # 5개가 차 있으면 가장 오래된 것을 버리고 그 seq
    def pop(self) -> Optional[tuple[int, np.ndarray]]
    def clear(self) -> None

class SessionLoop:
    def __init__(self, recorder, emit: Callable[[dict], None], on_audio: Callable[[int, np.ndarray], None],
                 vad_factory=StreamingVad, partial_factory=None, retry_wait: float = 1.0): ...
    active: bool                 # start 뒤 stop 전까지 True. pause 중에도 True
    def start(self, carry: bool) -> None   # 이미 켜져 있으면 아무 일 없음
    def stop(self) -> None                 # 스레드가 끝난 뒤 돌아온다. 모으던 말은 버린다
    def pause(self) -> None; def resume(self) -> None      # 받아쓰기("받아써줘") 녹음이 마이크를 쓰는 동안
```

내보내는 줄(`source`는 늘 `"session"`): `speechStart{seq}`, `partial{text,seq}`, `speechEnd{partial,seq}`. 실시간 글이 없어도 `speechEnd`는 `partial: ""`로 보낸다. 마이크를 잃으면 `sessionStatus{on:false,reason:"mic"}`.

- [ ] **Step 1: 실패하는 테스트.**

```python
def test_open_stream_carry_returns_everything_since_last_recording(): ...   # 60프레임 push → 60개
def test_open_stream_without_carry_returns_half_a_second(): ...             # 60프레임 push → PREROLL_FRAMES개
def test_note_noise_moves_the_floor(): ...  # 0.005를 300번 → threshold() == pytest.approx(0.015)

def test_queue_drops_oldest_after_five():
    q = UtteranceQueue(); assert [q.put(i, A) for i in range(1, 7)] == [None] * 5 + [1]; assert q.pop()[0] == 2

def test_carried_sound_is_heard_first(): ...            # carry 프레임 속 말이 seq 1로 나온다
def test_event_order_is_start_end_audio(): ...          # speechStart(1) → speechEnd(1) → on_audio(1)
def test_speech_end_without_partial_factory_has_empty_text(): ...
def test_stop_discards_open_utterance(): ...            # speechEnd도 on_audio도 없다
def test_pause_releases_mic_and_resume_takes_it_back(): ...
def test_reopens_then_reports_mic_lost():
    # next_frame이 None → reopen을 1초 간격으로 5번까지. 성공하면 계속, 다섯 번 실패하면 sessionStatus 한 번, active == False
def test_whisper_thread_is_never_waited_on(): ...       # on_audio는 큐에 넣기만: 100번 불려도 프레임을 잃지 않는다
```

- [ ] **Step 2:** `.venv\Scripts\python -m pytest tests/test_recorder.py tests/test_session.py -q` → 실패.
- [ ] **Step 3: 구현.** `MicBuffer`의 기존 큐(`begin`/`next`/`end`)를 그대로 쓴다. 큐가 열려 있는 동안 호출어 쪽으로 프레임이 안 가므로 "곁에 있는 동안 호출어 감지기는 쉰다"가 저절로 된다. 문턱값은 말과 말 사이에만 다시 읽는다. 말마다 `PartialPump`를 새로 만들고 말이 끝나면 `finish()`한다.
- [ ] **Step 4:** 같은 명령 → 통과. 이어서 `tests -q` 전체.
- [ ] **Step 5: Commit** `feat(voice): capture utterances on their own thread`

### Task 5: 음성 서버의 세션 명령

**Files:**
- Modify: `voice/haru_voice/server.py`, `voice/haru_voice/transcriber.py`, `voice/haru_voice/__main__.py`
- Test: `voice/tests/test_server.py`, `voice/tests/test_transcriber.py`

**Interfaces:**
- Consumes: `SessionLoop`, `UtteranceQueue`
- Produces:
  - 명령 `{"cmd":"session","on":bool,"carry":bool}` (`carry`가 없으면 false)
  - 응답 `sessionStatus{on}` (켜고 끌 때마다), `transcript{text,source:"session",seq,empty?}`. 새 `empty` 이유 `"dropped"`
  - `Transcriber.transcribe(audio, use_hints=True, log_text=True)`. `log_text=False`면 버린 환각의 글을 찍지 않는다
  - `run_server(..., session_factory: Optional[Callable[[emit, on_audio], SessionLoop]] = None)`. None이면 `sessionStatus{on:false,reason:"unavailable"}`

- [ ] **Step 1: 실패하는 테스트.**

```python
def test_session_on_reports_status_and_rests_wake(): ...    # sessionStatus on:true, wake.paused
def test_session_off_wakes_the_detector_again(): ...
def test_wake_recording_end_does_not_resume_wake_during_session(): ...
def test_session_command_waits_for_the_recording_under_way(): ...   # 녹음 중 on → transcript(wake) 다음에 sessionStatus
def test_utterances_are_transcribed_in_order_with_seq(): ...
def test_sixth_waiting_utterance_drops_oldest():
    # Whisper를 막아 두고 7개(1개는 처리 중): transcript seq=2가 text "" empty "dropped"로 나온다
def test_whisper_error_in_session_closes_the_seq(): ...     # error 줄이 아니라 transcript text "" empty "whisper_empty", 서버는 계속
def test_session_off_forgets_waiting_utterances(): ...
def test_any_listen_pauses_and_resumes_the_session(): ...   # 단축키·후속·받아쓰기 모두
def test_session_recordings_are_never_saved_as_clips(): ...
def test_session_text_never_reaches_stderr(capsys): ...     # 환각 문장을 주고 err에 그 글이 없는지
```

- [ ] **Step 2:** `.venv\Scripts\python -m pytest tests/test_server.py tests/test_transcriber.py -q` → 새 테스트 실패.
- [ ] **Step 3: 구현.** `on_audio`는 `UtteranceQueue.put` 뒤 `jobs`에 `("utterance", None)`을 넣는다. 받아쓰기는 지금처럼 메인 스레드만 한다(모델 하나). 세션 중에 온 `listen`은 종류와 상관없이 세션을 멈췄다가 잇는다(`MicBuffer.begin()`이 큐를 바꿔 세션 스레드의 프레임을 가져가기 때문). `record()`의 `finally`는 세션이 켜져 있으면 `wake.resume()`을 부르지 않는다. `sessionStatus{reason:"mic"}`로 세션이 스스로 끝나도 `wake.resume()`을 부른다. `__main__`은 `SessionLoop`을 만드는 함수를 넘긴다.
- [ ] **Step 4:** `.venv\Scripts\python -m pytest tests -q` → 전체 통과.
- [ ] **Step 5: 진짜 모델로 손 확인.** 같은 문장을 2초 간격으로 세 번 이어 붙인 wav를 `HARU_VOICE_FEED`로 주고 `python -m haru_voice`에 `{"cmd":"session","on":true}`를 넣는다. `transcript`가 `seq` 1·2·3으로 나오고 빠진 문장이 없어야 한다. `FeedRecorder`는 `open_stream` 때도 파일을 흘리게 고친다.
- [ ] **Step 6: Commit** `feat(voice): session command for continuous listening`

### Task 6: 앱 쪽 음성 연결

**Files:**
- Modify: `app/src/main/voice/voiceClient.ts`, `app/src/main/voice/heard.ts`, `app/src/renderer/{heardLine.ts,main.ts,overlay.css}`
- Test: `app/tests/voice/voiceClient.test.ts`, `heard.test.ts`, `app/tests/heardLine.test.ts`

**Interfaces:**
- Produces:

```ts
export type TranscriptSource = 'hotkey' | 'wake' | 'followup' | 'dictation' | 'session'
export type EmptyReason = 'no_speech_start' | 'whisper_empty' | 'hallucination' | 'dropped'
// VoiceEvent에 더함
| { type: 'speechStart'; seq: number }
| { type: 'sessionStatus'; on: boolean; reason?: string }
// partial·speechEnd·transcript에 seq?: number (source가 'session'일 때만 있음)
setSession(on: boolean, carry?: boolean): void   // 바라는 상태를 기억한다. ready면 바로 보낸다
export function isSessionEvent(e: VoiceEvent): boolean   // speechStart, sessionStatus, 또는 seq가 있는 것
// heard.ts
export type Heard = { text: string; final: boolean; note?: true }   // note: 하루의 짧은 안내
```

- [ ] **Step 1: 실패하는 테스트.**

```ts
test('session events carry seq and do not make the client busy', …)   // speechStart·transcript(session) 뒤 dictate()가 true
test('setSession sends the command once ready', …)                    // '{"cmd":"session","on":true,"carry":true}\n'
test('the same wish is not sent twice', …)
test('a restarted process gets the session again', …)                 // exit → 새 프로세스 ready → on:true, carry:false
test('retry keeps the session, pause and gaveUp forget it', …)
test('a session event without a valid seq is dropped', …)
test('isSessionEvent tells session partials and transcripts from the old ones', …)
test('heardFor says nothing for session events', …)          // 영상 소리의 실시간 글이 옛 길로 새지 않게
// heardLine
test('a note has no "들은 말" prefix and goes after 4 seconds', …)
test('a note does not replace the sentence of the result on screen', …)
```

- [ ] **Step 2:** `npx vitest run tests/voice/voiceClient.test.ts tests/voice/heard.test.ts tests/heardLine.test.ts` → 실패.
- [ ] **Step 3: 구현.** 세션 이벤트는 `busy`와 `following`을 건드리지 않는다. `sessionStatus{on:false, reason:"mic"}`이면 바라는 상태도 false로 바꾼다.
- [ ] **Step 4:** 같은 명령과 `npm run typecheck` → 통과.
- [ ] **Step 5: Commit** `feat(voice): session state in the voice client`

### Task 7: 듣기 상태, 명령 표, 말 고르기

**Files:**
- Create: `app/src/main/voice/session.ts`, `sessionPolicy.ts`, `sessionRoute.ts`
- Test: `app/tests/voice/session.test.ts`, `sessionPolicy.test.ts`, `sessionRoute.test.ts`

**Interfaces:**
- Produces:

```ts
// session.ts
export const FRESH_MS = 10_000
export type DismissWhy = 'said' | 'hotkey' | 'menu' | 'game' | 'lock' | 'sleep' | 'quit' | 'voice'
export class VoiceSession {
  constructor(deps: {
    now: () => number
    setListening: (on: boolean, carry: boolean) => void
    changed: (beside: boolean, why: DismissWhy | null) => void
  })
  get beside(): boolean
  summon(by: 'wake' | 'hotkey', bare: boolean): void  // wake는 carry true. 이미 곁에 있으면 첫 마디 창만 새로 연다
  called(): void                                      // 곁에서 "하루야"만 들림
  dismiss(why: DismissWhy): boolean                   // 곁에 없었으면 false, 아무 일 없음
  isFresh(startedAt: number): boolean
  useFresh(): void
}

// sessionPolicy.ts
export type SessionRisk = 'now' | 'judge' | 'confirm' | 'answer'
export const SESSION_RISK: Record<Intent['kind'], SessionRisk>
export function riskOf(i: Intent): SessionRisk        // docker는 list만 'now', start/stop은 'confirm'

// sessionRoute.ts
export type SessionRoute =
  | { kind: 'command'; text: string }                 // 하루에게 한 말
  | { kind: 'quiet'; text: string; intent: Intent; learned?: LearnedMatch }   // 호출어 없이 해도 되는 명령
  | { kind: 'answer'; text: string }
  | { kind: 'cancel' } | { kind: 'close' } | { kind: 'dismiss' } | { kind: 'called' }
  | { kind: 'hint'; hint: 'needWake' | 'cardNeedsWake' }
  | { kind: 'ignore'; reason: 'empty' | 'filler' | 'nothing to stop' | 'not for haru' }
export function isDismiss(text: string): boolean
export function routeSession(text: string, ctx: {
  fresh: boolean
  card: 'answerable' | 'waiting' | null
  match: (t: string) => Intent | null
  learned: (t: string) => LearnedMatch | null         // 배운 표현이 정확히 하나일 때만
}): SessionRoute
```

`SESSION_RISK` (설계 6.5의 표를 지금 있는 종류로 나눈 것):

| 값 | 종류 |
|---|---|
| `now` | launchApp openSite volume arrangeWindows checkPort showLogs showTestLogs showClaude showSchedule showTimers showWatches showRoutines showTasks recentFiles docker(list) |
| `judge` | openProject openFolder findFiles startServer runTests runBuild showMail media calc clipboard setReminder laterCommand watch askScreen spotifyPlay spotifyNow spotifySet learningStats voiceStats aiBudget showRules showMacros agentStatus |
| `confirm` | killPort stopServer restartServer stopTests closeApp typeText dictate pressControl chatMessage addEvent moveEvent deleteEvent addTask cancelTimer stopWatch delegate agentCancel remember forgetRule defineMacro forgetMacro defineRoutine forgetRoutine markGame gameMode integrationCall |
| `answer` | confirm choose misheard |

①-2에서는 `judge`와 `confirm`이 똑같이 "하루야"를 요구한다. 나눠 두는 것은 ②-2가 쓰기 위해서다.

- [ ] **Step 1: 실패하는 테스트.**

```ts
// session
test('an hour of silence does not send Haru back', …)
test('F8 opens a 10 second window for the first words', …)      // t+10_000 true, t+10_001 false, useFresh 뒤 false
test('words begun before the call are not fresh', …)
test('"하루야, 크롬 켜 줘" opens no fresh window', …)             // summon('wake', false)
test('dismiss stops listening once and says why', …)

// policy: 표가 허용하는 목록임을 못 박는다
test('only these kinds run without the wake word', () => {
  expect(Object.keys(SESSION_RISK).filter((k) => SESSION_RISK[k] === 'now').sort()).toEqual([…위 now 줄…])
})
test('docker start and stop are not immediate', …)

// route: [글, ctx, 결과]
const none = { fresh: false, card: null }
['', none, ignore empty]                       ['음…', none, ignore filler]
['하루야', none, called]                        ['하루야, 내일 일정 뭐야?', none, command '내일 일정 뭐야?']
['내일 날씨 어때', { fresh: true }, command]     ['내일 날씨 어때', none, ignore 'not for haru']
['크롬 켜줘', none, quiet launchApp]             ['3000번 포트 꺼줘', none, hint needWake]
['이거 뭐야', none, hint needWake]               ['하루야 3000번 포트 꺼줘', none, command]
['이제 가 봐', none, dismiss] ['들어가.', none, dismiss] ['이만 들어가', none, dismiss] ['하루야 이제 가 봐', none, dismiss]
['네이버 들어가줘', none, quiet openSite]         ['학교 가 봐', none, ignore]
['됐어', none, close]                           ['됐어', waiting, cancel]
['그만', none, ignore 'nothing to stop']         ['그만' '멈춰' '취소' '아니' , waiting, cancel]
['멈춰', none, hint needWake]                    ['하루야 멈춰', none, command '멈춰']
['네', answerable, answer]                      ['네', waiting, hint cardNeedsWake]   ['네', none, ignore]
['2번', answerable, answer]                     ['하루야, 응', waiting, command '응']
['아니, 디스코드', answerable, answer]           ['아니, 디스코드', waiting, hint cardNeedsWake]
['크롬 켜줘', waiting, hint needWake]            ['하루야 크롬 켜줘', waiting, command]
['하루아침에 다 됐어', none, ignore]
```

- [ ] **Step 2:** `npx vitest run tests/voice/session tests/voice/sessionPolicy tests/voice/sessionRoute` → 실패.
- [ ] **Step 3: 구현.** `routeSession` 순서: 빈 글 → "하루야" 떼기 → 돌려보내기 → 멈추는 말(위 표) → 하루에게 한 말(`fresh`거나 호출어) → 군말 → 카드 답(확인·선택·잘못 알아들었어·고치는 말 `matchCorrection`, 지금 후속 듣기와 같은 범위) → `riskOf`(카드가 있으면 `now`도 `needWake`). 군말(`음 어 아 흠 에`와 늘인 것)은 `fresh`보다 먼저 거른다. 문장부호와 띄어쓰기는 비교할 때 무시한다. 하루에게 한 말이고 카드가 없을 때의 "아니"는 `command`로 넘긴다(방금 쓴 배운 표현을 잊는 지금 기능).
- [ ] **Step 4:** 같은 명령과 `npm run typecheck` → 통과.
- [ ] **Step 5: Commit** `feat(voice): session state, risk table and routing`

### Task 8: 조용히 실행, 카드 취소, 판 닫기

**Files:**
- Modify: `app/src/main/orchestrator.ts`, `app/src/main/learn/history.ts`(출처에 `'session'`), `app/src/preload/{index.ts,index.d.ts}`, `app/src/renderer/main.ts`
- Test: `app/tests/orchestrator.test.ts`

**Interfaces:**
- Produces:

```ts
export type SpeechSource = 'hotkey' | 'wake' | 'followup' | 'session'
// riskOf(intent) !== 'now'거나 카드가 기다리면 아무것도 안 하고 'miss'
runQuiet(intent: Intent, text: string, learned?: LearnedMatch): Promise<'done' | 'miss'>
cancelCard(): Promise<boolean>     // 기다리는 카드가 없으면 false
closePanel(): void                 // Deps.close?.() → IPC 'haru:close' → 렌더러 clear()
```

- [ ] **Step 1: 실패하는 테스트.**

```ts
test('quiet run shows and logs like a rule command', …)            // source 'session', by 'rule'
test('quiet miss shows nothing and keeps the card', …)             // present 안 불림, waitingCard 그대로, 기록 없음
test('quiet launch falls back to the site of the same name', …)    // "유튜브 켜줘": 앱 없음 → 사이트
test('quiet run refuses a kind that is not immediate', …)          // killPort → 도구 안 불림
test('quiet run does nothing while a card waits', …)
test('a learned phrase counts as used and can be corrected', …)    // by 'learned', used(key), '아니, ○○' 됨
test('a learned phrase that misses quietly is not forgotten', …)   // 영상 소리가 배운 것을 지우지 않게
test('cancelCard answers no', …)
test('closePanel drops the copy button target and closes the overlay', …)
```

- [ ] **Step 2:** `npx vitest run tests/orchestrator.test.ts` → 실패.
- [ ] **Step 3: 구현.** `runQuiet`은 `runEarly`처럼 `guarded` 안에서 도구를 부르고, 배운 표현이면 `showLearned`로 보인다. 못 찾아도 이름 짐작·AI·후보 카드로 넘어가지 않는다.
- [ ] **Step 4:** 같은 명령과 `npm run typecheck` → 통과.
- [ ] **Step 5: Commit** `feat(orchestrator): quiet runs for wake-free speech`

### Task 9: 말마다 기억하는 창과 넘김 횟수

**Files:**
- Modify: `app/src/main/tools/listenTargets.ts`, `app/src/main/learn/voiceStats.ts`, 음성 상태 카드(`Orchestrator.showVoiceStats`)
- Test: `app/tests/tools/listenTargets.test.ts`, `app/tests/learn/voiceStats.test.ts`

**Interfaces:**
- Produces: `ListenTargets.begin(activate = true): number`, `ListenTargets.use(id: number): void`, `VoiceStat.ignored?: number`, `VoiceSummary.ignored: number`

- [ ] **Step 1: 실패하는 테스트.**

```ts
test('a new utterance does not move the target of the command under way', …)
// a=begin(false), captured(a, 메모장), use(a), b=begin(false), captured(b, 크롬) → current()는 메모장. use(b) → 크롬
test('using an id whose capture failed gives no target', …)
test('old captures are forgotten after eight', …)
test('an ignored line counts only in ignored', …)   // recordings·emptyRate·중앙값은 그대로
```

- [ ] **Step 2:** `npx vitest run tests/tools/listenTargets.test.ts tests/learn/voiceStats.test.ts` → 실패.
- [ ] **Step 3: 구현.** 최근 8개를 `Map`에 둔다. 하루 자신이 앞일 때 직전 창을 이어받는 규칙(`CARRY_OVER_MS`)은 그대로다. 카드에는 "넘긴 말 N개" 줄을 더하고 0이면 뺀다.
- [ ] **Step 4:** 같은 명령 → 통과(기존 테스트 포함).
- [ ] **Step 5: Commit** `feat(voice): per-utterance listen target and ignored count`

### Task 10: 세션 흐름

**Files:**
- Create: `app/src/main/voice/sessionRunner.ts`
- Test: `app/tests/voice/sessionRunner.test.ts`

**Interfaces:**
- Consumes: Task 6~9의 것, `SpeechTimer`, `pickAnswer`, `earlyIntent`, `splitWakeWord`
- Produces:

```ts
export const CARD_ANSWER_MS = 6_000; export const HINT_GAP_MS = 60_000; export const MAX_WAITING = 3
export class SessionRunner {
  constructor(deps: {
    now: () => number
    session: VoiceSession
    orch: Pick<Orchestrator, 'waitingCard' | 'runEarly' | 'dropEarly' | 'handleTranscript' | 'runQuiet' | 'cancelCard' | 'closePanel' | 'lastLogged' | 'lastEarly'>
    match: (t: string) => Intent | null
    learned: (t: string) => LearnedMatch | null
    targets: { begin: () => number; use: (id: number) => void }   // begin은 앞 창을 묻기까지 한다
    heard: (h: Heard | null) => void   // index가 숨긴 동안의 실시간 글을 막는다(heardFor와 같은 규칙)
    state: (s: 'idle' | 'listening') => void
    stats: (s: Omit<VoiceStat, 'at'>) => void
    notify: (text: string) => void
    log: (line: string) => void
  })
  onEvent(e: VoiceEvent): void      // seq가 있는 이벤트와 sessionStatus만
  cardOpened(byVoice: boolean): void // 세션 밖(첫 "하루야 …")에서 시킨 일 뒤에 index가 부름
  reacted(): void                   // 무언가 화면에 나옴(첫 반응 시간)
  clear(): void                     // 돌려보냄·죽음: 열린 말을 잊고 넘긴 횟수를 한 줄로 기록
}
```

- [ ] **Step 1: 실패하는 테스트** (가짜 시계, 가짜 orch).

```ts
test('commands run one at a time in spoken order', …)         // 첫 handleTranscript가 안 끝나면 둘째를 부르지 않는다
test('a fourth waiting command is refused with a heard line', …)   // "앞의 일을 하고 있어요"
test('stop words and card answers do not wait in line', …)
test('each command uses the window in front when it was spoken', …)
test('addressed speech goes to the orchestrator as wake with AI', …)   // { ai: true, source: 'wake' }
test('the first words after F8 count as addressed, the next do not', …)
test('fillers do not use up the first words', …)
test('yes within 6 s answers a card from addressed speech', …)
test('yes after 6 s, or to a card wake-free speech opened, needs the wake word', …)
test('a card opened by the answer itself can be answered again', …)
test('live text shows only for wake-word or fresh speech', …)
test('ignored speech leaves no text in log, stats or heard line', …)   // 모든 가짜의 호출 인자에 그 문장이 없는지
test('early run needs the wake word and nobody waiting before it', …)
test('two ears disagreeing keeps the card and asks again', …)          // 들은 말 줄 "다시 말해 주세요"
test('the wake word hint shows at most once a minute', …)              // "'하루야'를 붙여 말해 주세요"
test('a late yes is told how to answer', …)                            // "'하루야, 응'이라고 말해 주세요"
test('a dropped utterance closes its listening state', …)
test('mic loss dismisses and tells', …)    // sessionStatus mic → dismiss('voice'), "마이크가 끊겨서 듣기를 멈췄어요. 다시 불러 주세요"
test('a crash clears open utterances but stays beside', …)             // clear() 뒤 state idle, session.beside 그대로
test('dismissed while a command runs: the command still finishes', …)
```

- [ ] **Step 2:** `npx vitest run tests/voice/sessionRunner.test.ts` → 실패.
- [ ] **Step 3: 구현.** `command`와 `quiet`만 약속(Promise) 줄에 세운다. 카드 시각은 그 일이 끝나고 `waitingCard`가 새로 생긴 때이고, 답의 말 시작 시각(`speechStart`)이 카드 시각 이후이면서 6초 안이어야 `answerable`이다. 로그에는 종류와 이유만 적는다.
- [ ] **Step 4:** 같은 명령 → 통과.
- [ ] **Step 5: Commit** `feat(voice): run continuous listening utterances`

### Task 11: 부르기·돌려보내기 연결과 표시

이 태스크가 끝나면 지금 마이크로 계속 듣기가 된다.

**Files:**
- Create: `app/src/main/trayIcon.ts`, `app/tests/trayIcon.test.ts`
- Modify: `app/src/main/index.ts`, `menu.ts`, `store/jsonStore.ts`, `preload/*`, `renderer/{main.ts,overlay.css}`
- Test: `app/tests/menu.test.ts`, `app/tests/store/*`(기본값)

**Interfaces:**
- Produces: `Config.continuousListening: boolean`(기본 `true`), `MenuState.beside: boolean`, `MenuActions.dismiss: () => void`, IPC `haru:beside`(boolean) → 캐릭터 클래스 `beside`, `withDot(bitmap: Buffer, width: number, height: number): Buffer`(BGRA, 오른쪽 아래에 분홍 `#ff7eb0` 점)

- [ ] **Step 1: 실패하는 테스트.** 메뉴: 곁에 있을 때만 "돌려보내기"가 공통 메뉴의 첫 항목(우클릭·트레이 둘 다), 트레이의 "부르면 계속 듣기" 체크와 클릭. `withDot`: 오른쪽 아래 화소는 불투명한 분홍, 왼쪽 위 화소는 그대로, 원본 버퍼는 안 바뀜. 설정 기본값 `true`, 옛 config도 `true`.
- [ ] **Step 2:** `npx vitest run tests/menu.test.ts tests/trayIcon.test.ts tests/store` → 실패.
- [ ] **Step 3: `index.ts` 연결.**
  - `onVoice` 맨 앞: `if (isSessionEvent(e)) return runner.onEvent(e)`. 세션 이벤트는 지금의 `switch`(실시간 글, `speechTimer`, `routeTranscript`)에 닿지 않는다.
  - `wake` 출처의 `transcript`에 "하루야"가 있고 `continuousListening`이면 처리하기 전에 `session.summon('wake', 뒷말이 비었나)`. 뒷말이 `isDismiss`면 부르지 않고 넘긴다. "하루야"가 안 보이면 지금 길 그대로(곁에 오지 않음).
  - 곁에 있으면 `followUp.afterSpeech`를 부르지 않고 `runner.cardOpened(true)`를 부른다.
  - F8: 게임 모드·포기·준비 중 안내는 그대로. 그다음 `continuousListening`이면 곁에 없을 때 `summon('hotkey', true)`, 있을 때 `dismiss('hotkey')`. 꺼져 있으면 지금 길.
  - `powerMonitor`의 `lock-screen` → `dismiss('lock')`, `suspend` → `dismiss('sleep')`. 게임 모드 시작, `gaveUp`, `before-quit`도 해당 이유로.
  - `crashed`는 `runner.clear()`만. `present`는 `runner.reacted()`도 부른다.
  - `changed`: 트레이 아이콘과 툴팁("하루: 듣고 있어요"/"Haru"), 메뉴, `haru:beside`. 돌려보낸 이유가 `said`·`hotkey`·`menu`이고 카드가 없으면 말풍선 "쉬고 있을게요. 부르면 올게요". 잠금·절전으로 돌려보냈으면 `unlock-screen`·`resume` 때 `notifyWhenFree`로 "쉬고 있어요. 다시 불러 주세요"를 한 번 보인다.
  - 트레이에 체크 항목 "부르면 계속 듣기"(`continuousListening`)를 "호출어 듣기" 아래에 둔다. 끄면 곁에 있던 하루도 돌려보낸다.
- [ ] **Step 4: 캐릭터 표시.** `.character.beside`는 옅은 분홍 빛을 계속 낸다. `.listening`(말이 들리는 동안)은 지금처럼 더 밝아 구별된다. 숨긴 하루를 불러도 저절로 보이지 않는다.
- [ ] **Step 5:** `npm test`, `npm run typecheck`, `npx electron-vite build` → 통과.
- [ ] **Step 6: 개발 앱으로 확인 [사용자와 함께]** (`npm run dev`, 사용자 마이크 또는 `HARU_VOICE_FEED`). "하루야" → "크롬 켜 줘" → "왼쪽에 둬" → "하루야, 내일 일정 뭐야?" → "이제 가 봐". 중간에 앞말을 받아쓰는 동안 바로 이어 말해 빠지지 않는지, 숨긴 채 트레이 점이 보이는지, `continuousListening: false`에서 예전과 같은지 본다.
- [ ] **Step 7: Commit** `feat(voice): stay and listen until sent back`

### Task 12: Python이 앱의 마이크 소리를 받기 (Task 1 통과 시)

**Files:**
- Create: `voice/haru_voice/mic_pipe.py`
- Modify: `voice/haru_voice/__main__.py`
- Test: `voice/tests/test_mic_pipe.py`, `voice/tests/test_main.py`

**Interfaces:**
- Produces: `PipeRecorder(Recorder)`. `__init__(self, path: str, opener=open, sleep=time.sleep)`. 환경 변수 `HARU_MIC_PIPE`가 있으면 쓴다. `HARU_VOICE_FEED`가 있으면 그것이 먼저다.
- 소리 모양: 머리말 없이 16kHz 모노 int16 little-endian, 30ms = 960바이트씩.

- [ ] **Step 1: 실패하는 테스트.**

```python
def test_bytes_become_30ms_float_frames(): ...        # 조각이 960바이트 경계와 달라도 프레임이 맞다
def test_reconnects_when_the_pipe_closes(): ...       # 1초 간격으로 계속 다시 연결, record() 없이도 호출어 sink에 프레임이 간다
def test_record_without_frames_raises(): ...          # "마이크 입력이 멈췄어요"
def test_feed_mode_wins_over_pipe(): ...
```

- [ ] **Step 2:** `.venv\Scripts\python -m pytest tests/test_mic_pipe.py tests/test_main.py -q` → 실패.
- [ ] **Step 3: 구현.** `open(path, "rb", buffering=0)`로 `\\.\pipe\…`을 여는 읽기 스레드 하나가 `self._buffer.push`를 부른다. `reopen()`은 연결을 닫아 그 스레드가 다시 연결하게 한다.
- [ ] **Step 4:** `tests -q` 전체 통과.
- [ ] **Step 5: Commit** `feat(voice): take microphone audio from a pipe`

### Task 13: 숨은 소리 창 (Task 1 통과 시)

**Files:**
- Create: `app/src/main/voice/{micPipe.ts,micHealth.ts,micWindow.ts}`, `app/src/preload/audio.ts`, `app/src/renderer/{audio.html,audio.ts}`, `app/src/renderer/public/mic-worklet.js`
- Modify: `app/electron.vite.config.ts`, `app/src/main/index.ts`, `app/src/main/voice/voiceClient.ts`(`realVoiceProcess(voiceDir, env?: Record<string, string>)`), `app/src/main/store/jsonStore.ts`
- Test: `app/tests/voice/micPipe.test.ts`, `micHealth.test.ts`

**Interfaces:**
- Produces:

```ts
// Config: micPath: 'app' | 'python' (기본 'app')
export class MicPipe {
  readonly path: string                 // \\.\pipe\haru-mic-<무작위 16바이트 hex>
  start(): Promise<void>
  push(frame: Buffer): void             // 받는 쪽이 없거나 64KB 넘게 밀리면 버린다
  close(): void
}
export class MicHealth {                // 3초 동안 프레임이 없거나 창이 실패를 알리면 한 번의 실패
  constructor(deps: { now: () => number; reopen: () => void; fallBack: () => void })
  frame(): void; failed(reason: string): void; tick(): void; stop(): void
}
```

- [ ] **Step 1: 실패하는 테스트.**

```ts
test('frames go to the connected reader only', …)      // 두 번째 연결은 바로 끊는다
test('a slow reader loses frames, not memory', …)
test('first failure reopens, second falls back', …)    // 10분 동안 멀쩡하면 횟수를 지운다
test('no frames while stopped is no failure', …)       // 게임 모드
```

- [ ] **Step 2:** `npx vitest run tests/voice/micPipe.test.ts tests/voice/micHealth.test.ts` → 실패.
- [ ] **Step 3: 파이프와 상태 구현.**
- [ ] **Step 4: 소리 창.** `show: false`, `focusable: false`, `skipTaskbar: true`, `backgroundThrottling: false`, 파티션 `haru-audio`, `contextIsolation: true`. 이 창의 `media` 권한만 허락하고 기본 세션의 `media` 요청은 거절한다. `getUserMedia`는 Task 1에서 고른 값에 `channelCount: 1`, `noiseSuppression: false`, `autoGainControl: false`를 더한다. `AudioContext({ sampleRate: 16000 })`와 worklet이 480샘플씩 int16으로 묶어 IPC로 보낸다. 트랙이 `ended`이거나 `devicechange`가 오면 실패로 세지 않고 마이크를 다시 연다. CSP는 `script-src 'self'`.
- [ ] **Step 5: 연결.** `micPath`가 `'app'`이고 `HARU_VOICE_FEED`가 없을 때만 창과 파이프를 먼저 띄우고 `HARU_MIC_PIPE`를 넘겨 음성을 켠다. `fallBack`은 이번 실행 동안만 `'python'`으로 내리고 `voice.retry()`를 부르고 "마이크를 다른 방법으로 다시 열었어요"를 한 번 알린다(곁에 있던 상태는 이어진다). 게임 모드에서는 창과 파이프를 닫고, 끝나면 음성보다 먼저 연다.
- [ ] **Step 6:** `npm test`, `npm run typecheck`, `npx electron-vite build` → 통과. 빌드 결과(`loadFile` 길)에서도 마이크가 열리는지 `npm start`로 본다 **[사용자와 함께]**.
- [ ] **Step 7: 같은 문장 20개로 견준다 [사용자와 함께].** `micPath: "python"`과 `"app"`에서 호출어 깨기 성공 수, 받아쓴 글, 말 끝 → 받아쓰기 시간을 적는다. `app`이 뚜렷이 나쁘면 기본값을 `'python'`으로 두고 사용자에게 알린다.
- [ ] **Step 8: Commit** `feat(voice): open the microphone in a hidden Electron window`

### Task 14: 문서와 마지막 확인

**Files:**
- Modify: `docs/architecture/{voice,overlay,game-mode,README}.md`, `docs/roadmap.md`, `docs/superpowers/specs/2026-12-14-haru-conversation-voice-design.md`(6.2의 "멈춰", 6.5의 5번), `CLAUDE.md`(현재 상태)

- [ ] **Step 1: 문서.** `voice.md`에 두 상태, `session` 명령과 이벤트, 말 고르는 순서, 명령 표를 고치는 법(새 `Intent` 종류는 `SESSION_RISK`에 줄을 정해야 typecheck를 통과), 마이크 길을 적는다. `voice.md`와 `roadmap.md`가 가리키는 `plans/2026-12-10-haru-ear-speed.md`는 옮겨진 `plans/done/…`으로 고친다.
- [ ] **Step 2: 전체 검증.** 네 명령(Global Constraints)을 모두 돌리고 숫자를 적는다.
- [ ] **Step 3: 오래 켜 두기 [사용자와 함께].** 유튜브 한국어 영상을 10분 튼 채 곁에 두고, 실행된 명령 수, 뜬 안내 수, 음성 프로세스 메모리(시작·끝), CPU를 적는다. 목표: 명령 0개, 안내 10개 이하, 메모리가 계속 늘지 않음.
- [ ] **Step 4: 속도 [사용자와 함께].** 같은 명령 10개의 말 끝 → 실행 시간을 ① 기준(1.0초)과 견준다. 0.9초 쉼 때문에 느리게 느껴지면 값을 바꾸기 전에 사용자에게 묻는다.
- [ ] **Step 5: 사용자 확인 목록을 로드맵에 적는다.** 통화 10분, 스피커와 헤드폰, 이어 말하기, 잠금 뒤 다시 부르기, 마이크 뽑기, 하루 종일 켜 두기.
- [ ] **Step 6: Commit** `docs: describe continuous listening`
