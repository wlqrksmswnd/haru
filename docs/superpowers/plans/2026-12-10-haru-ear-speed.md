# 3.6단계 ① 귀와 체감 속도 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 받아쓰기 품질(환각·빈 받아쓰기·짧은 답)을 고치고, 말이 끝나자마자 안전한 명령을 먼저 실행하며, 말 끝 → 반응 시간과 귀 상태를 재서 보여 준다.

**Architecture:** Python 음성 쪽은 Whisper 세그먼트로 환각을 거르고, 빈 받아쓰기의 이유를 `transcript`에 싣고, 마이크 잡음에 맞춰 말 시작 기준을 고치고, 녹음이 끝나면 Whisper 전에 sherpa의 마지막 글을 `speechEnd`로 보낸다. Electron은 `speechEnd`의 글이 안전한 규칙 명령이면 먼저 실행하고(Whisper 결과와 비교), 짧은 답은 두 귀(sherpa·Whisper)로 고르고, 시간·귀 상태를 문장 없는 `voiceStats.jsonl`에 남겨 "얼마나 빨라?" 카드로 보인다. 지금 녹음 63개로 도는 음성 평가(`npm run eval:voice`)를 더한다.

**Tech Stack:** Python 3(faster-whisper, sherpa-onnx, pytest), TypeScript/Electron(vitest). 새 의존성 없음.

**실행 방식:** 서브에이전트 방식(superpowers:subagent-driven-development) 추천(2026-12-10, 사용자가 기록을 요청). 이유: Task 6이 Task 3·4의 인터페이스에 기대고, 미리 실행이 틀리면 엉뚱한 명령이 실행되므로 태스크마다 따로 검토한다. 구현은 아직 시작하지 않았다.

**Spec:** `docs/superpowers/specs/2026-12-10-haru-brain-design.md` 5.9(재기, ① 실시간 글로 미리 실행, ② 음성 준비 시간 재기, ⑦ 빠른 길 비율), 5.16(귀), 6절 ①.

## Global Constraints

- Windows 11, PowerShell 5.1. 단위 테스트는 실제 PowerShell·마이크·모델을 부르지 않는다(가짜 exec·가짜 recorder/transcriber).
- 음성 인식 모델·호출어는 바꾸지 않는다(Whisper large-v3-turbo, sherpa ko-zipformer).
- 미리 실행 대상은 **잘못 해도 해가 거의 없는 종류만**: `launchApp`·`openSite`·`volume`·`arrangeWindows`. 먼저 한 것을 **되돌리는 기능은 만들지 않는다**. 앱 끄기·포트 끄기·입력·확인 카드 명령·AI로 갈 말은 Whisper를 기다린다.
- 호출어 녹음의 미리 실행은 sherpa 글에 "하루야"가 들렸을 때만. 후속 듣기(`followup`)·받아쓰기(`dictation`)는 미리 실행하지 않는다. 확인 카드가 기다리는 중에도 하지 않는다.
- `voiceStats.jsonl`에는 **문장을 넣지 않는다**(시간·종류·이유만). 실행 기록(`history.jsonl`)의 개인정보 규칙은 이 단계에서 바뀌지 않는다(설계 5.5 "바뀌는 때").
- 화면 표시는 `orchestrator.notify()`/`notifyWhenFree()`만.
- 목표값(설계 5.9·5.16, 내 제안 값이라 측정 뒤 조정): 빠른 길 말 끝 → 실행 1.0초, 짧은 답 95% 이상, 빈 받아쓰기 3% 이하, 환각이 명령으로 실행 0건.
- 커밋 메시지는 영어 conventional + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 문서·대화는 한국어.
- 검증: `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`, `voice/`에서 `.venv\Scripts\python -m pytest tests -q`.

## Review Focus

1. **sherpa 글이 비거나 늦음**(펌프 큐가 넘쳐 프레임을 버림, sherpa 오류): `speechEnd.partial`이 ""이면 아무것도 미리 하지 않고 평소대로 Whisper를 기다린다 → Task 6 테스트 `빈 실시간 글은 미리 실행하지 않음`.
2. **sherpa는 "하루야"를 들었는데 Whisper 문장엔 없음**(라우트가 `ignore`): 이미 미리 실행한 명령을 두 번 하지 않고 "모르는 명령"도 띄우지 않으며 `early: 'ignored'`로 남긴다 → Task 6 테스트 `미리 실행 뒤 Whisper가 버려지면 다시 하지 않음`.
3. **두 귀가 다른 명령으로 들음**("크롬 켜" vs "크롬 꺼줘"): Whisper 쪽을 실행하고 "먼저 알아들었어요" 말풍선, `early: 'diff'` → Task 6 테스트 `다르게 들으면 Whisper를 따름`. `closeApp`은 대상이 아니므로 미리 끄는 일은 없다.
4. **환각 목록이 진짜 짧은 답을 지움**: "응"·"네"·"아니"·"2번"은 목록에 없어야 한다 → Task 1 테스트 `짧은 답은 환각이 아님`.
5. **시끄러운 방에서 말 시작 기준이 너무 올라가 녹음이 안 시작함**: 기준은 0.02를 넘지 않는다 → Task 2 테스트 `잡음이 커도 기준은 0.02까지`.

---

## 파일 구조

| 파일 | 할 일 |
|---|---|
| `voice/haru_voice/transcriber.py` | 환각 걸러내기, 빈 받아쓰기 이유(`last_empty`), 빈 결과 힌트 없이 다시 |
| `voice/haru_voice/recorder.py` | 잡음 기준 말 시작 문턱(`speech_threshold`, `MicBuffer.noise_floor`) |
| `voice/haru_voice/partial.py` | 녹음 끝에서 sherpa 마지막 글 얻기(`PartialReader.finish`, `PartialPump.finish`) |
| `voice/haru_voice/server.py` | `speechEnd` 이벤트, `transcript.empty` |
| `voice/haru_voice/train/export_bench.py` (새) | 녹음 63개 → Whisper·sherpa 글 JSONL |
| `app/src/main/voice/voiceClient.ts` | 새 이벤트·필드 읽기 |
| `app/src/main/voice/speechTimer.ts` (새) | 말 끝 → 받아쓰기·첫 반응·끝 시간 |
| `app/src/main/learn/voiceStats.ts` (새) | `voiceStats.jsonl` 쓰기·요약 |
| `app/src/main/voice/twoEars.ts` (새) | 짧은 답 두 귀 고르기 |
| `app/src/main/voice/earlyRun.ts` (새) | 미리 실행할 명령 고르기, 같은 명령 비교 |
| `app/src/main/orchestrator.ts` | `runEarly`, 미리 실행과 Whisper 비교, `lastLogged`, `voiceStats` 카드, 배운 표현 통계에 아낀 시간 |
| `app/src/main/commands/{types,matcher}.ts`, `voice/transcriptRoute.ts` | `voiceStats` 명령, `NEVER_WITHOUT_WAKE` |
| `app/src/main/index.ts`, `menu.ts` | 이벤트 연결, 타이머, 트레이 "음성 상태 보기" |
| `app/eval/voice/voiceBench.ts`·`app/eval/voice.eval.ts` (새) | 음성 평가 |
| `docs/architecture/voice.md`·`commands.md`·`eval.md` | 구조 문서 |

---

### Task 1: 환각 걸러내기와 빈 받아쓰기 이유 (Python)

**Files:**
- Modify: `voice/haru_voice/transcriber.py`, `voice/haru_voice/server.py`
- Test: `voice/tests/test_transcriber.py`, `voice/tests/test_server.py`

**Interfaces:**
- Produces:
  - `HALLUCINATIONS: frozenset[str]` — `normalize`(공백·문장부호 제거, 소문자)한 문장들. 최소: "다음영상에서만나요", "시청해주셔서감사합니다", "구독과좋아요부탁드립니다", "구독과좋아요", "mbc뉴스이덕영입니다", "끝까지시청해주셔서감사합니다", "오늘도시청해주셔서감사합니다". 짧은 답(응·네·아니·N번·그래·취소)은 넣지 않는다.
  - `is_hallucination(text: str) -> bool` — 정규화한 전체 글이 목록과 같으면 True.
  - `keep_segment(no_speech_prob: float, avg_logprob: float, compression_ratio: float) -> bool` — `compression_ratio > 2.4`이거나 `no_speech_prob > 0.6 and avg_logprob < -1.0`이면 False.
  - `Transcriber.last_empty: Optional[str]` — 마지막 `transcribe`가 빈 글이면 `"hallucination"` 또는 `"whisper_empty"`, 글이 있으면 None.
  - `transcript` 줄에 글이 비었을 때만 `"empty": "no_speech_start" | "whisper_empty" | "hallucination"`(녹음이 0이면 `no_speech_start`, 아니면 `transcriber.last_empty`, 없으면 `whisper_empty`).

- [ ] **Step 1: 실패하는 테스트**
  - `test_short_answers_are_not_hallucinations`: `is_hallucination(x)`가 "응","네","아니","2번","그래","취소"에서 False, "다음 영상에서 만나요."·"시청해 주셔서 감사합니다!"에서 True.
  - `test_keep_segment`: `(0.1, -0.3, 1.2)` True, `(0.7, -1.2, 1.2)` False, `(0.7, -0.5, 1.2)` True, `(0.1, -0.3, 2.6)` False.
  - `test_transcribe_drops_hallucination`: 가짜 모델이 세그먼트 "다음 영상에서 만나요."(좋은 확률)를 주면 `transcribe` → `""`, `last_empty == "hallucination"`.
  - `test_transcribe_drops_bad_segments`: 세그먼트 두 개 중 `no_speech_prob 0.8, avg_logprob -1.5`인 것은 빠지고 다른 것만 남음.
  - `test_empty_retries_without_hints`: 힌트가 있고 첫 실행이 빈 글, 오디오 0.5초 → 힌트 없이 한 번 더 부르고 그 글을 돌려줌. 오디오 0.2초면 다시 부르지 않음(`last_empty == "whisper_empty"`).
  - `test_server_transcript_empty_reason`(server): 가짜 recorder가 빈 배열 → `{"type":"transcript","text":"","source":"hotkey","empty":"no_speech_start"}`. 가짜 transcriber `last_empty="hallucination"` → `"empty":"hallucination"`. 글이 있으면 `empty` 키 없음.
  - 가짜 모델의 세그먼트는 `text`·`no_speech_prob`·`avg_logprob`·`compression_ratio` 속성을 가진 `SimpleNamespace`.
- [ ] **Step 2: 실패 확인** — `.venv\Scripts\python -m pytest tests/test_transcriber.py tests/test_server.py -q` → 새 테스트 FAIL.
- [ ] **Step 3: 구현** — `_run`이 `keep_segment`를 통과한 세그먼트만 잇고, `transcribe`가 끝에 `is_hallucination`이면 `""`. 빈 결과 다시 받아쓰기는 `hotwords`가 있었고 `audio.size >= 0.3 * 16000`일 때 한 번만. 버린 이유는 지금 진단 로그(`whisper empty …`)와 같은 형식으로 한 줄(`whisper dropped hallucination: …`). `server.py`의 `Transcriber` Protocol에 `last_empty`를 더하지 말고 `getattr(transcriber, "last_empty", None)`으로 읽는다(지금 가짜들과 맞게).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `pytest tests -q` 전체 PASS.
- [ ] **Step 5: 커밋** — `fix(voice): drop Whisper hallucinations and report why a transcript is empty`

### Task 2: 마이크 잡음에 맞춘 말 시작 기준 (Python)

**Files:**
- Modify: `voice/haru_voice/recorder.py`
- Test: `voice/tests/test_recorder.py`

**Interfaces:**
- Produces:
  - `speech_threshold(noise_floor: Optional[float]) -> float` — None이면 `THRESHOLD`(0.01), 아니면 `min(0.02, max(0.004, noise_floor * 3))`.
  - `MicBuffer.noise_floor() -> Optional[float]` — 듣지 않는 동안 `push`된 프레임 RMS의 최근 300개(약 9초) 중 20번째 백분위. 100개 미만이면 None.
  - `collect(..., threshold: float = THRESHOLD)` — 말 시작·끝·진단 로그가 이 값을 쓴다. 진단 로그에 `threshold {threshold:.4f}`.
  - `Recorder.record`가 `threshold=speech_threshold(self._buffer.noise_floor())`를 넘긴다. `trim_wake_preroll`은 그대로 `THRESHOLD`.
- [ ] **Step 1: 실패하는 테스트**
  - `test_speech_threshold`: `None→0.01`, `0.002→0.006`, `0.0005→0.004`, `0.05→0.02`(잡음이 커도 기준은 0.02까지).
  - `test_noise_floor_needs_frames`: 99개 push → None, 100개(RMS 0.002 고정) → 약 0.002.
  - `test_noise_floor_ignores_recording`: `begin()` 뒤 push한 큰 프레임은 잡음 바닥에 들어가지 않음.
  - `test_collect_uses_threshold`: RMS 0.007 프레임이 이어지는 소리는 `threshold=0.006`이면 말로 시작하고, 기본값(0.01)이면 3초 뒤 빈 배열.
- [ ] **Step 2: 실패 확인** — `pytest tests/test_recorder.py -q` → FAIL.
- [ ] **Step 3: 구현** — `MicBuffer.push`의 듣지 않는 갈래에서 `deque(maxlen=300)`에 `rms(frame)`를 넣는다(락 안, 막히지 않게 계산만). 백분위는 `numpy.percentile(…, 20)`.
- [ ] **Step 4: 통과 확인** — `pytest tests -q` 전체 PASS.
- [ ] **Step 5: 커밋** — `feat(voice): adapt the speech-start threshold to the mic noise floor`

### Task 3: 녹음이 끝나면 sherpa 마지막 글을 먼저 보냄 (Python)

**Files:**
- Modify: `voice/haru_voice/partial.py`, `voice/haru_voice/server.py`
- Test: `voice/tests/test_partial.py`, `voice/tests/test_server.py`

**Interfaces:**
- Produces:
  - `PartialReader.finish() -> str` — 스트림에 `input_finished()`를 알리고 `is_ready` 동안 디코딩해 끝난 조각까지 합친 전체 글(앞뒤 공백 없음). 보고 간격(`min_interval_s`)과 무관.
  - `PartialPump.finish(timeout: float = 0.3) -> str` — 더 받지 않고, 큐에 남은 프레임을 모두 `reader.feed`에 넣은 뒤 `reader.finish()`의 글을 돌려준다. 시간 안에 못 끝내거나 오류면 마지막으로 보고한 글(없으면 ""). `finish` 뒤에는 emit하지 않는다(지금 `stop`과 같음). `stop()`은 남겨 둔다.
  - 새 줄 `{"type":"speechEnd","partial": str, "source": "hotkey"|"wake"|"followup"}` — 녹음이 끝나고 **Whisper 전에**, 녹음이 비지 않았고 `source != "dictation"`이고 `partial_factory`가 있을 때만. 서버의 `pump.stop()` 자리를 `pump.finish()`로 바꾼다.
- [ ] **Step 1: 실패하는 테스트**
  - `test_reader_finish_flushes_tail`(partial, 가짜 인식기: `input_finished` 뒤에야 마지막 글 "크롬 켜줘"를 줌) → `finish() == "크롬 켜줘"`.
  - `test_pump_finish_drains_queue`: 프레임 5개 push 직후 `finish()` → 5개 모두 feed됨, 돌려준 글은 reader.finish 값, 그 뒤 emit 없음.
  - `test_pump_finish_falls_back_on_error`: `reader.finish`가 예외 → 마지막 보고 글.
  - `test_server_emits_speech_end_before_transcript`(server): 출력 순서 `listening` → (partial…) → `speechEnd{partial, source:"hotkey"}` → `transcript`.
  - `test_server_no_speech_end_for_dictation_or_empty`: dictation 녹음, 빈 녹음에서는 `speechEnd` 없음.
- [ ] **Step 2: 실패 확인** — `pytest tests/test_partial.py tests/test_server.py -q` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로.
- [ ] **Step 4: 통과 확인** — `pytest tests -q` 전체 PASS.
- [ ] **Step 5: 커밋** — `feat(voice): emit the final sherpa text as speechEnd before Whisper`

### Task 4: 시간 재기와 `voiceStats.jsonl` (Electron)

**Files:**
- Create: `app/src/main/voice/speechTimer.ts`, `app/src/main/learn/voiceStats.ts`
- Modify: `app/src/main/voice/voiceClient.ts`, `app/src/main/orchestrator.ts`, `app/src/main/index.ts`
- Test: `app/tests/voice/speechTimer.test.ts`, `app/tests/learn/voiceStats.test.ts`, `app/tests/voice/voiceClient.test.ts`

**Interfaces:**
- Produces:
  - `voiceClient.ts`: `export type EmptyReason = 'no_speech_start' | 'whisper_empty' | 'hallucination'`. `VoiceEvent`에 `{ type: 'speechEnd'; partial: string; source: TranscriptSource }`, `transcript`에 `empty?: EmptyReason`(모르는 값은 버림).
  - `SpeechTimer`(`constructor(now: () => number = Date.now)`): `ended(): void`(speechEnd를 받은 때), `heard(): void`(transcript를 받은 때, `ended`가 없었으면 이때를 시작으로), `reacted(): void`(첫 화면 표시, 두 번째부터 무시, `ended`/`heard` 전이면 무시), `done(): { asrMs?: number; firstMs?: number; doneMs: number } | null`(시작이 없으면 null, 부른 뒤 비움). `asrMs = heard − ended`, `firstMs = reacted − 시작`, `doneMs = done − 시작`.
  - `VoiceStat = { at: number; source: TranscriptSource; by?: HandledBy; asrMs?: number; firstMs?: number; doneMs?: number; early?: 'same' | 'diff' | 'ignored'; empty?: EmptyReason; ear?: 'sherpa' | 'conflict' }`. **문장 칸 없음.**
  - `VoiceStatsLog`(`constructor(file: string, now?: () => number)`): `record(e: Omit<VoiceStat, 'at'>): void`(던지지 않음, `HistoryLog`처럼 2,000줄 유지), `summary(days = 7): VoiceSummary`.
  - `VoiceSummary = { recordings: number; fast: { firstMs: number | null; doneMs: number | null }; ai: { firstMs: number | null; doneMs: number | null }; emptyRate: number | null; hallucinations: number; early: number; earlySame: number }` — `fast`는 `by`가 rule·learned, `ai`는 ai·card의 중앙값. `emptyRate = empty 있는 줄 / 전체`.
  - Orchestrator: `get lastLogged(): { by: HandledBy; at: number } | null`(지금 `log()`가 쓸 때 채움).
  - index.ts: `speechEnd` → `timer.ended()`, `transcript` → `timer.heard()`, 오버레이에 넘기는 `present`를 감싸 `timer.reacted()`, `handleTranscript` 끝(`finally`)과 `ignore` 라우트에서 `voiceStats.record({source, by: 그 말 뒤 lastLogged(at ≥ 시작)일 때만, ...timer.done(), empty})`. 파일은 `%APPDATA%\Haru\voiceStats.jsonl`.
- [ ] **Step 1: 실패하는 테스트**
  - `speechTimer`: 가짜 시계로 ended 1000 → heard 1400 → reacted 1500 → reacted 1900 → done 2600 ⇒ `{asrMs:400, firstMs:500, doneMs:1600}`. ended 없이 heard 1000 → done 1300 ⇒ `{doneMs:300}`, asrMs 없음. done 두 번째는 null.
  - `voiceStats`: 기록 4줄(rule 1s/0.3s, learned 2s, ai 5s, empty 하나) → `fast.doneMs` 중앙값, `ai.doneMs`, `emptyRate 0.25`, 8일 전 줄은 빠짐. 파일에 `text` 키가 없음. 깨진 줄은 건너뜀.
  - `voiceClient` 파싱: speechEnd 줄, `empty:"hallucination"`, 모르는 `empty` 값은 필드 없음.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/voice/speechTimer.test.ts tests/learn/voiceStats.test.ts tests/voice/voiceClient.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 위대로. index.ts 연결은 지금 `transcript` 처리 흐름(약 1272줄)을 따른다.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `npm test`·`npm run typecheck` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): time speech end to reaction and keep text-free voice stats`

### Task 5: 짧은 답은 두 귀로 (Electron)

**Files:**
- Create: `app/src/main/voice/twoEars.ts`
- Modify: `app/src/main/index.ts`
- Test: `app/tests/voice/twoEars.test.ts`

**Interfaces:**
- Consumes: Task 3의 `speechEnd.partial`, Task 4의 `voiceStats`.
- Produces: `pickAnswer(whisper: string, partial: string | null): { text: string; from: 'whisper' | 'sherpa' } | { conflict: true } | null`. "답"은 `matchIntent(t)`가 `confirm`·`choose`인 글. sherpa 글은 다듬은 길이 8자 이하일 때만 본다. 규칙:
  - Whisper가 답이고 sherpa가 답이 아니거나 같은 답 → `{text: whisper, from: 'whisper'}`
  - Whisper가 답이 아니거나 비었고 sherpa가 답 → `{text: partial, from: 'sherpa'}`
  - 둘 다 답인데 다름(yes↔no, 다른 번호) → `{conflict: true}`
  - 둘 다 답이 아님 → null(지금처럼 Whisper 글을 쓴다)
- index.ts: **카드가 답을 기다릴 때만**(`orch.waitingCard !== null`) transcript 처리 앞에서 `pickAnswer(e.text, 직전 speechEnd.partial)`. sherpa를 쓰면 그 글로 `routeTranscript`(source는 그대로), `ear: 'sherpa'` 기록. 충돌이면 카드를 그대로 두고 `notify` 하지 않으며 말풍선 대신 `followUp`을 한 번 더 열고 `ear: 'conflict'` 기록(카드를 덮지 않게, 실패 조건 "확인 건너뜀" 방지).
- [ ] **Step 1: 실패하는 테스트** — `twoEars.test.ts`: ("응","응")→whisper, ("", "응")→sherpa "응", ("다음 영상에서 만나요","네")→sherpa, ("응","아니")→conflict, ("1번","2번")→conflict, ("크롬 켜줘", null)→null, sherpa 글 "응 그런데 잠깐만 기다려 봐"(8자 넘음)→ Whisper만 봄.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/voice/twoEars.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — PASS, `npm test` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): read short card answers with both recognizers`

### Task 6: 실시간 글로 미리 실행 (Electron)

**Files:**
- Create: `app/src/main/voice/earlyRun.ts`
- Modify: `app/src/main/orchestrator.ts`, `app/src/main/index.ts`
- Test: `app/tests/voice/earlyRun.test.ts`, `app/tests/orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 3 `speechEnd`, Task 4 `voiceStats`·`SpeechTimer`.
- Produces:
  - `EARLY_KINDS: ReadonlySet<Intent['kind']>` = `launchApp`, `openSite`, `volume`, `arrangeWindows`.
  - `earlyIntent(partial: string, source: TranscriptSource, match: (t: string) => Intent | null): Intent | null` — `hotkey`면 `match(partial.trim())`, `wake`면 `splitWakeWord(partial)`이 `heard`이고 `rest`가 비지 않을 때 `match(rest)`, 그 밖의 source·빈 글은 null. 결과가 `EARLY_KINDS`가 아니면 null.
  - `sameIntent(a: Intent, b: Intent): boolean` — 종류와 값이 같음(앱·사이트 이름은 공백 무시·대소문자 무시, `arrangeWindows`는 배치 목록 전체 비교).
  - Orchestrator `runEarly(intent: Intent, source: SpeechSource): Promise<void>` — 지금 규칙 길(`run` → `log(…,'rule')` → `show`)로 실행하고 `{intent, at}`을 기억한다. 확인 카드가 기다리는 중(`waitingCard`)이면 아무것도 안 함.
  - `handleTranscript` 맨 앞: 10초 안의 미리 실행이 있으면 꺼내고(한 번만), 규칙이 같은 명령으로 읽으면 **다시 실행·기록하지 않고** 끝(`early: 'same'`). 다르면 평소대로 처리한 뒤 `notifyWhenFree(bubble(`'${먼저 들은 글}'로 먼저 알아들었어요`))`(`early: 'diff'`).
  - Orchestrator `dropEarly(): boolean` — index.ts가 `ignore` 라우트에서 부름. 미리 실행이 있었으면 true(`early: 'ignored'`), 화면엔 아무것도 띄우지 않음.
  - `get lastEarly(): 'same' | 'diff' | null` — 이번 말의 비교 결과(voiceStats용, 읽으면 비움).
  - index.ts: `speechEnd`에서 `earlyIntent(e.partial, e.source, matchIntent)`가 있으면 `orch.runEarly(...)`.
- [ ] **Step 1: 실패하는 테스트**
  - `earlyRun.test.ts`: hotkey "크롬 켜줘"→launchApp, wake "하루야 크롬 켜줘"→launchApp, wake "크롬 켜줘"(호출어 없음)→null, followup "응"→null, dictation→null, hotkey "크롬 꺼줘"(closeApp)→null, hotkey "포트 3000 꺼줘"→null, 빈 글→null(**빈 실시간 글은 미리 실행하지 않음**). `sameIntent`: "Chrome"과 "chrome " 같음, 볼륨 30과 40 다름.
  - 오케스트레이터: `runEarly(launchApp 크롬)` 뒤 `handleTranscript("크롬 켜줘")` → `launchApp` 한 번만 불림, 기록 한 줄, `lastEarly === 'same'`.
  - **다르게 들으면 Whisper를 따름**: `runEarly(크롬)` 뒤 `handleTranscript("엣지 켜줘")` → 엣지도 실행, "먼저 알아들었어요" 말풍선이 결과 뒤에, `lastEarly === 'diff'`.
  - **미리 실행 뒤 Whisper가 버려지면 다시 하지 않음**: `runEarly` 뒤 `dropEarly()` → true, 실행 한 번, 화면 표시 추가 없음.
  - 카드 대기 중 `runEarly` → 아무것도 실행 안 함. 11초 뒤 `handleTranscript`는 미리 실행을 보지 않음(평소대로 실행).
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/voice/earlyRun.test.ts` 와 오케스트레이터 테스트 → FAIL.
- [ ] **Step 3: 구현** — 위대로. Spotify 가드(`matchRule`)는 대상 종류에 Spotify가 없어 필요 없다.
- [ ] **Step 4: 통과 확인** — `npm test`·`npm run typecheck` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): run safe rule commands on the final live text before Whisper`

### Task 7: "얼마나 빨라?"와 배운 표현 통계 (Electron)

**Files:**
- Modify: `app/src/main/commands/types.ts`, `commands/matcher.ts`, `voice/transcriptRoute.ts`, `orchestrator.ts`, `learn/history.ts`, `menu.ts`, `index.ts`
- Test: `app/tests/commands/matcher.test.ts`, `app/tests/learn/history.test.ts`, 오케스트레이터 테스트, `app/tests/voice/transcriptRoute.test.ts`

**Interfaces:**
- Consumes: Task 4 `VoiceStatsLog.summary`.
- Produces:
  - Intent `{ kind: 'voiceStats' }` — "얼마나 빨라(요)?", "귀 상태 어때?", "받아쓰기 상태 어때?", "잘 들려?" (조사·물음표 무시). `NEVER_WITHOUT_WAKE`에 넣고 말투 학습 대상이 아님(`NOT_LEARNED`).
  - Orchestrator 의존성 `voiceStats?: { summary(days?: number): VoiceSummary }`. 카드 제목 "음성 상태 (최근 7일)", 줄: "빠른 길: 첫 반응 N초 · 끝 N초", "AI: 첫 반응 N초 · 끝 N초", "미리 실행: N번 (같게 들음 N%)", "빈 받아쓰기: N% (목표 3%)", "걸러 낸 환각: N번". 기록이 없으면 말풍선 "아직 잰 기록이 없어요".
  - 트레이 메뉴 "음성 상태 보기" → 같은 카드.
  - `HistoryLog.noAiCount(days: number): number`(noAiRate와 같은 셈의 분자), 오케스트레이터 의존성 `learning.stats()`(index.ts가 만듦)의 결과에 `local7d: number`. "얼마나 배웠어?" 말풍선 끝에 `, 아낀 시간 약 N분 · 약 $X`(local7d × AI 중앙 시간·비용, `aiBudget` 기록이 없으면 이 부분 생략).
- [ ] **Step 1: 실패하는 테스트** — 매처: 네 문장 → voiceStats, "얼마나 빨리 켜져?" → voiceStats 아님. 라우트: 호출어 없는 "얼마나 빨라?" → ignore. 히스토리: rule 3·ai 1(7일 안) → `noAiCount(7) === 3`. 오케스트레이터: 가짜 summary → 카드 줄 다섯, 빈 summary → 말풍선. stats: local7d 3, AI 중앙 4초·$0.002 → 말풍선 끝이 ", 아낀 시간 약 12초 · 약 $0.006"(1분 미만이면 초, 넘으면 분으로 반올림). AI 기록이 없으면 이 부분 없음.
- [ ] **Step 2: 실패 확인** — 해당 테스트 FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `npm test`·`npm run typecheck`·`npx electron-vite build` PASS.
- [ ] **Step 5: 커밋** — `feat(voice): show speed and ear stats, and time saved by learning`

### Task 8: 음성 평가, 음성 준비 시간, 문서

**Files:**
- Create: `voice/haru_voice/train/export_bench.py`, `voice/tests/test_export_bench.py`, `app/eval/voice/voiceBench.ts`, `app/eval/voice.eval.ts`
- Modify: `app/package.json`(스크립트 `"eval:voice": "vitest run -c vitest.eval.config.mts eval/voice.eval.ts"`), `docs/architecture/voice.md`·`commands.md`·`eval.md`, `docs/roadmap.md`, 이 계획의 "기록"

**Interfaces:**
- Consumes: Task 1 `Transcriber.last_empty`, Task 3 `PartialReader.finish`, Task 5 `pickAnswer`, Task 6 `sameIntent`.
- Produces:
  - `bench_rows(clips: list[tuple[int, np.ndarray]], refs: list[str], transcribe: Callable[[np.ndarray], tuple[str, Optional[str]]], partial: Callable[[np.ndarray], str]) -> list[dict]` — 행 `{n, ref, whisper, sherpa, empty}`. `python -m haru_voice.train.export_bench [--out PATH]`이 `data/bench/NNN.wav`(정답은 `BENCH_PHRASES[n-1]`)를 지금 `TRANSCRIBE_OPTIONS`·`DEFAULT_HINTS`와 sherpa 모델로 돌려 `voice/data/bench/transcripts.jsonl`(커밋 안 함)에 쓴다.
  - `scoreBench(rows: BenchRow[]): BenchScore` — 정답 쪽 기대 = `matchIntent(호출어 뗀 ref)`. 짧은 답 묶음(기대가 confirm·choose)은 `pickAnswer(whisper, sherpa)`의 글로, 명령 묶음(기대가 그 밖의 Intent)은 Whisper 글로 `matchIntent` 후 `sameIntent`. 기대가 null인 문장은 "문장" 묶음으로 CER만. `BenchScore = { short: {ok, n}; command: {ok, n}; empty: number; hallucinationRun: number }` — `hallucinationRun`은 Whisper 글이 환각 목록인데 명령으로 읽힌 수.
  - `voice.eval.ts`: 파일이 없으면 건너뜀(skip, 안내 한 줄). 있으면 표를 출력하고 `eval/results/voice-YYYYMMDD-HHmm.json`에 저장. 목표와 비교해 넘었는지 표시(실패로 막지 않음, 측정용).
- [ ] **Step 1: 실패하는 테스트** — `test_export_bench.py`: 가짜 transcribe·partial로 행 두 개, `empty` 전달. `voiceBench.test.ts`(app `tests/eval/`): 행 "응"/whisper ""/sherpa "응" → short ok, "크롬 켜줘"/whisper "크롬 꺼줘" → command 실패, 환각 글 → `hallucinationRun` 0(명령으로 안 읽히므로).
- [ ] **Step 2: 실패 확인** — 두 테스트 FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `pytest tests -q`, `npm test` PASS.
- [ ] **Step 5: 실제 측정(Claude가 함)** — `voice/`에서 `.venv\Scripts\python -m haru_voice.train.export_bench` → `app/`에서 `npm run eval:voice`. 짧은 답·명령 정답률, 빈 받아쓰기 수, 환각 실행 수를 "기록"에 적는다. 같은 녹음으로 Task 1·5 전(이 브랜치 시작 커밋)과 비교할 수 있으면 같이 적는다(`git stash` 없이 `git worktree`로 이전 커밋을 따로 돌림).
- [ ] **Step 6: 음성 준비 시간(Claude가 함)** — `voice/`에서 `'{"cmd":"shutdown"}' | .venv\Scripts\python -m haru_voice`를 두 번(두 번째는 디스크 캐시가 데워진 상태) 돌려 `[haru_voice] models loaded in …s`를 적는다. 5초를 넘으면 무엇이 큰지(Whisper·sherpa 각각 시간, CUDA 초기화) 로그를 더해 재고 원인을 "기록"에 적는다(고치기는 따로 정함).
- [ ] **Step 7: 문서** — `voice.md`(환각·빈 이유·잡음 기준·speechEnd·미리 실행·두 귀), `commands.md`(voiceStats, 아낀 시간), `eval.md`(eval:voice), `docs/architecture/README.md` 목록 줄 확인. 로드맵 3.6단계 ①에 `[추가]` 구현 결과 한 줄과 사용자 확인 남은 것(진짜 마이크로: 미리 실행 체감, "응" 두 귀, 잡음 기준이 조용한 방·시끄러운 방에서 시작하는지, 녹음 세트에 짧은 답·뇌 문장 더 녹음).
- [ ] **Step 8: 커밋** — `feat(eval): voice bench from recordings and measure model load time`

---

## 설계와 다르게 한 것

- 설계 5.9는 시간 기록을 "`history.jsonl`의 시간 칸"에 두라고 했다. `history.jsonl` 줄은 결과를 화면에 띄우기 **전에** 쓰여서 첫 반응·끝 시간을 담을 수 없다. 그래서 문장 없는 `voiceStats.jsonl`로 따로 둔다(④ 기억에서 요청 기록과 합칠지 다시 본다).
- 설계 5.16 ④ "고침 사전 넓히기"는 이 계획에서 만들지 않는다. "아니, ○○" 고치기는 이미 들은 이름을 별명으로 배우고(`Orchestrator.correct` → `learnAlias`), 그 밖의 고침은 대부분 이름이다. 이름이 아닌 받아쓰기 오류가 실사용 기록에서 되풀이되면 그때 계획을 쓴다(로드맵 `[추가]`).
- 설계 5.9 ② "음성 준비 8초 → 5초"는 이미 동시 로딩이라 재기만 한다(Task 8 Step 6).

## 기록

- 2026-12-12: 사용자 Claude Code 사용량이 다 되어 클라우드 세션에서 `main`에 바로 구현(사용자 요청). 서브에이전트 검토 대신 태스크마다 테스트 먼저·통과 확인·커밋으로 진행. Task 1~8 코드·테스트·문서 끝.
- 확인(Linux 클라우드): voice pytest 199개 통과, 1개 실패는 openwakeword가 Linux에 안 깔려서(`test_export.py`, 환경 탓). app vitest는 Windows 전용 2개(`mcpConnection`의 cmd.exe, `windows.test.ts`의 바로가기 대상) 말고 모두 통과. `npm run typecheck`·`npx electron-vite build` 통과.
- 정한 것: 미리 실행이 못 찾으면(앱·사이트 없음) 아무것도 띄우지 않고 Whisper 글을 평소대로 처리한다. 미리 실행 뒤 Whisper가 빈 글이면 `ignored`로 두고 더 띄우지 않는다. 호출어 녹음의 미리 실행 글은 호출어를 뗀 뒷말로 저장한다. 받아쓰기(dictation)도 음성 기록에 시간만 남긴다. Python 잡음 기준은 기본값과 같으면 `collect`에 넘기지 않는다(기존 테스트 호환). 두 귀 충돌은 말풍선 없이 후속 듣기를 한 번 더 연다.
- **못 한 것(사용자 PC 필요)**: Step 5 실제 측정과 Step 6 음성 준비 시간. 클라우드에는 녹음(`voice/data`는 커밋 안 함)·GPU·모델·Windows가 없다. PC에서 `voice/`의 `.venv\Scripts\python -m haru_voice.train.export_bench` → `app/`의 `npm run eval:voice`, 그리고 `'{"cmd":"shutdown"}' | .venv\Scripts\python -m haru_voice` 두 번으로 `models loaded in …s`를 재서 여기에 적는다. 로드맵 3.6단계 `[추가] ① 구현 결과`에 남은 확인을 적었다.
