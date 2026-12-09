# 하루 음성 인식 개선 (녹음과 받아쓰기) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 호출어 뒤 짧은 말이 버려지지 않게 하고, 켜는 시간을 줄이고, Whisper 설정·단어 힌트·앱 쪽 바로잡기로 받아쓰기 오류를 줄인다.

**Architecture:** Python(`voice/haru_voice`)에서 녹음 판단(`recorder.py`), 모델 동시 로딩(`__main__.py`), 녹음 모으기(새 `clips.py`), Whisper 설정과 힌트(`transcriber.py`, `server.py`의 새 `hints` 명령)를 고친다. Electron(`app/src/main`)은 힌트 목록을 만들어 보내고(새 `voice/hints.ts`, `voiceClient.ts`), 매처 앞에서 자주 틀리는 말을 고치고(새 `commands/mishearing.ts`), 앱·프로젝트 이름이 빗나가면 자모가 가까운 이름 하나로 다시 시도한다(새 `commands/fuzzyName.ts`, `orchestrator.ts`). 비교 시험 도구(`train/bench_asr.py`)는 실행 경로 밖의 개발 도구다.

**Tech Stack:** 기존(Python faster-whisper 1.2.1 · sherpa-onnx · pytest / Electron · TypeScript · Vitest). 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-04-haru-voice-accuracy-design.md`

## Global Constraints

- Whisper 모델 `large-v3-turbo`, GPU `int8_float16`, `language="ko"`, `vad_filter=True`는 그대로다. VAD를 끄거나 `prefix`를 쓰지 않는다. CPU 대체(`small`)도 그대로 둔다.
- 새 받아쓰기 설정: `beam_size=5`, `without_timestamps=True`, `hotwords=" ".join(힌트)`(힌트가 없으면 `None`).
- 힌트는 최대 12개, 한 단어 최대 20자. 고정 단어: `하루야`, `서버`, `포트`, `로그`.
- 호출어 녹음의 말 시작 기준 `WAKE_MIN_VOICED_FRAMES = 3`. 단축키 녹음은 바뀌지 않는다(시작 기준 1, 3초 안에 말이 없으면 빈 결과).
- 녹음 모으기는 `HARU_VOICE_CLIPS`가 있을 때만 켠다. 파일은 PC 밖으로 보내지 않는다. 저장이 실패해도 받아쓰기는 그대로 나간다.
- 비슷한 이름 맞추기는 후보가 정확히 하나일 때만, 호출어가 들렸거나 단축키로 들어온 말(`ai !== false`)에서만 한다. 처리하면 `'크롬'으로 알아들었어요`를 덧붙인다.
- OS 호출은 주입 가능한 `Exec`/`Spawner`를 거친다. 단위 테스트는 실제 PowerShell·마이크·GPU를 쓰지 않는다.
- 검증: `voice/`에서 `.venv\Scripts\python -m pytest tests -q`, `app/`에서 `npm test`, `npm run typecheck`, `npx electron-vite build`. `npm run lint`는 기준이 아니다.
- 커밋 메시지: 영어 conventional(`feat(voice): …`, `fix(…)`, `docs(…)`).

## Review Focus

1. `hints` 명령에 리스트가 아닌 값, 문자열이 아닌 항목, 아주 긴 단어나 너무 많은 단어가 들어옴 → 걸러서 쓰고 서버는 계속 돈다. (Task 4 `test_hints_cmd_sanitizes_and_server_continues`)
2. "하루야"만 말하고 아무 말도 안 함 → Python은 소리를 보내고, Electron은 `nothing after wake word`로 아무것도 띄우지 않는다. (Task 1 `test_wake_collect_timeout_returns_audio`, 기존 `transcriptRoute` 테스트)
3. 비슷한 이름이 둘 이상(예: "크롬"과 "크롭"이 둘 다 아는 이름) → 추측하지 않고 지금처럼 다음 단계로 간다. (Task 8 `two close names give no guess`)
4. 호출어 없이 들어온 말(영상 소리)의 "그럼 열어줘" → 크롬을 열지 않는다. (Task 8 `no guess without wake word`)
5. 호출어 모델 로딩이 예외를 던짐 → 받아쓰기는 준비되고 `wakeStatus unavailable`. (Task 2 `test_load_both_wake_exception_becomes_reason`)

---

### Task 1: 호출어 뒤 짧은 말을 버리지 않기 (A1)

**Files:**
- Modify: `voice/haru_voice/recorder.py` (`WAKE_MIN_VOICED_FRAMES`, `collect`, `Recorder.record`, 모듈 설명)
- Test: `voice/tests/test_recorder.py`

**Interfaces:**
- Produces: `collect(pre, next_frame, min_voiced_frames: int = 1, keep_on_timeout: bool = False) -> np.ndarray`. `keep_on_timeout=True`면 3초 안에 말 시작이 없어도 `pre + live`를 돌려준다. `Recorder.record(..., wake=True)`는 `min_voiced_frames=3, keep_on_timeout=True`로 부른다.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `test_wake_collect_timeout_returns_audio`: pre = 큰 소리 10프레임("하루야 응"), live = 조용한 프레임 100개 → `collect(pre, nxt, 3, keep_on_timeout=True)`의 길이 == `(10 + START_TIMEOUT_SECONDS*1000//FRAME_MS) * FRAME_SAMPLES`.
  - `test_wake_collect_starts_on_three_frame_answer`: live = 조용 5, 큰 소리 4(짧은 "응"), 조용 30 → 빈 배열이 아니고, 소리 뒤 `SILENCE_FRAMES` 무음에서 끝난다(길이 == `(5+4+SILENCE_FRAMES) * FRAME_SAMPLES`, pre 없음).
  - `test_hotkey_collect_timeout_still_empty`: `keep_on_timeout` 기본값으로 조용한 프레임만 → `size == 0`.
  - 기존 `test_wake_collect_only_clicks_times_out_empty`는 `keep_on_timeout=True`면 소리를 돌려준다는 내용으로 바꾼다(이름: `test_wake_collect_only_clicks_returns_audio_on_timeout`). 1프레임 딸깍으로는 여전히 말이 시작되지 않는다(3초를 다 채운다).
  - `test_recorder_wake_record_trims_preroll_and_needs_voiced_run`: `collect`에 넘기는 인자가 `(…, 3, keep_on_timeout=True)`인지 확인하도록 고친다.
- [ ] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests/test_recorder.py -q`. 새 테스트가 FAIL.
- [ ] **Step 3: 구현** — `WAKE_MIN_VOICED_FRAMES = 3`. 시간 초과일 때 `keep_on_timeout`이면 지금 진단 로그 끝에 `, sending anyway`를 붙이고 `np.concatenate(pre + live)`를 돌려준다. 모듈 설명의 "5프레임(150ms)"을 "3프레임(90ms)"으로, 시간 초과 동작을 한 줄로 고친다.
- [ ] **Step 4: 통과 확인** — `.venv\Scripts\python -m pytest tests -q` 전체 PASS.
- [ ] **Step 5: 커밋** — `fix(voice): keep short answers after the wake word`

### Task 2: 두 모델 동시에 올리기 (A2)

**Files:**
- Modify: `voice/haru_voice/__main__.py`
- Test: `voice/tests/test_main.py` (새 파일)

**Interfaces:**
- Produces: `load_both(load_transcriber: Callable[[], T], load_wake: Callable[[], tuple[W | None, str | None]]) -> tuple[T, W | None, str | None]`. 호출어 쪽은 별도 스레드에서 돌리고, 받아쓰기는 지금 스레드에서 올린 뒤 join한다. 호출어 쪽 예외는 `(None, f"{type(e).__name__}: {e}")`가 된다. 받아쓰기 쪽 예외는 지금처럼 그대로 올라간다.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `test_load_both_runs_in_parallel`: 두 로더가 각각 `time.sleep(0.3)` → 전체 시간 < 0.5초, 결과는 `(t, w, None)`.
  - `test_load_both_wake_exception_becomes_reason`: `load_wake`가 `RuntimeError("boom")` → `(t, None, "RuntimeError: boom")`.
  - `test_load_both_transcriber_exception_propagates`: `load_transcriber`가 예외 → `pytest.raises`.
- [ ] **Step 2: 실패 확인** — `pytest tests/test_main.py -q`. FAIL(ImportError).
- [ ] **Step 3: 구현** — `main()`은 `Recorder()`를 만들어 `recorder.start()`로 마이크를 먼저 열고, `load_both(load_transcriber, _load_wake)`를 부른다. 그 뒤 순서는 지금과 같다(sink 연결 → `wake.start()` → `run_server`). 호출어 쪽이 `None`이면 지금처럼 `[haru_voice] wake word unavailable: …`를 남긴다. 시작부터 준비까지 걸린 시간을 `[haru_voice] models loaded in {s:.1f}s`로 한 줄 남긴다(PC 확인용).
- [ ] **Step 4: 통과 확인** — `pytest tests -q` PASS.
- [ ] **Step 5: 커밋** — `perf(voice): load whisper and the wake model in parallel`

### Task 3: 녹음 모으기 (A3)

**Files:**
- Create: `voice/haru_voice/clips.py`
- Modify: `voice/haru_voice/server.py` (`run_server`의 `record`), `voice/haru_voice/__main__.py`
- Test: `voice/tests/test_clips.py`, `voice/tests/test_server.py`

**Interfaces:**
- Produces: `class ClipSaver(dir: str)`, `save(audio: np.ndarray, text: str, source: str, now: float) -> str | None`. 16kHz mono 16-bit wav를 `<dir>/<YYYYmmdd-HHMMSS-mmm>-<source>.wav`로 쓰고, `<dir>/index.jsonl`에 `{"file","text","source","seconds","at"}` 한 줄을 붙인다(`ensure_ascii=False`). 폴더가 없으면 만든다. 실패하면 `[haru_voice] clip save failed: …`를 남기고 `None`을 돌려준다(예외 없음).
- Produces: `run_server(..., clips: Optional[ClipSaver] = None)`. 받아쓰기가 끝난 뒤 `audio.size > 0`이면 저장하고, 그다음 `transcript`를 보낸다.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `test_clip_saver_writes_wav_and_index`(tmp_path): 0.5초 소리 저장 → wav 길이 8000프레임, `index.jsonl` 한 줄에 `text`, `source == "wake"`, `seconds == 0.5`.
  - `test_clip_saver_failure_returns_none`: 저장 경로가 파일(폴더를 만들 수 없음) → `None`, 예외 없음.
  - `test_server_saves_clip_then_emits_transcript`(test_server.py): 가짜 `clips`가 받은 `(text, source)` == `("서버 켜줘", "hotkey")`, transcript 줄도 정상.
  - `test_server_skips_clip_for_empty_audio`: 녹음이 빈 배열이면 `save`를 부르지 않는다.
- [ ] **Step 2: 실패 확인** — `pytest tests/test_clips.py tests/test_server.py -q`. FAIL.
- [ ] **Step 3: 구현** — `clips.py`(`wave` 모듈). `__main__.py`는 `os.environ.get("HARU_VOICE_CLIPS")`가 있으면 `ClipSaver`를 만들어 넘기고, `[haru_voice] saving recordings to …`를 한 줄 남긴다.
- [ ] **Step 4: 통과 확인** — `pytest tests -q` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): optional recording capture with HARU_VOICE_CLIPS`

### Task 4: Whisper 설정과 단어 힌트 받기 (B1, B2 Python)

**Files:**
- Modify: `voice/haru_voice/transcriber.py`, `voice/haru_voice/server.py` (`Transcriber` Protocol, `_read_stdin`, 메인 루프)
- Test: `voice/tests/test_transcriber.py` (새 파일), `voice/tests/test_server.py` (`FakeTranscriber`에 `set_hints` 추가)

**Interfaces:**
- Produces (transcriber.py):
  - `TRANSCRIBE_OPTIONS = dict(language="ko", vad_filter=True, beam_size=5, without_timestamps=True)`
  - `DEFAULT_HINTS = ["하루야", "서버", "포트", "로그"]`, `MAX_HINTS = 12`, `MAX_HINT_CHARS = 20`
  - `clean_hints(words: object) -> list[str]`: 리스트가 아니면 `[]`. 문자열만 남기고 strip하고, 빈 것과 `MAX_HINT_CHARS`보다 긴 것은 빼고, 중복을 빼고(처음 것 유지), 앞에서 `MAX_HINTS`개.
  - `Transcriber.set_hints(words: list[str]) -> None`. `transcribe`는 `**TRANSCRIBE_OPTIONS`에 `hotwords=" ".join(hints) or None`을 더해 부른다. 처음 힌트는 `DEFAULT_HINTS`다.
- Produces (protocol): 입력 `{"cmd":"hints","words":[...]}`. 녹음 중에도 큐로 들어가 다음 녹음부터 쓰인다. 응답 줄은 없다.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `test_transcribe_uses_options_and_default_hints`: 가짜 모델이 받은 kwargs에 `beam_size=5, without_timestamps=True, vad_filter=True, language="ko", hotwords="하루야 서버 포트 로그"`.
  - `test_set_hints_replaces_hotwords` / `test_empty_hints_send_none`: `set_hints(["크롬"])` → `hotwords == "크롬"`, `set_hints([])` → `hotwords is None`.
  - `test_clean_hints`: `clean_hints("x") == []`, `clean_hints([" 크롬 ", 3, "", "크롬", "가"*21]) == ["크롬"]`, 15개 → 12개.
  - `test_hints_cmd_sanitizes_and_server_continues`(test_server.py): `{"cmd":"hints","words":[" 디코 ", 7]}` 다음 `listen` → `FakeTranscriber.hints == ["디코"]`이고 transcript가 나온다. `{"cmd":"hints","words":"nope"}`도 오류 줄 없이 `[]`로 처리한다.
- [ ] **Step 2: 실패 확인** — `pytest tests/test_transcriber.py tests/test_server.py -q`. FAIL.
- [ ] **Step 3: 구현** — `_read_stdin`이 `hints`를 `("hints", msg.get("words"))` 일로 넣고, 메인 루프가 `transcriber.set_hints(clean_hints(arg))`를 부른다. CPU 대체 모델에도 같은 옵션을 쓴다. 시작할 때 부르는 웜업 호출은 `beam_size=1` 그대로 둔다.
- [ ] **Step 4: 통과 확인** — `pytest tests -q` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): beam 5, no timestamps and hotword hints for whisper`

### Task 5: 비교 시험 도구 (A4)

**Files:**
- Create: `voice/haru_voice/train/bench_asr.py`
- Test: `voice/tests/test_bench_asr.py`

**Interfaces:**
- Consumes: `TRANSCRIBE_OPTIONS`, `DEFAULT_HINTS`, `_add_nvidia_dll_dirs` (Task 4, transcriber.py), `COMMAND_PHRASES`, `NON_COMMAND_PHRASES` (train/phrases.py).
- Produces: `python -m haru_voice.train.bench_asr [--clips DIR] [--hints "단어 …"]`. 모델은 `large-v3-turbo` 하나만 쓴다. `data/bench/`가 있으면(Task 6) 그것도 시험한다. 순수 함수 `normalize(s) -> str`, `cer(hyp: str, ref: str) -> float`(정답의 "3000번"은 "삼천번"·"3,000번"도 정답으로 본다), `wake_heard(text) -> bool`(첫 낱말이 `^\S{0,2}[루로]야`).

  설정 묶음 두 개를 비교한다.
  - "이전": `beam_size=1`, VAD 켬, 힌트 없음
  - "지금": `TRANSCRIBE_OPTIONS` + 힌트(`--hints`, 없으면 `DEFAULT_HINTS`)

  시험할 소리는 다음과 같다(이번 스크래치 스크립트와 같은 방식, 시드 0).
  - `data/command`, `data/negative`
  - "하루야 + 명령" 한숨
  - `data/ambient`에서 자른 3초 조각 40개
  - `--clips`를 주면 `index.jsonl` 중 `truth`가 있는 것은 CER로, 없는 것은 빈 받아쓰기 수로

  각 묶음에서 명령 CER, 문장 CER, 하루야 인식 수, 한숨 명령 CER, 잡음 환각 수, 평균 ms를 한 줄씩 출력한다.

- [ ] **Step 1: 실패하는 테스트 쓰기** — `test_cer_identical_is_zero`, `test_cer_ignores_spaces_and_punctuation`(`cer("서버 켜줘.", "서버켜줘") == 0`), `test_cer_accepts_korean_number`(`cer("삼천 번 포트 꺼줘", "3000번 포트 꺼줘") == 0`), `test_wake_heard`(`"바로야 서버"` True, `"서버 켜줘"` False).
- [ ] **Step 2: 실패 확인** — `pytest tests/test_bench_asr.py -q`. FAIL.
- [ ] **Step 3: 구현** — 모델 로딩과 GPU는 `main()` 안에서만 한다(테스트는 순수 함수만 import).
- [ ] **Step 4: 통과 확인** — `pytest tests -q` PASS. 그다음 GPU에서 `.venv\Scripts\python -m haru_voice.train.bench_asr`를 한 번 돌린다. 기대: "지금"의 한숨 명령 CER이 "이전"보다 낮고(설계 시험: 10.9% → 4.9%), 잡음 환각은 늘지 않는다. 출력은 커밋 메시지 본문에 붙인다.
- [ ] **Step 5: 커밋** — `feat(voice): bench_asr tool to compare whisper settings`

### Task 6: 시험용 녹음 세트

**Files:**
- Modify: `voice/haru_voice/train/phrases.py` (`BENCH_PHRASES`), `voice/haru_voice/train/record.py` (`bench` 종류), `voice/haru_voice/train/bench_asr.py`
- Test: `voice/tests/test_record.py`(있으면 거기, 없으면 새 파일), `voice/tests/test_bench_asr.py`

**Interfaces:**
- Consumes: Task 5의 `cer`, `wake_heard`, 설정 묶음 실행 루프.
- Produces:
  - `BENCH_PHRASES: list[str]` (아래 목록 그대로)
  - `python -m haru_voice.train.record bench [--only N …]`: 문장을 하나씩 보여 주고 4초(`BENCH_SECONDS = 4.0`) 녹음해 `data/bench/{n:03d}.wav`(n은 1부터, `BENCH_PHRASES[n-1]`과 짝)로 저장한다. `--only`는 그 번호만 다시 녹음해 덮어쓴다. 녹음 파일은 지금처럼 커밋하지 않는다(`voice/data`는 git 밖).
  - `bench_kind(phrase: str) -> str`: `"하루야"`로 시작하면 `"breath"`, 공백을 뺀 길이가 3 이하면 `"short"`, 아니면 `"command"`.
  - bench_asr는 `data/bench`를 세 종류로 나눠 출력한다.
    - short: 정확히 맞은 수 / 전체, 빈 받아쓰기 수
    - command: CER
    - breath: `wake_heard` 수와 호출어를 뗀 명령 CER

- `BENCH_PHRASES` (63개):
  - short(14): 응, 아니, 그래, 됐어, 취소, 1번, 2번, 3번, 첫 번째, 두 번째, 맞아, 아니야, 그만, 잠깐
  - command(29): 크롬 열어줘, 크롬 켜줘, 디코 열어줘, 디스코드 켜줘, 스팀 켜줘, 스포티파이 틀어줘, 카카오톡 열어줘, 메모장 열어줘, VS 코드로 하루 열어줘, 하루 프로젝트 열어줘, 하루 서버 켜줘, 하루 서버 꺼줘, 서버 다시 켜줘, 서버 로그 보여줘, 테스트 돌려줘, 빌드해줘, 테스트 멈춰, 포트 3000번 확인해줘, 포트 8081 확인해줘, 5173 포트 꺼줘, 8080번 포트 날려, 삼천 번 포트 확인해줘, 클로드 보여줘, 잘못 알아들었어, 얼마나 배웠어, 아니 크롬, 오늘 날씨 어때, 리액트 최신 버전 알려줘, 이 에러 무슨 뜻이야
  - breath(20, 한숨에): 하루야 서버 켜줘, 하루야 응, 하루야 아니, 하루야 2번, 하루야 크롬 열어줘, 하루야 디코 열어줘, 하루야 포트 3000번 확인해줘, 하루야 8081 날려, 하루야 테스트 돌려줘, 하루야 빌드해줘, 하루야 서버 로그 보여줘, 하루야 하루 열어줘, 하루야 클로드 보여줘, 하루야 잘못 알아들었어, 하루야 1번, 하루야 그만, 하루야 스팀 켜줘, 하루야 서버 꺼줘, 하루야 오늘 날씨 어때, 하루야 얼마나 배웠어

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - `test_bench_phrases_kinds`: `len(BENCH_PHRASES) == 63`, 종류별 수 `short 14, command 29, breath 20`, 중복 없음.
  - `test_run_bench_saves_numbered_files`(가짜 `record`·`ask`, tmp_path): 전체 녹음 → `bench/001.wav`…`063.wav`. `only=[5]` → `005.wav`만 다시 쓴다.
  - `test_bench_kind`: `"하루야 응"` → breath, `"1번"` → short, `"크롬 열어줘"` → command.
- [ ] **Step 2: 실패 확인** — `pytest tests -q`. 새 테스트 FAIL.
- [ ] **Step 3: 구현** — `run_bench(data_dir, record=None, ask=input, only=None)`. 안내 문구에 "평소처럼, 마이크와 평소 거리에서"를 넣는다.
- [ ] **Step 4: 통과 확인** — `pytest tests -q` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): bench recording set for comparing speech settings`
- [x] **Step 6: 사용자 녹음 요청** — 사용자에게 `voice\`에서 `.venv\Scripts\python -m haru_voice.train.record bench`(약 10분)를 부탁한다. 녹음이 끝나면 다음을 돌린다.

  ```powershell
  .venv\Scripts\python -m haru_voice.train.bench_asr
  ```

  결과로 다음 둘을 정하고 로드맵 `[추가]`에 숫자와 함께 적는다.
  1. **A1 기준**: short·breath에서 빈 받아쓰기가 3개 이상이면 원인(녹음 vs Whisper)을 로그로 보고 Task 1의 기준을 다시 본다.
  2. **고침 표**: 두 번 이상 똑같이 틀린 이름이나 단어는 Task 8의 `fixMishearing`이나 별명 후보에 더한다.

  - **결과 (2026-12-05)**: 2026-12-05 시험용 녹음 세트(63문장) 결과(`bench_asr`, 실제 앱 힌트 = 고정 4개 + 크롬·디코·디스코드·스팀 + Path·Mix·Addictionary·Haru): 세트 명령 CER 이전 3.7% → 지금 3.8%, 세트 한숨 13.3% → 8.3%(호출어 20/20), 짧은 대답 정답 11/14로 같음, 예전 녹음의 한숨 명령 10.2% → 6.7%. 고정 힌트만이면 세트 명령 7.4%·한숨 10.6%라서 앱·프로젝트 힌트를 유지한다. "테스트"를 힌트에 더해 봤지만 전체로는 나아지지 않았다(명령 4.8%). 힌트에 프로젝트 이름 "Haru"가 들어가면 Whisper가 호출어를 "Haru야"로 쓴다 → 앱과 `bench_asr` 모두 호출어로 받는다. 모든 설정에서 똑같이 틀린 말은 고침 표에 넣었다: 문장 전체 "최소"→취소, "일본"→1번("이 번"은 원래 2번으로 읽음), "서버 열어줘"→서버 켜기. 남은 것: 짧은 "응" 하나는 "다음 영상에서 만나요" 같은 환각이 됐다(후속 듣기에선 답이 아니라 버려짐), "서버 꺼줘"를 "켜줘"로(모든 설정, 서버 켜기는 이미 켜져 있으면 해가 없음), "8081"을 "팔 공 팔"로. 일반 문장(AI 질문) CER은 앱 힌트에서 2.0% → 9.3%로 나빠진다(힌트 단어가 끼어듦) — 질문은 AI가 뜻으로 읽으므로 받아들이고, 문제가 되면 다시 본다.

### Task 7: 앱이 힌트를 만들어 보내기 (B2 Electron)

**Files:**
- Create: `app/src/main/voice/hints.ts`
- Modify: `app/src/main/voice/voiceClient.ts`, `app/src/main/index.ts`
- Test: `app/tests/voice/hints.test.ts`, `app/tests/voice/voiceClient.test.ts`

**Interfaces:**
- Produces: `buildHints(input: { apps: string[]; projects: string[] }): string[]`. 각 목록은 자주 쓴 것이 앞에 오게 이미 정렬돼 있다. 결과는 고정 단어 `['하루야','서버','포트','로그']` → 앱 앞에서 4개 → 프로젝트 앞에서 4개 순서다. 공백을 정리하고, 빈 것과 20자를 넘는 것은 빼고, 대소문자·공백을 무시해 중복을 빼고, 최대 12개.
- Produces: `VoiceClient.setHints(words: string[]): void`. 준비됐으면 `{"cmd":"hints","words":[…]}`를 쓰고, 아니면 다음 `ready` 때 보낸다(재시작 뒤에도 다시 보낸다). 마지막으로 보낸 목록과 같으면 쓰지 않는다(재시작 뒤 첫 전송은 예외).
- index.ts: `hintWords()`를 다음 두 목록으로 만든다.
  - apps: `history.frequency().apps`의 키를 횟수 순서로 놓고, 그 뒤에 `APP_ALIASES` 키와 `memory.appAliases` 키를 붙인다.
  - projects: `byUse(projectNames(), used.projects)`

  `voice.setHints(hintWords())`는 VoiceClient를 만든 직후와 `orchestrator.handleTranscript`가 끝날 때마다 부른다. 실제로 보낼 때(목록이 바뀌었을 때)만 콘솔에 `[haru] hints <단어들>`을 한 줄 남긴다. PC 확인 5번의 `--hints`에 그대로 쓴다.

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - hints.test: `buildHints({apps:['크롬','디코','스팀','크롬 ','슬랙','노션'], projects:['Haru','blog']})` → `['하루야','서버','포트','로그','크롬','디코','스팀','슬랙','Haru','blog']`. 앱·프로젝트가 많으면 길이 12. `'가'.repeat(21)`은 빠진다.
  - voiceClient.test: `setHints before ready is sent on ready`, `same hints are not resent`, `hints are resent after a restart`.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/voice` FAIL.
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): send frequent app and project names as whisper hints`

### Task 8: 호출어 변형·자주 틀리는 말·비슷한 이름 (B3)

**Files:**
- Modify: `app/src/main/commands/wakeWord.ts`, `app/src/main/commands/matcher.ts` (`normalize`), `app/src/main/orchestrator.ts` (`Deps`, `handle` 규칙 경로, `run`), `app/src/main/index.ts`
- Create: `app/src/main/commands/mishearing.ts`, `app/src/main/commands/fuzzyName.ts`
- Test: `app/tests/commands/wakeWord.test.ts`, `app/tests/commands/mishearing.test.ts`, `app/tests/commands/fuzzyName.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Produces: `fixMishearing(text: string): string`. matcher의 `normalize` 끝에서 부른다. 바꾸는 것은 두 가지다.
  - 숫자 앞의 "포토"는 "포트"로(`/포토(?=\s*\d)/g`)
  - "포트" 뒤나 "번" 앞의 "삼촌"은 "삼천"으로(`/(?<=포트\s*)삼촌|삼촌(?=\s*번)/g`)

  다른 문맥은 그대로 둔다.
- Produces: `jamoDistance(a: string, b: string): number`. 한글 음절을 초성·중성·종성으로 풀고(종성 없음은 빼고), 다른 글자는 소문자 한 글자로 두고, 공백은 뺀 뒤 레벤슈타인 거리를 잰다.
- Produces: `guessName(spoken: string, names: string[]): string | null`. 다음을 모두 만족할 때만 그 이름을 돌려준다.
  - `spoken`의 공백을 뺀 길이가 2 이상
  - 거리 0인 이름이 없음(정확히 맞는 이름이 있으면 추측할 일이 아님)
  - `jamoDistance ≤ max(1, floor(이름의 자모 수 × 0.4))`인 이름(대소문자·공백 무시로 중복 제거)이 정확히 하나
- Produces: `Deps.guessName?: (kind: 'app' | 'project', spoken: string) => Promise<string | null>`. Orchestrator의 규칙 경로에서 `ai !== false`일 때만, `launchApp`의 결과나 `resolveProject`의 결과가 `miss`면 다음과 같이 한다.
  1. 추측한 이름으로 한 번 더 시도한다.
  2. 성공하면 `withNote(o, `'${g}'${euro(g)} 알아들었어요`)`
  3. 다시 `miss`면 원래 `miss`를 그대로 둔다(그다음은 지금처럼 배운 표현 → AI → 후보).

  배운 표현·AI 경로에서는 추측하지 않는다.
- index.ts:
  - `guessName('app', s)`: `[...Object.keys(APP_ALIASES), ...Object.keys(memory.get().appAliases), ...(await appNames())]`
  - `guessName('project', s)`: `[...projectNames(), ...Object.keys(memory.get().projectAliases)]`

- [ ] **Step 1: 실패하는 테스트 쓰기**
  - wakeWord: `"로야 서버 켜줘"`, `"로 야, 서버 켜줘"`는 `heard: true`, `rest: "서버 켜줘"`. `"그 로야는"`은 `heard: false`(맨 앞 토큰만).
  - mishearing: `"포토 3000번 확인해줘"` → `"포트 3000번 확인해줘"`, `"포트 삼촌번 꺼줘"` → `"포트 삼천번 꺼줘"`, `"삼촌 집에 가"`는 그대로, `"포토 보여줘"`는 그대로. matcher: `matchIntent("포토 3000번 확인해줘")`가 `checkPort 3000`.
  - fuzzyName: `guessName('그럼', ['크롬','스팀','디스코드']) === '크롬'`, `guessName('크롭', …) === '크롬'`, `guessName('뒤코', ['디코','크롬']) === '디코'`, `guessName('스팀', ['크롬']) === null`, `two close names give no guess`: `guessName('크롭', ['크롬','크롤']) === null`, `guessName('롬', ['크롬']) === null`, `guessName('크롬', ['크롬']) === null`.
  - orchestrator:
    - `guessed app name runs with a note`: launchApp('그럼')은 miss, launchApp('크롬')은 ok → 표시 텍스트에 `'크롬'으로 알아들었어요`, AI는 불리지 않는다.
    - `guessed project name`: 같은 흐름으로 resolveProject.
    - `no guess without wake word`: `handle(text, { ai: false })`면 guessName을 부르지 않는다.
    - `guess that also misses falls through to ai`: 추측한 이름도 miss면 AI가 불린다.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/commands tests/orchestrator.test.ts` FAIL.
- [ ] **Step 3: 구현** — `euro`·`withNote`는 orchestrator.ts에 있는 것을 쓴다. 기록(`history`)에는 추측한 이름으로 실행한 결과가 남는다(`value`는 추측한 이름).
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`, `npx electron-vite build` PASS.
- [ ] **Step 5: 커밋** — `feat(commands): wake word "로야", common mishearings and close-name guesses`

### Task 9: 문서와 PC 확인

**Files:**
- Modify: `CLAUDE.md` (음성 프로토콜에 `{"cmd":"hints","words"}`, 호출어 녹음 시간 초과 동작, `HARU_VOICE_CLIPS`, `bench_asr` 명령, 명령 흐름에 비슷한 이름 추측), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md` (3단계 `[추가] 음성 인식 개선`에 결과)

- [ ] **Step 1: 문서 고치기** — 위 내용을 CLAUDE.md의 해당 문단에 한두 줄씩 더한다.
- [ ] **Step 2: 전체 검증** — `voice/`에서 `pytest tests -q`, `app/`에서 `npm test`, `npm run typecheck`, `npx electron-vite build`. 모두 PASS.
- [ ] **Step 3: PC 확인 목록을 사용자에게 전달** (사용자가 실행, 결과는 로드맵 `[추가]`에 적는다)
  1. `$env:HARU_VOICE_CLIPS="$env:USERPROFILE\haru-clips"`로 켜고 `npm run dev`. 로그에 `models loaded in …s`가 나오고 `voice ready`까지 약 5초인지 본다.
  2. "하루야" 뒤에 짧게 "응", "아니", "2번"을 각 10번 말하고, 또 "하루야 응"을 한숨에 10번 말한다. 몇 번 받는지 센다. `no speech start … sending anyway`, `whisper empty` 로그도 본다.
  3. "크롬 열어줘", "디코 열어줘", "포트 3000번 확인해줘"를 말한다. 바로잡힌 경우 `'○○'으로 알아들었어요`가 뜨는지 본다.
  4. 영상을 틀어 두고 10분 동안 엉뚱한 실행이 없는지 본다.
  5. 모은 녹음의 `index.jsonl`에서 몇 줄에 `"truth"`를 적고 `python -m haru_voice.train.bench_asr --clips … --hints "<로그에 찍힌 실제 힌트>"`를 돌린다. 실제 힌트가 고정 힌트(`DEFAULT_HINTS`만)보다 한숨 명령 CER이 나쁘면, Task 7의 앱·프로젝트 힌트를 끄고 고정 단어만 보내도록 바꾼다(설계 B2).
- [ ] **Step 4: 커밋** — `docs: voice accuracy work in CLAUDE.md and roadmap`

### Task 10: PC 확인 뒤 고친 것 (2026-12-05, 사용자 결정)

PC 확인에서 나온 것: "응"→"음", "아니"→"아멘"으로 한 번씩 받아썼다가 다시 말하니 맞음(고침 표는 녹음이 더 쌓이면), "크롬 열어줘"는 후보 카드로 배움, "디코 열어줘"는 아는 이름이 없어 자주 쓰는 명령(서버·테스트) 후보 카드가 떴다, 후속 대답에 호출어가 필요했다.

- [x] "○○ 열어줘"를 규칙에서 앱 켜기로 읽고, 그런 앱이 없으면 같은 이름의 프로젝트를 연다(`orchestrator.ts`). 별명 "디코 → Discord" 추가.
- [x] 후속 듣기: 말로 낸 명령이 확인·선택 카드를 띄우면 카드당 한 번, 6초 동안 호출어 없이 답을 듣는다. Python `listen{followup:true}` → `transcript{source:"followup"}`, 녹음은 3프레임 시작·6초 기다림·시간 초과면 빈 소리. Electron은 답만 받고(`ai: false`) 나머지는 조용히 버린다. 그동안 F8은 그 녹음을 단축키 녹음으로 바꾼다. 영상 소리 "네"가 카드를 누를 위험은 받아들임(사용자 결정).
- [x] PC 확인 (2026-12-05, 사용자 + 녹음·기록): 후속 "응" 정상, 침묵·다른 말 무시 정상, "디코 열어줘" 정상. 후속 답 "음"이 두 번 버려짐 → "음"도 예로 받는다. "Haru야 Addictionary 열어줘"는 Whisper가 호출어를 로마자로 써서 호출어 없는 말(`ai: false`)로 처리돼 프로젝트를 못 찾음 → "Haru야"·"Haru"·"haru ya"도 호출어로 받는다. "패스믹스 열어줘"는 받아쓰기에서 "하루야"가 빠져 `ai: false`였고, 한글 발음과 영어 폴더 이름("Path Mix")은 규칙·자모 추측으로 못 잇는다(AI가 별명을 배우면 그다음부터 규칙으로 된다). 후속 답으로 "종료"라고 한 적도 있었다(답으로 안 받음).
- [x] 호출어가 받아쓰기에서만 빠진 말(`wake`, 호출어 없음)도 규칙이 명령으로 읽었고 이름만 못 찾았으면 비슷한 이름 추측과 AI를 쓴다(`aiOnNameMiss`, 사용자 결정 2026-12-05). AI가 맞히면 별명으로 배워 다음부터 규칙으로 된다. 후보 카드는 여전히 안 띄운다. 영상 소리로 잘못 깨면 AI 호출이 조금 늘 수 있다(받아들임).
- [x] PC 확인 (2026-12-05 사용자, API 키 넣고 "패스믹스 열어줘"까지 정상): "하루야 3000번 포트 꺼줘" → 카드가 뜨면 호출어 없이 "응". 카드 뒤 6초 동안 아무 말 안 하기(카드 그대로), 다른 말 하기(무시), "하루야 서버 켜줘"(명령으로 처리). "디코 열어줘", "<프로젝트 이름> 열어줘".
