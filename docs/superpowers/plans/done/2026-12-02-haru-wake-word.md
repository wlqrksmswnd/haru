# 하루 2단계: 호출어 "하루야" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 단축키 없이 "하루야"라고 부르면 하루가 깨어나 이어지는 명령을 듣고 처리한다. 평소 대화의 "하루"에는 깨지 않는다.

> **2026-12-04 변경:** 감지기를 openWakeWord 학습 분류기에서 sherpa-onnx 스트리밍 음성 인식으로 바꿨다(목표 미달). 이후 작업은 `2026-12-04-haru-wake-sherpa.md`. 아래 본문은 기록으로 둔다. 프로토콜·트레이·설정은 그대로다.

**Architecture:** 이미 계속 열려 있는 마이크 스트림(`recorder.py`)에서, 듣지 않는 동안의 프레임을 별도 스레드의 호출어 감지기로 보낸다. 감지기는 openWakeWord의 공용 특징 모델(melspectrogram, embedding)을 그대로 쓰고, 그 위에 **사용자 본인 녹음으로 학습한 작은 분류기(ONNX)**를 얹는다. 감지되면 Python이 Electron을 거치지 않고 바로 녹음을 시작해 `wake` → `listening` → `transcript{source:"wake"}`를 보낸다. Electron은 받아쓰기 앞부분에 "하루야"가 실제로 들어 있는지 한 번 더 확인하고(Whisper 2차 확인), 없으면 아무것도 띄우지 않는다.

**Tech Stack:** 기존 그대로 + `openwakeword` 0.6.0(onnx 추론, Windows는 tflite 미지원), `onnx`(분류기 내보내기), scikit-learn(학습, openwakeword 의존성으로 설치됨).

**Spec:** `docs/superpowers/specs/2026-12-01-haru-design.md` 5.1, 5.3. 관련 결정: `docs/superpowers/specs/2026-12-02-haru-settings-design.md` 4.3(듣기 단축키는 호출어 뒤에도 보조 수단으로 남음), 5.5 "호출어" 탭(켜기/끄기, 민감도는 5단계 설정 창에서 이 단계의 config 값을 그대로 씀).

### 왜 openWakeWord 공식 학습을 쓰지 않나 (2026-12-02 확인)

- 공식 학습 노트북은 영어 TTS로 만든 합성 음성으로 학습한다. README도 영어만 지원한다고 적고 있다. 한국어 "하루야" 합성 샘플을 만드는 경로가 없다.
- 본인 녹음으로 학습하는 공식 기능(custom verifier)은 **같은 문구의 기본 모델이 이미 있어야** 그 위에 얹을 수 있다. "하루야" 기본 모델은 없다.
- 그래서 openWakeWord에서는 언어와 상관없는 공용 특징 추출기(`AudioFeatures`, 2초 → `(16, 96)` 임베딩)만 빌리고, 분류기는 직접 학습한다. 결과 ONNX는 입력 `(1, 16, 96)`, 출력 `(1, 1)`이라서 openWakeWord `Model(wakeword_models=[path], inference_framework="onnx")`가 그대로 읽는다. 스트리밍 버퍼링도 `Model`이 해 준다.
- 결과적으로 **처음 모델은 사용자 본인 목소리에 맞춰진다.** 다른 사람이 쓰려면 자기 목소리로 녹음·학습해야 한다. 이건 5단계 호출어 탭으로 미룬다(로드맵 `[추가]`).

## Global Constraints

- Windows 11 전용, Python 3.12(`voice/.venv`), PowerShell 5.1. WSL 비지원.
- 호출어 감지는 **CPU**에서 돈다. 음성 인식(Whisper)은 지금처럼 GPU, 실패 시 CPU.
- 목표 성능(Task 3 평가로 확인): 따로 떼어 둔 "하루야" 녹음의 **90% 이상**에서 깨어남, 생활 소음·대화 녹음에서 **시간당 1회 이하** 오작동, 감지 스레드 CPU **전체의 5% 이하**.
- "하루"만, "오늘 하루", "하루 종일", "하루하루"에는 깨지 않는다(설계 5.3: 끝의 "야"까지 들어야 깸).
- 녹음 원본(`voice/data/`)은 커밋하지 않는다. 학습된 모델 `voice/models/haru_ya.onnx`만 커밋한다.
- 단축키(F8, 4단계에서 F7) 듣기는 그대로 동작한다. 호출어 모델이 없거나 로드에 실패해도 앱은 단축키 전용으로 정상 동작한다.
- 설정은 `config.json`의 **평평한 키** `wakeWordEnabled: boolean`(기본 `true`), `wakeThreshold: number`(기본 `0.5`, 0.05~0.95로 잘라 씀). `JsonStore`가 얕게 합치므로 중첩 객체를 쓰지 않는다.
- OS·외부 호출은 기존처럼 주입 가능하게. 단위 테스트는 실제 마이크·모델 없이 돈다.

## Review Focus

1. "하루야 서버 켜줘"를 한숨에 말함 → 받아쓰기 "하루야 서버 켜줘" → 앞의 호출어를 떼고 `startServer`. (Task 6 `splitWakeWord` 테스트)
2. TV·대화 소리에 잘못 깨어남 → 받아쓰기에 호출어가 없거나 비어 있음 → 말풍선 없이 대기로. (Task 6 `routeTranscript` 테스트)
3. 호출어로 녹음하는 중에 단축키를 누름 → 녹음이 하나 더 줄 서지 않고 "듣고 있어요". (Task 4 Python 테스트, Task 5 VoiceClient 테스트)
4. `haru_ya.onnx`가 없음(학습 전, 다른 PC) → `wakeStatus: unavailable`, 단축키는 정상, 트레이에 "호출어 (모델 없음)". (Task 4, Task 6 테스트)
5. 감지 직후 같은 소리에 다시 깨어남(녹음 끝나고 버퍼에 "하루야"가 남음) → 녹음 뒤 감지기 reset + 쿨다운 2초. (Task 2 `WakeGate` 테스트)

---

## 파일 구조

```
voice/
  requirements.txt              # + openwakeword==0.6.0, onnx
  haru_voice/wake.py            # Rechunker, WakeGate, OwwDetector, load_detector, save_clip
  haru_voice/recorder.py        # MicBuffer: preroll 약 2초 보관, 감지기로 프레임 전달
  haru_voice/server.py          # 이벤트 큐 + stdin 스레드, wake 명령, source 필드
  haru_voice/__main__.py        # 감지기 로드·연결
  haru_voice/train/record.py    # python -m haru_voice.train.record : 녹음 도우미
  haru_voice/train/train.py     # python -m haru_voice.train.train  : 학습 + 평가 + 내보내기
  haru_voice/train/export.py    # numpy MLP 가중치 → ONNX
  haru_voice/train/phrases.py   # 음성(negative) 녹음용 문장 목록
  models/haru_ya.onnx           # 커밋함
  data/                         # .gitignore. positive/ negative/ command/ ambient/ clips/
  tests/test_wake.py, test_export.py, test_server.py(확장), test_recorder.py(확장)
app/src/main/
  store/jsonStore.ts            # Config + wakeWordEnabled, wakeThreshold
  voice/voiceClient.ts          # wake·wakeStatus 이벤트, source, setWake, busy 보강
  voice/transcriptRoute.ts      # routeTranscript (새 파일)
  commands/wakeWord.ts          # splitWakeWord (새 파일)
  index.ts                      # 연결, 트레이 "호출어 듣기"
app/tests/ voice/transcriptRoute.test.ts, commands/wakeWord.test.ts, voice/voiceClient.test.ts(확장)
```

---

### Task 1: 스파이크 — openWakeWord가 이 PC에서 도는지, 직접 만든 ONNX를 읽는지

학습·연동을 시작하기 전에 막힐 수 있는 것을 먼저 확인한다. 이 Task의 결과가 기대와 다르면 **멈추고 사용자에게 보고**한다(아래 "실패 시").

**Files:**
- Create: `voice/haru_voice/train/__init__.py`, `voice/haru_voice/train/export.py`
- Modify: `voice/requirements.txt`, `.gitignore`(`voice/data/`)
- Test: `voice/tests/test_export.py`

**Interfaces:**
- Produces:
  - `export_mlp(weights: list[tuple[np.ndarray, np.ndarray]], frames: int, path: str) -> None` — 은닉층 ReLU, 마지막 sigmoid. 그래프: 입력 `"x"` float32 `(1, frames, 96)` → Flatten → (Gemm → Relu)* → Gemm → Sigmoid → 출력 `"score"` `(1, 1)`. 입력·출력 차원은 고정값(동적 차원 금지: openWakeWord가 `shape[1]`을 정수로 읽음).
  - `mlp_forward(weights, x: np.ndarray) -> np.ndarray` — 같은 계산의 numpy 버전(학습 평가와 테스트용).

- [ ] **Step 1: 설치** — Run: `cd voice; .venv\Scripts\pip install openwakeword==0.6.0 onnx` 후 `.venv\Scripts\python -c "import openwakeword.utils as u; u.download_models([])"`. Expected: 오류 없음, 패키지 `resources/models`에 `melspectrogram.onnx`, `embedding_model.onnx`. `requirements.txt`에 두 줄 추가.

- [ ] **Step 2: 실패하는 테스트 작성**

```python
def test_exported_onnx_matches_numpy(tmp_path):
    rng = np.random.default_rng(0)
    w = [(rng.normal(size=(16*96, 32)).astype("float32"), np.zeros(32, "float32")),
         (rng.normal(size=(32, 1)).astype("float32"), np.zeros(1, "float32"))]
    p = tmp_path / "m.onnx"
    export_mlp(w, frames=16, path=str(p))
    x = rng.normal(size=(1, 16, 96)).astype("float32")
    sess = onnxruntime.InferenceSession(str(p))
    assert sess.get_inputs()[0].shape == [1, 16, 96]
    assert sess.get_outputs()[0].shape == [1, 1]
    np.testing.assert_allclose(sess.run(None, {"x": x})[0], mlp_forward(w, x), rtol=1e-4)

def test_openwakeword_model_loads_exported_onnx(tmp_path):
    # 위와 같은 무작위 모델을 내보내고
    # Model(wakeword_models=[path], inference_framework="onnx")로 로드,
    # np.zeros(1280, np.int16)을 predict → 반환 dict의 키가 "m", 값이 0~1 float
```

- [ ] **Step 3: 실패 확인** — Run: `.venv\Scripts\python -m pytest tests/test_export.py -q` → FAIL (import error)
- [ ] **Step 4: `export_mlp`, `mlp_forward` 구현** — `onnx.helper`로 그래프를 직접 만든다(opset 13). sklearn `MLPClassifier`의 `coefs_`, `intercepts_`를 그대로 넣을 수 있는 모양.
- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 6: CPU 측정(수동)** — 마이크에서 1280샘플씩 읽어 위 무작위 모델로 `predict`를 60초 돌리는 일회용 스크립트(커밋 안 함, 스크래치에 둠). 작업 관리자 또는 `psutil`로 프로세스 CPU 확인. Expected: 전체 CPU의 5% 이하. 결과 수치를 이 계획 문서 Task 1 아래에 한 줄로 적는다.
- [ ] **Step 7: Commit** — `git add .gitignore voice && git commit -m "feat(voice): export small MLP wake word heads to ONNX for openWakeWord"`

- 측정 (2026-12-02): CPU 약 0.5% (코어 16개 기준, 1코어 환산 8.4%). 마이크 대신 무작위 int16 잡음을 80ms 간격으로 60초(750청크) 넣어 `predict`만 측정.

**실패 시:** openwakeword 설치·특징 모델 다운로드가 Windows에서 안 되거나, 직접 만든 ONNX를 `Model`이 읽지 못하거나, CPU가 5%를 크게 넘으면 다음 Task로 가지 말고 사용자에게 결과와 대안(예: `AudioFeatures`만 쓰고 분류기 추론은 onnxruntime으로 직접, 또는 다른 엔진)을 보고한다.

---

### Task 2: 감지기 부품 (wake.py)

**Files:**
- Create: `voice/haru_voice/wake.py`
- Test: `voice/tests/test_wake.py`

**Interfaces:**
- Consumes: Task 1의 ONNX 형식
- Produces:
  - `class Rechunker: __init__(size: int = 1280); push(frame: np.ndarray) -> list[np.ndarray]; reset()` — float32 [-1,1] 프레임(480샘플)을 받아 int16 `size`샘플 덩어리들을 돌려준다. 남는 샘플은 다음 push로 이월.
  - `class WakeGate: __init__(threshold: float, cooldown_s: float = 2.0); check(score: float, now: float) -> bool; set_threshold(t: float)` — score ≥ threshold이고 마지막 발동 뒤 cooldown이 지났으면 True.
  - `class WakeDetector(Protocol): feed(chunk: np.ndarray) -> float; reset() -> None` — chunk는 int16 1280샘플, 반환은 0~1 점수.
  - `class OwwDetector(WakeDetector)` — `openwakeword.Model(wakeword_models=[path], inference_framework="onnx")` 감쌈. `reset()`은 `Model.reset()`.
  - `load_detector(path: str) -> tuple[WakeDetector | None, str | None]` — 파일이 없으면 `(None, "model not found: <path>")`, 로드 예외면 `(None, "<예외 요약>")`. 죽지 않는다.
  - `save_clip(dir: str, audio: np.ndarray, score: float, now: float) -> str` — `wake-<YYYYmmdd-HHMMSS>-<score:.2f>.wav`(16kHz mono int16). 환경 변수 `HARU_WAKE_CLIPS`가 있을 때만 서버가 부른다(오인식 튜닝용 수집).
  - 상수 `DEFAULT_MODEL_PATH = <voice>/models/haru_ya.onnx`, 환경 변수 `HARU_WAKE_MODEL`로 바꿀 수 있음.

- [ ] **Step 1: 실패하는 테스트 작성**

```python
def test_rechunker_carries_remainder():
    r = Rechunker(1280)
    out = []
    for _ in range(8):                      # 480*8 = 3840 = 1280*3
        out += r.push(np.full(480, 0.5, "float32"))
    assert [c.shape for c in out] == [(1280,)] * 3
    assert out[0].dtype == np.int16 and out[0][0] == 16383

def test_rechunker_reset_drops_remainder():
    r = Rechunker(1280); r.push(np.zeros(480, "float32")); r.reset()
    assert r.push(np.zeros(800, "float32")) == []

def test_gate_threshold_and_cooldown():
    g = WakeGate(0.5, cooldown_s=2.0)
    assert g.check(0.4, 0.0) is False
    assert g.check(0.6, 0.0) is True
    assert g.check(0.9, 1.0) is False       # 쿨다운 중
    assert g.check(0.9, 2.1) is True

def test_load_detector_missing_file(tmp_path):
    det, reason = load_detector(str(tmp_path / "none.onnx"))
    assert det is None and "not found" in reason

def test_save_clip_writes_wav(tmp_path):
    # 0.5초 무음 저장 → 파일 존재, wave 모듈로 읽으면 16000Hz, 1채널, 8000프레임
```

- [ ] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests/test_wake.py -q` → FAIL
- [ ] **Step 3: 구현** — `float → int16`은 `np.clip(x, -1, 1) * 32767`을 `astype(np.int16)`. `OwwDetector.feed`는 `predict(chunk)`의 유일한 값.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(voice): wake word detector building blocks"`

---

### Task 3: 녹음 도우미와 학습 — `haru_ya.onnx` 만들기

사용자가 직접 참여하는 Task다. 녹음은 사용자가 하고, 구현자는 도구와 학습을 맡는다.

**Files:**
- Create: `voice/haru_voice/train/record.py`, `train.py`, `phrases.py`, `voice/models/haru_ya.onnx`
- Test: `voice/tests/test_train.py`

**Interfaces:**
- Consumes: `export_mlp`, `mlp_forward`(Task 1), `openwakeword.utils.AudioFeatures(inference_framework="onnx").embed_clips(x: int16 (N, 32000)) -> (N, 16, 96)`
- Produces:
  - 녹음 CLI: `python -m haru_voice.train.record positive|negative|ambient [--count N] [--minutes M]`
    - `positive`: 화면에 "하루야"를 보여 주고 Enter마다 2초 녹음, 기본 60개. 거리·크기·말투를 바꿔 가며 말하라고 안내 문구를 띄운다. `voice/data/positive/NNN.wav`. (최종 리뷰에서 바뀜: 명령을 붙인 녹음은 2초에 잘리고 말 끝 정렬이 명령 끝에 맞춰지므로 "하루야"만 녹음한다.)
    - `negative`: `phrases.py`의 문장(“하루” 포함 문장 위주: "오늘 하루 어땠어", "하루 종일 코딩했어", "하루만 기다려", "하루하루가 바빠", "하루", "하루 이틀", "아 루야", "하루요" 등 40개 이상 + 평소 명령문 "서버 켜줘" 등)을 하나씩 보여 주고 3초씩 녹음. `voice/data/negative/`, 명령문(`COMMAND_PHRASES`)은 `voice/data/command/`.
    - `ambient`: 아무 말 없이 M분 녹음. 1분마다 파일 하나로 바로 저장해 Ctrl+C로 멈춰도 남는다. 키보드 소리, 유튜브·음악·통화를 틀어 두라고 안내. `voice/data/ambient/`.
  - `python -m haru_voice.train.train [--out models/haru_ya.onnx]`
    - 데이터를 80/20으로 나눈다(녹음 파일 단위, 고정 시드).
    - 양성: 각 positive 녹음을 2초 창 끝 쪽에 "야"가 오도록 맞추고(끝 0.1~0.4초 무작위 이동), ambient 조각을 SNR 5~20dB로 섞고, 음량 0.5~1.5배. 원본 1개당 10개로 늘린다. 그중 30%는 "야" 뒤(창 끝까지 0.1~0.4초)를 학습용 명령 녹음의 앞부분으로 채운 한숨 양성("하루야, 서버 켜줘")이다.
    - 음성: negative·command 녹음과 ambient를 2초 창, 0.5초 간격으로 자른 것 전부 + `HARU_WAKE_CLIPS`로 모은 오인식 클립(`voice/data/clips/false/`가 있으면).
    - sklearn `MLPClassifier(hidden_layer_sizes=(64,), early_stopping=True)`, 양성 가중치는 클래스 비율로 맞춤.
    - 평가: 떼어 둔 양성의 감지율, 떼어 둔 ambient·negative를 0.08초 간격으로 훑었을 때 시간당 오작동 횟수(쿨다운 2초 적용)를 임계값 0.3/0.5/0.7별로 표로 출력.
    - `export_mlp`로 저장.
  - `class TrainReport: recall: dict[float, float]; false_per_hour: dict[float, float]`
  - `evaluate(scores_pos: np.ndarray, scores_neg_stream: np.ndarray, step_s: float, thresholds: list[float]) -> TrainReport`

- [ ] **Step 1: 실패하는 테스트 작성** (특징 추출 없이 점수 배열로 평가 로직만)

```python
def test_evaluate_counts_false_wakes_with_cooldown():
    neg = np.zeros(45000)                    # 45000 * 0.08초 = 1시간
    neg[[100, 105, 2000]] = 0.9              # 100과 105는 0.4초 차이 → 쿨다운으로 1회
    pos = np.array([0.9, 0.8, 0.2, 0.6])
    rep = evaluate(pos, neg, step_s=0.08, thresholds=[0.5, 0.7])
    assert rep.false_per_hour[0.5] == pytest.approx(2.0)
    assert rep.recall[0.5] == 0.75 and rep.recall[0.7] == 0.5

def test_augment_keeps_length_and_range():
    # augment_positive(np 2초 float, ambient 10초, rng) → 길이 32000, |x| <= 1
```

- [ ] **Step 2: 실패 확인 → 구현 → 통과 확인** — `.venv\Scripts\python -m pytest tests/test_train.py -q`
- [ ] **Step 3: 사용자 녹음** — 사용자에게 아래 세 명령을 순서대로 실행해 달라고 요청하고 기다린다(합쳐서 약 20분).

```powershell
.venv\Scripts\python -m haru_voice.train.record positive
.venv\Scripts\python -m haru_voice.train.record negative
.venv\Scripts\python -m haru_voice.train.record ambient --minutes 10
```

- [ ] **Step 4: 학습** — Run: `.venv\Scripts\python -m haru_voice.train.train`. Expected: 평가 표에서 기본 임계값 0.5가 감지율 ≥ 90%, 오작동 ≤ 1회/시간. 못 미치면 더 나은 임계값을 고르고 config 기본값(`wakeThreshold`)에 반영한다. 어느 임계값도 둘을 동시에 만족하지 못하면 표를 사용자에게 보여 주고 녹음을 더 할지 상의한다.
- [ ] **Step 5: Commit** — `git add voice/haru_voice/train voice/tests/test_train.py voice/models/haru_ya.onnx && git commit -m "feat(voice): wake word recording/training tools and first haru_ya model"` (녹음 파일은 `.gitignore`로 빠짐 — `git status`로 `voice/data`가 안 올라갔는지 확인)

---

### Task 4: 음성 서버에 상시 감지 붙이기

**Files:**
- Modify: `voice/haru_voice/recorder.py`, `server.py`, `__main__.py`
- Test: `voice/tests/test_server.py`, `voice/tests/test_recorder.py`

**Interfaces:**
- Consumes: Task 2의 `Rechunker`, `WakeGate`, `WakeDetector`, `load_detector`, `save_clip`
- Produces (프로토콜 추가, 기존 줄은 그대로):
  - 입력 `{"cmd":"wake","enabled":bool,"threshold":float}` → 항상 `wakeStatus`로 답함.
  - 출력 `{"type":"wakeStatus","state":"on"|"off"|"unavailable","reason"?:str}` — 시작 시 `ready` 바로 뒤에 한 번(기본 상태 `off`; Electron이 config로 `wake` 명령을 보내 켠다), 그리고 `wake` 명령마다. 감지기가 없으면 enabled여도 `unavailable` + reason.
  - 출력 `{"type":"wake","score":float}` → 곧바로 `listening` → `transcript`.
  - `transcript`에 `"source":"hotkey"|"wake"` 추가.
  - 녹음 중(호출어·단축키 무관) 들어온 `listen`은 **버린다**(아무것도 출력 안 함). Electron이 이미 `busy`로 막지만 경쟁 상태를 Python에서도 막는다.
- `MicBuffer(preroll_frames=67)` (약 2초. 최종 리뷰에서 50→67), `begin(preroll_frames: int) -> list[np.ndarray]`(뒤쪽 n개만), `set_wake_sink(cb: Callable[[np.ndarray], None] | None)` — 듣지 않는 동안 push된 프레임을 sink에도 넘긴다. sink는 큐에 넣기만 하고 곧바로 돌아와야 한다(오디오 콜백 스레드).
- `Recorder.record(preroll_frames: int = PREROLL_FRAMES, wake: bool = False) -> np.ndarray`. 상수 `HOTKEY_PREROLL_FRAMES = 16`(0.5초, 지금과 같음), `WAKE_PREROLL_FRAMES = 67`(약 2초: 받아쓰기에 "하루야"가 들어가게 해서 Electron이 2차 확인). (최종 리뷰에서 추가) `wake=True`면 직전 소리를 `trim_wake_preroll`로 발동 지점에서 끝나는 말 덩어리(사이 무음 150ms까지 허용) + 앞 0.2초로 다듬고, 말 시작은 5프레임(150ms) 이상 이어진 소리로만 판단한다.
- `run_server(stdin, stdout, recorder, transcriber, wake: WakeLoop | None = None)`.
  - 구조: stdin 읽기 스레드와 `WakeLoop` 스레드가 하나의 `queue.Queue`에 일을 넣고, 메인 스레드가 하나씩 처리한다. `_emit`은 lock으로 감싼다.
  - `class WakeLoop: __init__(detector: WakeDetector, gate: WakeGate, on_wake: Callable[[float], None], clock=time.monotonic); feed(frame); pause(); resume()` — `resume()`은 detector·Rechunker reset 후 재개. 메인 스레드는 녹음 전에 `pause()`, 인식이 끝나면 `resume()`.
  - 프레임은 `MicBuffer` sink → `WakeLoop`의 자체 큐(최대 100프레임, 넘치면 오래된 것 버림) → 감지 스레드에서 `feed`.

- [ ] **Step 1: 실패하는 테스트 작성** (가짜 감지기와 가짜 녹음기로)

```python
def test_wake_status_after_ready_and_on_wake_cmd():
    # wake=WakeLoop(FakeDetector) 주고 '{"cmd":"wake","enabled":true,"threshold":0.6}' → 
    # [ready, wakeStatus off, wakeStatus on]
def test_wake_cmd_without_detector_is_unavailable():
    # wake=None, enabled true → {"type":"wakeStatus","state":"unavailable","reason":...}
def test_wake_triggers_listen_with_wake_source_and_preroll():
    # FakeDetector가 0.9를 돌려주게 하고 프레임 하나 feed →
    # 출력 [..., wake{score:0.9}, listening, transcript{text, source:"wake"}],
    # FakeRecorder.record가 preroll_frames=WAKE_PREROLL_FRAMES로 불림
def test_hotkey_listen_has_hotkey_source():
def test_listen_during_recording_is_dropped():
    # FakeRecorder.record가 Event를 기다리게 막아 두고 listen 두 번 → transcript 한 번만
def test_detection_paused_while_recording_and_reset_after():
    # 녹음 중 feed된 프레임은 detector에 안 감, 녹음 끝나면 detector.reset() 호출됨
def test_disabled_wake_ignores_high_scores():
```

`test_recorder.py`에 추가:
```python
def test_begin_returns_last_n_preroll_frames():
    b = MicBuffer(preroll_frames=50)
    for i in range(60): b.push(np.full(480, i, "float32"))
    assert [f[0] for f in b.begin(16)] == list(range(44, 60))
def test_sink_gets_frames_only_while_not_listening():
```

- [ ] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests -q` → 새 테스트 FAIL, 기존 테스트는 구조 변경 뒤에도 통과해야 함.
- [ ] **Step 3: 구현** — `__main__.py`: `load_detector(os.environ.get("HARU_WAKE_MODEL", DEFAULT_MODEL_PATH))` → 실패 이유는 stderr에 한 줄, `WakeLoop`는 감지기가 있을 때만 만든다. `HARU_WAKE_CLIPS`가 있으면 발동할 때마다 직전 2초를 `save_clip`. 감지 점수는 발동할 때만 stderr에 남긴다(`[haru_voice] wake 0.87`).
- [ ] **Step 4: 통과 확인** — `.venv\Scripts\python -m pytest tests -q` → 전부 PASS
- [ ] **Step 5: 수동 확인** — `.venv\Scripts\python -m haru_voice` 실행, `{"cmd":"wake","enabled":true,"threshold":0.5}` 입력 후 "하루야 포트 3000 확인해줘" → `wake`, `listening`, `transcript`(source wake, 텍스트에 "하루야"가 들어 있음). "오늘 하루 종일 바빴어" → 아무 출력 없음.
- [ ] **Step 6: Commit** — `git commit -am "feat(voice): always-on wake word detection in the voice service"`

---

### Task 5: VoiceClient와 설정

**Files:**
- Modify: `app/src/main/voice/voiceClient.ts`, `app/src/main/store/jsonStore.ts`
- Test: `app/tests/voice/voiceClient.test.ts`, `app/tests/store/jsonStore.test.ts`

**Interfaces:**
- Consumes: Task 4 프로토콜
- Produces:
```ts
// jsonStore.ts
export type Config = { /* 기존 */ wakeWordEnabled: boolean; wakeThreshold: number }
// DEFAULT_CONFIG: wakeWordEnabled true, wakeThreshold 0.5 (Task 3에서 바꿨으면 그 값)
export function clampThreshold(n: unknown): number  // 숫자가 아니면 0.5, 0.05~0.95로 자름

// voiceClient.ts
export type TranscriptSource = 'hotkey' | 'wake'
export type WakeState = 'on' | 'off' | 'unavailable'
export type VoiceEvent =
  | /* 기존 */ ...
  | { type: 'transcript'; text: string; source: TranscriptSource }   // source 없으면 'hotkey'
  | { type: 'wake'; score: number }
  | { type: 'wakeStatus'; state: WakeState; reason?: string }
export type WakeSettings = { enabled: boolean; threshold: number }
// constructor opts에 wakeSettings?: () => WakeSettings 추가.
// ready를 받을 때마다(재시작 포함) {"cmd":"wake",...}를 보낸다.
setWake(s: WakeSettings): void   // ready면 바로 보냄, 아니면 다음 ready 때 opts.wakeSettings가 보냄
get wakeState(): WakeState        // 마지막 wakeStatus, 처음엔 'off'
```
- `busy`는 `wake`·`listening` 이벤트에서도 true, `transcript`·`error`·재시작에서 false.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test('ready sends wake settings from opts')               // written에 {"cmd":"wake","enabled":true,"threshold":0.5}
test('wake settings are re-sent after a crash restart')
test('setWake before ready is not written; after ready it is')
test('wake event parsed and marks busy: listen() returns false until transcript')
test('transcript without source defaults to hotkey; source wake kept')
test('wakeStatus updates wakeState; malformed state ignored')
test('clampThreshold: "x"→0.5, 0→0.05, 2→0.95, 0.3→0.3')
test('old config.json without wake keys gets defaults')     // JsonStore 기본값 합치기
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/voice tests/store` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: Commit** — `git commit -am "feat(voice): wake events, settings and busy tracking in voice client"`

---

### Task 6: 호출어 2차 확인, 연결, 트레이

**Files:**
- Create: `app/src/main/commands/wakeWord.ts`, `app/src/main/voice/transcriptRoute.ts`
- Modify: `app/src/main/index.ts`
- Test: `app/tests/commands/wakeWord.test.ts`, `app/tests/voice/transcriptRoute.test.ts`

**Interfaces:**
- Consumes: Task 5의 `VoiceEvent`, `VoiceClient.setWake`, `wakeState`, `Config`
- Produces:
```ts
// wakeWord.ts — Whisper가 적은 호출어를 앞에서 떼어 냄
export function splitWakeWord(text: string): { heard: boolean; rest: string }
// 앞 공백·문장부호 무시, 문장 맨 앞 /^(하루|아루|하로)\s*[야아](?=$|[\s,.!?~])[\s,.!?~]*/ 이면 heard, 나머지가 rest.
// 뒤에 한글이 바로 붙으면 호출어가 아니다("하루아침에").
// 정규식의 변형 목록은 실제 받아쓰기를 보며 늘린다(Task 6 Step 6).

// transcriptRoute.ts
export type Route = { kind: 'handle'; text: string } | { kind: 'ignore'; reason: string }
export function routeTranscript(text: string, source: TranscriptSource): Route
// hotkey → 언제나 handle(text) (빈 문자열 포함: 기존 "잘 못 들었어요" 유지)
// wake  → 호출어 없음 → ignore('no wake word'), 호출어만 있고 rest 빔 → ignore('nothing after wake word'),
//          그 외 → handle(rest)
```
- `index.ts`
  - `onVoice`: `wake` → `setState('listening')`. `transcript` → `routeTranscript`; `ignore`면 `setState('idle')` + `console.log('[haru] wake ignored: <reason> <text>')`, 말풍선 없음. `handle`이면 지금처럼 `orch.handleTranscript(text)`. `wakeStatus` → 트레이 메뉴 다시 그림. `unavailable`이면 이유를 console에만 남긴다(말풍선 없음: 학습 전 사용자에게 매번 뜨면 거슬림).
  - `VoiceClient` opts `wakeSettings: () => ({ enabled: config.wakeWordEnabled, threshold: clampThreshold(config.wakeThreshold) })`.
  - 트레이에 체크 항목 **"호출어 듣기"** (`type: 'checkbox'`, `checked = config.wakeWordEnabled`). 누르면 config 저장 + `voice.setWake`. `wakeState === 'unavailable'`이면 `enabled: false`, 라벨 "호출어 (모델 없음)". 4단계에서 트레이·우클릭 메뉴를 하나로 합칠 때 이 항목도 그 목록에 넣는다.
  - 단축키 핸들러는 그대로(“듣고 있어요”는 호출어 녹음 중에도 동작: VoiceClient busy 덕분).

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
test.each([
  ['하루야 서버 켜줘', true, '서버 켜줘'],
  ['하루야, 3000번 포트 확인해줘.', true, '3000번 포트 확인해줘.'],
  ['  하루 야 로그 보여줘', true, '로그 보여줘'],
  ['하루아 서버 꺼줘', true, '서버 꺼줘'],
  ['하루야', true, ''],
  ['오늘 하루 종일 바빴어', false, '오늘 하루 종일 바빴어'],
  ['하루 종일 코딩했어', false, '하루 종일 코딩했어'],
  ['하루하루가 바빠', false, '하루하루가 바빠'],
  ['하루아침에 다 바뀌었어', false, '하루아침에 다 바뀌었어'],
  ['서버 켜줘', false, '서버 켜줘'],
])('splitWakeWord(%s)', (t, heard, rest) => expect(splitWakeWord(t)).toEqual({ heard, rest }))

test('hotkey empty → handle "" (orchestrator says 잘 못 들었어요)')
test('wake without wake word → ignore')
test('wake with only wake word → ignore')
test('wake "하루야 서버 켜줘" → handle "서버 켜줘", and matchIntent of it is startServer')
```

- [ ] **Step 2: 실패 확인 → 구현 → 통과 확인** — `npx vitest run tests/commands/wakeWord.test.ts tests/voice`
- [ ] **Step 3: 전체 검증** — `npm test`, `npm run typecheck`, `npx electron-vite build` 모두 통과.
- [ ] **Step 4: Commit** — `git commit -am "feat: wake word routing, Whisper second check and tray toggle"` (새 파일은 `git add` 먼저)
- [ ] **Step 5: 수동 E2E** — `npm run dev` 후 확인 목록:
  - "하루야" (잠깐 쉬고) "3000번 포트 쓰고 있어?" → 빛남 → 말풍선.
  - "하루야 서버 켜줘"를 한숨에 → 확인 카드 또는 실행.
  - 옆에서 "오늘 하루 종일 바빴어", "하루만 기다려 줘" → 반응 없음.
  - 호출어로 듣는 중에 F8 → "듣고 있어요", 녹음은 하나만.
  - 트레이 "호출어 듣기" 끄기 → "하루야"에 반응 없음, F8은 동작. 다시 켜기 → 반응.
  - `HARU_WAKE_MODEL`을 없는 경로로 두고 실행 → 트레이 "호출어 (모델 없음)", F8 정상, 말풍선 없음.
  - 유튜브 영상을 30분 틀어 두고 오작동 횟수 세기(1회 이하 목표).
- [ ] **Step 6: 튜닝 기록** — 수동 확인 중 `[haru] wake ignored` 로그와 실제 받아쓰기를 보고 `splitWakeWord` 변형이나 `wakeThreshold` 기본값을 고쳤다면 테스트 케이스를 더하고 커밋. 오작동이 많으면 `HARU_WAKE_CLIPS`로 모은 클립을 `voice/data/clips/false/`로 옮겨 Task 3 학습을 다시 돌린다.
- [ ] **Step 7: 문서** — `CLAUDE.md`의 "현재 상태"를 "2단계(호출어) 완료. 다음은 3단계(AI와 기억)"로, 구조 절의 프로토콜 설명에 `wake`·`wakeStatus`·`source`와 학습 명령(`python -m haru_voice.train.record|train`)을 더한다. 로드맵 2단계 줄에 "(완료)"를 적는다. Commit: `docs: wake word phase done`.
