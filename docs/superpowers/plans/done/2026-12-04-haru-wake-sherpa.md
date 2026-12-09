# 하루 2단계 변경: 호출어 감지를 sherpa-onnx 스트리밍 인식으로 바꾸기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 감지 성능이 목표에 못 미친 openWakeWord+직접 학습 분류기를, 한국어 스트리밍 음성 인식(sherpa-onnx zipformer)이 "하루야"를 받아쓰면 깨어나는 방식으로 바꾼다. 나머지 흐름(녹음 → Whisper → Electron)은 그대로 둔다.

**Architecture:** `WakeLoop`(server.py)는 `WakeDetector` 프로토콜(`feed(int16 1280샘플) -> float`, `reset()`)만 안다. 이 프로토콜을 따르는 `SherpaDetector`를 만들어 `OwwDetector` 자리에 넣는다. 내부는 시험 도구에서 검증한 `Spotter`(부분 결과에 "하루야"가 나오면 감지, "하루 / 야"로 끊기면 1.5초 안에 이어 붙임)다. 감지는 1.0, 아니면 0.0을 돌려주므로 `WakeGate`의 쿨다운은 그대로 쓰인다. Electron 2차 확인은 "호출어가 없으면 버림"에서 "있으면 떼고, 없어도 명령으로 처리"로 완화한다(sherpa가 이미 "야"까지 확인했으므로).

**Tech Stack:** 기존 + `sherpa-onnx`(2.0.1로 측정), 모델 `sherpa-onnx-streaming-zipformer-korean` int8(약 160MB, 커밋하지 않고 받는 도구로 받음).

**Spec:** `docs/superpowers/specs/2026-12-01-haru-design.md` 4절 표(호출어: CPU에서 상시 실행, 무료), 5.3(끝의 "야"까지 들어야 깸, 단축키 병행). 이전 계획 `docs/superpowers/plans/done/2026-12-02-haru-wake-word.md`(Task 4~6의 프로토콜·트레이·설정은 그대로 유지).

### 왜 바꾸나 (2026-12-03~04 측정)

| 방식 | 감지 | 오작동 |
|---|---|---|
| openWakeWord + 내 녹음 MLP (문턱 0.9) | 녹음 55개 창 60% | 공개 검증 10.7시간에서 시간당 2.4회 |
| 위 + edge-tts 합성 데이터 | 42~80% | 시간당 11~37회 |
| **sherpa 핫워드(점수 2.0), 녹음 파일** | 60개 중 44개(73%) | 생활 소음 20분 0회, 헷갈리는 말·명령 47개 중 3개 |
| **sherpa 실시간 시험(`live_wake`)** | 29번 중 26번(90%). 놓친 3번은 모두 "하루 / 야" 끊김 → 이어 붙이기로 고침(b7d539b) | 유튜브·음악 약 2시간 0회 |

CPU는 코어 하나의 약 10%(1스레드, 처리 시간 비율 0.09~0.1)다. 이 결과를 근거로 감지 방식을 바꾼다. 학습 방식의 개선안(분류기 구조, 손실 가중치, PitchShift·TimeStretch 등)은 대안으로 로드맵에 적어 둔다(Task 4).

## Global Constraints

- Windows 11 전용, Python 3.12(`voice/.venv`), PowerShell 5.1. WSL 비지원.
- 호출어 감지는 **CPU 1스레드**(`num_threads=1`, `provider="cpu"`). Whisper는 지금처럼 GPU, 실패 시 CPU.
- 인식기 설정은 시험 도구에서 잰 값 그대로: `decoding_method="modified_beam_search"`, 핫워드 `하루야` 점수 `2.0`, `modeling_unit="cjkchar"`, 끝점 `rule1 1.2 / rule2 0.5 / rule3 8.0`, 이어 붙이기 `CARRY_SECONDS = 1.5`.
- 목표(Task 4 수동 확인): 실시간 "하루야" 20번 중 18번 이상 감지, 영상·음악 틀어 둔 1시간 오작동 1회 이하, 감지 스레드 CPU 전체의 5% 이하.
- "오늘 하루", "하루 종일", "하루하루"에는 깨지 않는다(설계 5.3).
- 모델 파일은 **커밋하지 않는다**(`.gitignore`의 `voice/models/ko-zipformer/`). 받는 도구로 받는다.
- 모델이 없거나 로드에 실패해도 앱은 단축키 전용으로 정상 동작한다(`wakeStatus: unavailable`, 이유는 console에만).
- 프로토콜(`wake`, `wakeStatus`, `transcript.source`)과 설정 키(`wakeWordEnabled`, `wakeThreshold`)는 바꾸지 않는다.
- 단위 테스트는 실제 마이크·모델 없이 돈다(가짜 인식기).

## Review Focus

1. "하루"와 "야" 사이에 쉬어서 끊김 → 1.5초 안이면 감지, 넘으면 감지 안 함. (Task 2 Spotter 테스트, 기존 것 이전)
2. Whisper가 호출어를 다르게 받아씀("아로야 서버 켜줘", "서버 켜줘") → 명령으로 처리. 받아쓰기가 비었거나 호출어만 있으면 지금처럼 버림. (Task 3 `routeTranscript` 테스트)
3. 모델 폴더가 없거나 파일 일부(encoder 등)가 없음 → `(None, 이유)`, 이유에 받는 명령이 들어 있음. (Task 2 `load_detector` 테스트)
4. 감지 → 녹음 → `resume()` 뒤 같은 소리로 다시 감지 → `reset()`이 스트림과 이어 붙이기 상태를 모두 비움. (Task 2 `SherpaDetector` 테스트)
5. "오늘 하루 종일"처럼 "하루"로 끝나지 않는 문장 뒤의 "야" → 이어 붙이지 않음. (Task 2 Spotter 테스트, 기존 것 이전)

---

## 파일 구조

```
voice/
  haru_voice/wake.py              # OwwDetector·특징 모델 안내 → Spotter, load_recognizer, SherpaDetector, load_detector(dir)
  haru_voice/fetch_model.py       # 새 파일: python -m haru_voice.fetch_model (모델 받기·검증)
  haru_voice/__main__.py          # DEFAULT_MODEL_DIR, HARU_WAKE_MODEL은 폴더 경로
  haru_voice/train/live_wake.py   # Spotter·load_recognizer를 wake.py에서 가져다 씀
  requirements.txt                # + sherpa-onnx
  tests/test_wake.py              # Spotter 테스트 이전, SherpaDetector·load_detector 테스트
  tests/test_fetch_model.py       # 새 파일
  tests/test_live_wake.py         # 삭제(테스트는 test_wake.py로)
app/src/main/voice/transcriptRoute.ts   # 호출어 없어도 handle
app/tests/voice/transcriptRoute.test.ts
```

`train/`의 학습 도구(record, train, export, fetch_negatives, synth)와 `openwakeword`·`onnx`·`scikit-learn`·`edge-tts` 의존성은 대안 보관용으로 남긴다. 하루 실행 경로에서는 더 이상 쓰지 않는다.

---

### Task 1: 모델 받기 도구

**Files:**
- Create: `voice/haru_voice/fetch_model.py`, `voice/tests/test_fetch_model.py`
- Modify: `voice/requirements.txt`(`sherpa-onnx` 추가)

**Interfaces:**
- Produces:
  - `MODEL_DIR: Path` = `voice/models/ko-zipformer`
  - `MODEL_URL: str`, `MODEL_FILES: dict[str, str]`(받은 뒤 남길 파일 이름 → sha256)
  - `install(archive: Path, dest: Path) -> None`: tar.bz2에서 `MODEL_FILES`에 있는 이름만 꺼내 `dest`에 둔다(폴더 구조 무시, 이름으로 찾음). sha256이 다르면 `ValueError`, `dest`에는 아무것도 남기지 않는다(임시 폴더에 풀고 검증 뒤 옮김).
  - `main(argv) -> int`: 이미 모두 있고 해시가 맞으면 "이미 있음"으로 끝. 아니면 `MODEL_URL`을 받아(`urllib`, 진행률 출력) `install`.

- [ ] **Step 1: 출처 정하기(조사, 코드 없음).** 지금 쓰는 파일은 `Haru_폐기/models/ko-zipformer-174m`에서 복사한 `*-chunk-16-left-128.int8.onnx` 세 개와 `tokens.txt`다. 공식 배포 `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-korean-2024-06-16.tar.bz2`(약 418MB)의 목록을 `tar -tjf`로 보고, 같은 이름(또는 같은 sha256)의 파일이 있는지 확인한다.
  - 같으면: 그 URL과 해시를 `MODEL_URL`·`MODEL_FILES`에 쓴다.
  - 다르면(청크 크기 다른 모델뿐이면): 공식 배포 모델을 `voice/models/ko-zipformer-official/`에 풀고, 스크래치의 `sherpa_exp.py`(모델 경로만 바꿔서)로 녹음 60개 감지율·생활 소음 오작동을 다시 잰다. 감지가 44/60에서 3개 넘게 떨어지지 않으면 공식 모델을 쓴다. 더 떨어지면 **멈추고 사용자에게 보고**한다(받는 도구 대신 수동 복사 안내로 갈지 결정 필요).
  - 고른 모델의 라이선스(배포 페이지·모델 카드)를 확인해 Task 4에서 로드맵에 적는다.
- [ ] **Step 2: 실패하는 테스트.** `test_install_keeps_listed_files_only`(가짜 tar.bz2: 목록 파일 2개 + 다른 파일 1개, 하위 폴더 안에 있음 → `dest`에는 목록 2개만), `test_install_rejects_bad_hash`(해시 틀림 → `ValueError`, `dest`가 비어 있음), `test_main_skips_when_present`(해시 맞는 파일이 이미 있으면 받기 함수가 불리지 않음; 받기 함수는 `main`에 주입할 수 있게 `download: Callable[[str, Path], None]` 키워드 인자로 둔다). 테스트는 `MODEL_FILES`를 monkeypatch한다.
- [ ] **Step 3: 구현.** `tarfile`(bz2)·`hashlib`·`shutil`.
- [ ] **Step 4:** `.venv\Scripts\python -m pytest tests -q` 통과.
- [ ] **Step 5: 수동 확인.** 모델 폴더를 잠시 다른 이름으로 옮기고 `.venv\Scripts\python -m haru_voice.fetch_model` → 받아서 풀림, 다시 실행하면 "이미 있음". 옮겨 둔 폴더는 지운다.
- [ ] **Step 6: Commit** `feat(voice): fetch the Korean streaming zipformer model for wake word`

---

### Task 2: SherpaDetector를 하루 감지기로

**Files:**
- Modify: `voice/haru_voice/wake.py`, `voice/haru_voice/__main__.py`, `voice/haru_voice/train/live_wake.py`
- Test: `voice/tests/test_wake.py`; Delete: `voice/tests/test_live_wake.py`(내용은 test_wake.py로 옮김)

**Interfaces:**
- Consumes: `fetch_model.MODEL_DIR`(Task 1)
- Produces (wake.py):
  - `WAKE = "하루야"`, `CARRY_SECONDS = 1.5`, `HOTWORD_SCORE = 2.0`
  - `class Spotter(rec, wake=WAKE)`: `feed(samples: np.ndarray[float32]) -> list[tuple[str, str]]`(지금 `live_wake.Spotter` 그대로), `reset() -> None`(새 스트림, 이어 붙이기 상태·샘플 수 초기화)
  - `load_recognizer(model_dir: Path, hotword_score: float = HOTWORD_SCORE)`: 지금 `live_wake.load_recognizer` 그대로. 단, 같은 이름 파일이 여러 개면 `chunk-16`이 들어간 것을 먼저 고른다. 핫워드 파일은 `model_dir/hotwords.txt`.
  - `class SherpaDetector(rec)`: `WakeDetector` 구현. `feed(chunk: int16)`는 `chunk / 32768.0`(float32)을 `Spotter.feed`에 넣고 `("wake", …)`가 하나라도 있으면 `1.0`, 아니면 `0.0`. `reset()`은 `Spotter.reset()`.
  - `DEFAULT_MODEL_DIR: str` = `fetch_model.MODEL_DIR`
  - `load_detector(model_dir: str) -> tuple[WakeDetector | None, str | None]`: 폴더가 없거나 encoder·decoder·joiner·tokens.txt 중 하나라도 없으면 `(None, MODEL_MISSING_FIX)`. 생성 중 예외는 `(None, "<타입>: <메시지>")`.
  - `MODEL_MISSING_FIX = r"호출어 모델이 없어요: voice\.venv\Scripts\python -m haru_voice.fetch_model"`
- 지우는 것: `OwwDetector`, `FEATURE_MODEL_FILES`, `FEATURE_MODELS_FIX`, `_feature_models_dir`, `_feature_models_missing`, `DEFAULT_MODEL_PATH`와 그 테스트.
- `__main__.py`: `HARU_WAKE_MODEL`은 폴더 경로로 해석(`os.environ.get("HARU_WAKE_MODEL") or DEFAULT_MODEL_DIR`). `INITIAL_WAKE_THRESHOLD`는 그대로(점수가 0/1이라 0.05~0.95 어느 값이든 감지는 통과, 쿨다운만 의미 있음).
- `live_wake.py`: `Spotter`, `load_recognizer`, `WAKE`, `MODEL_DIR`를 wake.py·fetch_model에서 가져다 쓰고 자기 정의는 지운다. 동작은 같다.

- [ ] **Step 1: 테스트 옮기기.** `test_live_wake.py`의 9개 테스트(FakeRec·FakeStream 포함)를 `test_wake.py`로 옮기고 import를 `haru_voice.wake`로 바꾼다. 아직 wake.py에 Spotter가 없으므로 실패.
- [ ] **Step 2: 새 실패 테스트.**
  - `test_spotter_reset_clears_carry`: `[("하루", True)]` 먹인 뒤 `reset()`, 이어서 `[("야", False)]` → 감지 없음. (FakeRec에 `create_stream` 호출 횟수를 세어 reset이 새 스트림을 만드는지도 확인)
  - `test_sherpa_detector_scores`: FakeRec `[("하", False), ("하루야", False)]`, int16 1280 덩어리 두 번 → `[0.0, 1.0]`.
  - `test_sherpa_detector_converts_int16`: 가짜 스트림이 받은 값이 float32이고 `int16 16384 → 0.5`.
  - `test_load_detector_missing_dir` / `test_load_detector_missing_encoder`(tmp 폴더에 decoder·joiner·tokens만) → `(None, MODEL_MISSING_FIX)`.
  - `test_load_detector_init_error`: 파일은 다 있지만 내용이 가짜 → `(None, 이유)`이고 예외가 밖으로 나오지 않음.
  - `test_pick_prefers_chunk16`: `encoder-…-chunk-16-….int8.onnx`와 `encoder-…-chunk-32-….int8.onnx`가 있으면 chunk-16을 고른다(파일 고르기를 `_pick(model_dir, kind) -> str`로 떼어 테스트).
- [ ] **Step 3: 구현** (위 Interfaces).
- [ ] **Step 4:** `.venv\Scripts\python -m pytest tests -q` 전체 통과(기존 `test_server.py`의 WakeLoop 테스트는 가짜 감지기를 쓰므로 그대로 통과해야 한다).
- [ ] **Step 5: 수동 확인.** `.venv\Scripts\python -m haru_voice` 실행 → `ready`, `wakeStatus off`. `{"cmd":"wake","enabled":true,"threshold":0.5}` → `wakeStatus on`. "하루야 포트 3000 확인해줘" → `wake`, `listening`, `transcript`(source wake). "오늘 하루 종일 바빴어" → 출력 없음. `HARU_WAKE_MODEL`을 없는 폴더로 주고 실행 → `wakeStatus unavailable`, reason에 fetch_model 명령. 실시간 시험 도구 `python -m haru_voice.train.live_wake`도 전처럼 동작.
- [ ] **Step 6: Commit** `feat(voice): detect the wake word with sherpa-onnx streaming ASR`

---

### Task 3: Electron 2차 확인 완화

**Files:**
- Modify: `app/src/main/voice/transcriptRoute.ts`
- Test: `app/tests/voice/transcriptRoute.test.ts`

**Interfaces:**
- `routeTranscript(text, source)`는 시그니처 그대로. 바뀌는 것은 `source === 'wake'`일 때 하나뿐: `splitWakeWord`가 호출어를 못 찾으면 `ignore('no wake word')` 대신 `{ kind: 'handle', text: text.trim() }`. 빈 받아쓰기(`empty transcript`)와 호출어만 있는 경우(`nothing after wake word`)는 지금처럼 버린다.
- 이유: sherpa가 "야"까지 받아써야 깨어나므로 1차 확인이 이미 강하다. Whisper가 호출어를 다르게 쓴 경우(녹음 60개에서 Whisper 47개, sherpa 44개, 둘 다 맞힌 것 38개)까지 버리면 감지율이 둘의 곱으로 떨어진다.

- [ ] **Step 1: 실패하는 테스트.** 기존 "no wake word → ignore" 테스트를 바꾼다: `routeTranscript('아로야 서버 켜줘', 'wake')` → `{ kind: 'handle', text: '아로야 서버 켜줘' }`, `routeTranscript('  서버 켜줘 ', 'wake')` → `{ kind: 'handle', text: '서버 켜줘' }`. 유지 확인: `('', 'wake')` → ignore `empty transcript`, `('하루야', 'wake')` → ignore `nothing after wake word`, `('하루야 서버 켜줘', 'wake')` → handle `서버 켜줘`.
- [ ] **Step 2:** `npx vitest run tests/voice/transcriptRoute.test.ts` 실패 확인.
- [ ] **Step 3: 구현.** 파일 위 주석도 "wake transcripts must start with the wake word"에서 새 규칙으로 고친다.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npx electron-vite build` 통과.
- [ ] **Step 5: Commit** `fix(app): handle wake transcripts even when Whisper misspells the wake word`

---

### Task 4: 수동 E2E와 문서

이전 계획 `2026-12-02-haru-wake-word.md` Task 6의 Step 5~7(수동 E2E, 튜닝 기록, 문서)을 이 감지기로 한다.

- [ ] **Step 1: 수동 E2E** (`npm run dev`, 사용자와 함께). 확인 목록:
  - "하루야 포트 3000 확인해줘"(한숨에), "하루야"(쉬고) "서버 켜줘" → 명령 처리.
  - "하루 … 야 서버 켜줘"(하루 뒤 잠깐 쉼) → 명령 처리.
  - "오늘 하루 종일 바빴어", "하루하루" → 반응 없음.
  - 유튜브·음악 1시간 틀어 두기 → 오작동 1회 이하(`[haru_voice] wake` 로그 수로 셈).
  - F8 단축키 듣기 정상, 트레이 "호출어 듣기" 켜기/끄기 정상.
  - 작업 관리자에서 Python 프로세스 CPU가 전체의 5% 이하.
- [ ] **Step 2: 튜닝 기록.** 오작동이나 놓침이 목표를 넘으면 `HARU_WAKE_CLIPS`로 클립을 모으고 핫워드 점수·`CARRY_SECONDS`를 조정한 뒤, 바꾼 값과 이유를 이 문서 끝 "튜닝 기록"에 한 줄씩 남긴다.
- [ ] **Step 3: 로드맵 `[추가]`** (`2026-12-01-haru-core-loop.md`, 각 단계 아래, 날짜 2026-12-04):
  - 5단계 호출어 탭: 민감도 슬라이더는 `wakeThreshold`가 아니라 sherpa 핫워드 점수로 연결한다(값 바꾸면 인식기 다시 만듦). 지금 `wakeThreshold`는 점수가 0/1이라 효과가 없다.
  - 5단계 호출어 탭: 기존 `[추가] 내 목소리로 호출어 학습` 항목에 "sherpa로 바꿔 지금은 학습이 필요 없음. 다른 사람 목소리에서 감지율이 낮으면 다시 검토"를 덧붙인다.
  - 6단계 설치 파일: 첫 실행 때 `fetch_model`로 모델을 받거나 설치 파일에 넣는다. Task 1에서 확인한 모델 라이선스를 적는다.
  - 대안(맞는 단계 없음 → 2단계 아래): sherpa가 실사용에서 실패하면 돌아갈 학습 방식 개선 목록(128×2 LayerNorm 분류기, 헷갈리는 말 4·일반 2 손실 가중치, PitchShift ±2반음·TimeStretch 0.85~1.15, "하루야~"·"하루 야" 텍스트 변형), 그리고 CPU 절약용 Silero VAD 게이트, 영상 말소리 오작동용 화자 인증.
- [ ] **Step 4: 이전 계획 문서.** `2026-12-02-haru-wake-word.md` 맨 위 Goal 아래에 "2026-12-04: 감지기를 sherpa-onnx로 바꿈 → `2026-12-04-haru-wake-sherpa.md`" 한 줄을 넣는다(본문은 기록으로 둔다).
- [ ] **Step 5: CLAUDE.md.** "현재 상태"를 "2단계(호출어) 완료. 다음은 3단계(AI와 기억)"로. 구조 절에 감지 방식(sherpa 스트리밍 인식 + "하루야" 핫워드, CPU 1스레드), 프로토콜 `wake`·`wakeStatus`·`source`, 모델 받기 명령 `python -m haru_voice.fetch_model`, 시험 도구 `python -m haru_voice.train.live_wake`를 더한다. 로드맵 2단계 줄에 "(완료)".
- [ ] **Step 6: Commit** `docs: switch wake word to sherpa-onnx and close phase 2`

병합(main)과 `.superpowers/sdd/2026-12-02-haru-wake-word/` 정리는 사용자 확인 뒤에 한다.

## 튜닝 기록

(Task 4에서 채움)
