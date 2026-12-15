"""JSON Lines 서버: stdin 명령을 읽고 stdout으로 이벤트를 한 줄씩 내보낸다.

스레드 구조:
- stdin 읽기 스레드: 줄을 읽어 일(job)을 큐에 넣는다. listen은 읽는 순간 녹음 중이면 버린다.
- WakeLoop 스레드: 마이크 프레임을 감지기에 넣고, 발동하면 같은 큐에 일을 넣는다.
- 메인 스레드(run_server): 큐에서 하나씩 꺼내 처리한다(녹음·인식·wake·session 명령).
- SessionLoop 스레드(계속 듣기): 말 단위로 자른 소리를 UtteranceQueue에 넣고 일을 하나 넣는다.
  받아쓰기는 메인 스레드만 한다(모델 하나). 이 스레드의 콜백은 줄을 쓰거나 일을 넣기만 한다
  (SessionLoop의 start/stop/pause/resume을 부르면 그쪽 락과 맞물려 멈춘다).
stdout 쓰기는 하나의 락을 거친다. 녹음 중 표시(busy)도 같은 락으로 바꿔서, transcript를
받자마자 Electron이 보낸 listen이 "아직 녹음 중"으로 잘못 버려지지 않게 한다.
"""
import json
import math
import queue
import sys
import threading
import time
from collections import deque
from typing import Callable, Optional, Protocol, TextIO

import numpy as np

from .partial import PartialPump, PartialReader
from .recorder import HOTKEY_PREROLL_FRAMES, WAKE_PREROLL_FRAMES
from .session import SessionLoop, UtteranceQueue
from .transcriber import clean_hints
from .wake import SAMPLE_RATE, Rechunker, WakeDetector, WakeGate, save_clip

WAKE_QUEUE_FRAMES = 100  # 감지 스레드가 밀리면 오래된 프레임부터 버린다
CLIP_SAMPLES = 2 * SAMPLE_RATE  # HARU_WAKE_CLIPS로 저장하는 길이(직전 2초)
DEFAULT_UNAVAILABLE_REASON = "wake word model not loaded"


class Recorder(Protocol):
    def record(
        self,
        preroll_frames: int = HOTKEY_PREROLL_FRAMES,
        wake: bool = False,
        followup: bool = False,
        on_frame: Optional[Callable[[np.ndarray], None]] = None,
        dictation: bool = False,
    ) -> np.ndarray: ...


class Transcriber(Protocol):
    device: str

    def transcribe(self, audio: np.ndarray) -> str: ...  # 세션 말에는 log_text=False도 넘긴다

    def set_hints(self, words: list[str]) -> None: ...


class ClipSink(Protocol):
    def save(self, audio: np.ndarray, text: str, source: str, now: float) -> Optional[str]: ...


def _log(msg: str) -> None:
    print(f"[haru_voice] {msg}", file=sys.stderr, flush=True)


class WakeLoop:
    """마이크 프레임 → Rechunker → 감지기 → WakeGate. 발동하면 on_wake(score)를 부른다.

    on_wake가 True를 돌려주면(서버가 녹음을 맡음) 스스로 멈추고, 녹음이 끝나 resume()이
    불릴 때까지 프레임을 버린다. False면(이미 녹음 중) 계속 감지한다.
    테스트는 start() 없이 feed()를 직접 불러 동기적으로 돌린다.
    """

    @property
    def detector(self) -> WakeDetector:
        return self._detector

    def __init__(
        self,
        detector: WakeDetector,
        gate: WakeGate,
        on_wake: Optional[Callable[[float], bool]] = None,
        clock: Callable[[], float] = time.monotonic,
        clip_dir: Optional[str] = None,
    ):
        self._detector = detector
        self._gate = gate
        self._on_wake = on_wake
        self._clock = clock
        self._clip_dir = clip_dir
        self._rechunker = Rechunker()
        self._lock = threading.Lock()  # 감지기·Rechunker·상태를 감지 스레드와 메인 스레드가 같이 만진다
        self._enabled = False
        self._paused = False
        self._ring: deque[np.ndarray] = deque()  # 클립 저장용 최근 프레임
        self._ring_samples = 0
        self._last_reset_error: Optional[str] = None
        self._frames: queue.Queue[np.ndarray] = queue.Queue(maxsize=WAKE_QUEUE_FRAMES)
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    # --- 설정 (메인 스레드) ---

    @property
    def enabled(self) -> bool:
        return self._enabled

    def set_on_wake(self, cb: Optional[Callable[[float], bool]]) -> None:
        with self._lock:
            self._on_wake = cb

    def set_enabled(self, enabled: bool) -> None:
        with self._lock:
            if enabled and not self._enabled:
                self._reset_locked()  # 꺼져 있던 동안의 상태를 버리고 새로 시작
            self._enabled = enabled

    def set_threshold(self, t: float) -> None:
        with self._lock:
            self._gate.set_threshold(t)

    def pause(self) -> None:
        with self._lock:
            self._paused = True

    def resume(self) -> None:
        """감지기·Rechunker를 비우고 재개한다. 녹음 전에 쌓인 프레임도 버린다."""
        with self._lock:
            self._reset_locked()
            self._paused = False
        while True:
            try:
                self._frames.get_nowait()
            except queue.Empty:
                break

    def _reset_locked(self) -> None:
        # 감지기 reset이 실패해도 메인 루프(resume·set_enabled)로 예외가 나가면 안 된다.
        # 같은 오류는 한 번만 남긴다.
        try:
            self._detector.reset()
            self._last_reset_error = None
        except Exception as e:
            msg = f"{type(e).__name__}: {e}"
            if msg != self._last_reset_error:
                _log(f"wake detector reset error: {msg}")
            self._last_reset_error = msg
        self._rechunker.reset()
        self._ring.clear()
        self._ring_samples = 0

    # --- 프레임 입력 ---

    def sink(self, frame: np.ndarray) -> None:
        """MicBuffer가 오디오 콜백 스레드에서 부른다. 절대 막히지 않는다."""
        while True:
            try:
                self._frames.put_nowait(frame)
                return
            except queue.Full:
                try:
                    self._frames.get_nowait()  # 가장 오래된 것 버림
                except queue.Empty:
                    pass

    def drain_for_test(self) -> list[np.ndarray]:
        out = []
        while True:
            try:
                out.append(self._frames.get_nowait())
            except queue.Empty:
                return out

    def feed(self, frame: np.ndarray) -> None:
        fired: Optional[float] = None
        clip: Optional[np.ndarray] = None
        with self._lock:
            if self._paused or not self._enabled:
                return
            if self._clip_dir:
                self._ring.append(frame)
                self._ring_samples += len(frame)
                while self._ring_samples - len(self._ring[0]) >= CLIP_SAMPLES:
                    self._ring_samples -= len(self._ring.popleft())
            for chunk in self._rechunker.push(frame):
                score = self._detector.feed(chunk)
                if self._gate.check(score, self._clock()):
                    fired = score
                    if self._clip_dir:
                        clip = np.concatenate(list(self._ring))[-CLIP_SAMPLES:]
                    # on_wake는 큐에 넣기만 하므로 락 안에서 불러도 된다
                    if self._on_wake is not None and self._on_wake(score):
                        self._paused = True
                    break
        if fired is None:
            return
        _log(f"wake {fired:.2f}")
        if clip is not None:
            try:
                path = save_clip(self._clip_dir, clip, fired, time.time())
                _log(f"wake clip saved: {path}")
            except Exception as e:
                _log(f"wake clip save failed: {e}")

    # --- 스레드 ---

    def start(self) -> None:
        if self._thread is not None:
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="haru-wake", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        t, self._thread = self._thread, None
        if t is not None and t is not threading.current_thread():
            t.join(timeout=2)

    def thread_alive(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def _run(self) -> None:
        last_error = None
        while not self._stop.is_set():
            try:
                frame = self._frames.get(timeout=0.1)
            except queue.Empty:
                continue
            try:
                self.feed(frame)
                last_error = None
            except Exception as e:  # 감지기가 한 번 실패해도 스레드는 산다. 같은 오류는 한 번만 남긴다
                msg = f"{type(e).__name__}: {e}"
                if msg != last_error:
                    _log(f"wake detector error: {msg}")
                last_error = msg


class _Output:
    """stdout 쓰기와 녹음 중 표시를 하나의 락으로 묶는다."""

    def __init__(self, stdout: TextIO):
        self._stdout = stdout
        self._lock = threading.Lock()
        self._busy = False

    def emit(self, obj: dict, *, end_recording: bool = False) -> None:
        with self._lock:
            self._stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
            self._stdout.flush()
            if end_recording:
                self._busy = False

    def try_begin_recording(self) -> bool:
        with self._lock:
            if self._busy:
                return False
            self._busy = True
            return True


def _read_stdin(
    stdin: TextIO,
    jobs: "queue.Queue[tuple]",
    out: _Output,
    on_session_off: Optional[Callable[[], None]] = None,
) -> None:
    try:
        while True:
            line = stdin.readline()
            if not line:
                break  # EOF
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
                cmd = msg.get("cmd")
            except (json.JSONDecodeError, AttributeError):
                jobs.put(("emit", {"type": "error", "message": f"invalid json: {line}"}))
                continue
            if cmd == "shutdown":
                break
            if cmd == "listen":
                # 녹음 중(단축키·호출어 무관)이면 버린다. 읽는 순간에 판단한다.
                if out.try_begin_recording():
                    mode = "dictation" if msg.get("dictation") is True else "followup" if msg.get("followup") is True else None
                    jobs.put(("listen", mode))
            elif cmd == "wake":
                jobs.put(("wake_cmd", msg))
            elif cmd == "hints":
                jobs.put(("hints", msg.get("words")))  # 녹음 중이면 다음 녹음부터
            elif cmd == "session":
                on = msg.get("on")
                if not isinstance(on, bool):
                    jobs.put(("emit", {"type": "error", "message": "session needs a boolean on"}))
                    continue
                if not on and on_session_off is not None:
                    on_session_off()  # 끄라는 명령을 읽는 순간 대기 중인 말을 버린다(앞 일을 기다리지 않는다)
                jobs.put(("session", (on, msg.get("carry") is True)))
            else:
                jobs.put(("emit", {"type": "error", "message": f"unknown cmd: {cmd}"}))
    except Exception as e:
        _log(f"stdin read failed: {e}")
    jobs.put(("shutdown", None))


def _is_number(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def run_server(
    stdin: TextIO,
    stdout: TextIO,
    recorder: Recorder,
    transcriber: Transcriber,
    wake: Optional[WakeLoop] = None,
    wake_unavailable_reason: Optional[str] = None,
    clips: Optional["ClipSink"] = None,
    partial_factory: Optional[Callable[[], PartialReader]] = None,
    session_factory: Optional[Callable[[Callable[[dict], None], Callable[[int, np.ndarray], None]], SessionLoop]] = None,
) -> None:
    """partial_factory(호출어 모델이 있을 때): 녹음하는 동안 실시간 글을 partial 줄로 보낸다.

    session_factory(emit, on_audio): 계속 듣기 세션을 만든다. 없으면 session 명령에 unavailable로 답한다."""
    out = _Output(stdout)
    jobs: queue.Queue[tuple] = queue.Queue()
    utterances = UtteranceQueue()
    closing = threading.Event()  # session off를 읽은 뒤 ~ 다음 on까지: 대기 중인 말을 더는 받아쓰지 않는다
    status_lock = threading.Lock()  # 세션이 스스로 끝났다는 줄과 내가 보내는 on:true가 순서대로 나가게
    session: Optional[SessionLoop] = None

    def session_emit(obj: dict) -> None:  # 세션 스레드(SessionLoop의 락 안): 줄을 쓰거나 일을 넣기만 한다
        if obj.get("type") == "sessionStatus":
            with status_lock:
                out.emit({k: v for k, v in obj.items() if k != "source"})
            jobs.put(("session_ended", None))  # 호출어를 다시 깨우는 일은 메인 스레드가
            return
        out.emit(obj)

    def session_audio(seq: int, audio: np.ndarray) -> None:  # 세션 스레드(SessionLoop의 락 안)
        dropped = utterances.put(seq, audio)
        if dropped is not None:  # 대기가 꽉 찼다: 가장 오래된 말은 받아쓰지 않고 닫는다
            out.emit({"type": "transcript", "text": "", "source": "session", "seq": dropped, "empty": "dropped"})
        jobs.put(("utterance", None))

    if session_factory is not None:
        try:
            session = session_factory(session_emit, session_audio)
        except Exception as e:
            _log(f"session unavailable: {type(e).__name__}")

    def wake_status() -> dict:
        if wake is None:
            reason = wake_unavailable_reason or DEFAULT_UNAVAILABLE_REASON
            return {"type": "wakeStatus", "state": "unavailable", "reason": reason}
        return {"type": "wakeStatus", "state": "on" if wake.enabled else "off"}

    def on_wake(score: float) -> bool:  # 감지 스레드
        if not out.try_begin_recording():
            return False
        jobs.put(("wake", score))
        return True

    def record(source: str, preroll_frames: int) -> None:
        # 호출어 녹음은 recorder가 직전 소리를 다듬고 짧은 소리로는 말 시작으로 보지 않는다
        if wake is not None:
            wake.pause()
        # 세션 중의 녹음은 어떤 종류든 세션을 멈췄다 잇는다: MicBuffer.begin()이 큐를 바꿔 세션 스레드의 프레임을 가져간다
        # 비활성이어도 부른다: 끈 뒤 스레드가 아직 마이크를 쥐고 있으면 pause가 False로 알려 준다(없거나 끝났으면 바로 True)
        paused_session = session is not None
        try:
            if paused_session and not session.pause():
                out.emit({"type": "error", "message": "마이크 입력이 멈췄어요"}, end_recording=True)
                return
            out.emit({"type": "listening"})
            # 실시간 글은 녹음하는 동안만: 받아쓰기 전에 펌프를 멈춰 transcript 뒤에 partial이 없게 한다.
            # 녹음이 끝나면 펌프의 마지막 글을 speechEnd로 먼저 보낸다(받아쓰기·빈 녹음 제외).
            pump = (
                PartialPump(partial_factory, lambda t: out.emit({"type": "partial", "text": t}))
                if partial_factory is not None
                else None
            )
            try:
                kw: dict = {"on_frame": pump.push} if pump is not None else {}
                dictation = source == "dictation"
                if dictation:
                    kw["dictation"] = True
                try:
                    audio = recorder.record(
                        preroll_frames=preroll_frames, wake=source == "wake", followup=source == "followup", **kw
                    )
                except BaseException:
                    if pump is not None:
                        pump.stop()
                    raise
                if pump is not None:
                    if dictation or audio.size == 0:
                        pump.stop()
                    else:
                        # Whisper 전에 sherpa의 마지막 글: Electron이 안전한 명령을 먼저 실행한다
                        out.emit({"type": "speechEnd", "partial": pump.finish(), "source": source})
                text = transcriber.transcribe(audio, use_hints=False) if dictation else transcriber.transcribe(audio)
            except Exception as e:  # 서버는 계속 살아 있어야 한다
                out.emit({"type": "error", "message": str(e)}, end_recording=True)
                return
            if clips is not None and audio.size > 0:
                clips.save(audio, text, source, time.time())  # 실패해도 예외 없음
            line = {"type": "transcript", "text": text, "source": source}
            if not text:
                # 왜 비었나: 말 시작을 못 들음 / Whisper가 못 받아씀 / 환각을 버림
                line["empty"] = (
                    "no_speech_start" if audio.size == 0 else getattr(transcriber, "last_empty", None) or "whisper_empty"
                )
            out.emit(line, end_recording=True)
        finally:
            if paused_session:
                session.resume()
            # 세션이 켜져 있으면 호출어는 계속 쉰다. 쉬는 동안 세션이 스스로 끝났으면(active가 내려갔으면) 깨운다
            if wake is not None and not (session is not None and session.active):
                wake.resume()

    def transcribe_utterance() -> None:
        item = utterances.pop()
        if item is None or closing.is_set() or session is None or not session.active:
            return  # 끈 뒤의 말은 받아쓰지 않는다
        seq, audio = item
        line = {"type": "transcript", "text": "", "source": "session", "seq": seq}
        try:
            text = transcriber.transcribe(audio, log_text=False)  # 넘긴 말은 로그에 글로 남기지 않는다
        except Exception as e:  # 말 하나가 실패해도 seq는 닫고 서버는 계속 산다. 종류만 남긴다
            _log(f"session transcribe failed: {type(e).__name__}")
            line["empty"] = "whisper_empty"
            out.emit(line)
            return
        if not session.active:
            return  # 받아쓰는 동안 스스로 끝났다(마이크를 잃었다 등). 끄라는 명령은 이미 받아쓰던 말까지는 보낸다
        line["text"] = text
        if not text:
            line["empty"] = getattr(transcriber, "last_empty", None) or "whisper_empty"
        out.emit(line)

    def apply_session(on: bool, carry: bool) -> None:
        if session is None:
            out.emit({"type": "sessionStatus", "on": False, "reason": "unavailable"})
            return
        if not on:
            session.stop()  # False(마이크를 제때 못 놓음)여도 앱에는 꺼졌다고 답한다
            utterances.clear()
            if wake is not None:
                wake.resume()
            out.emit({"type": "sessionStatus", "on": False})
            return
        with status_lock:  # 확인과 내보내기를 한 락 안에서: 그 사이 스스로 끝난 줄 뒤에 on:true가 나가지 않게
            if session.active:
                out.emit({"type": "sessionStatus", "on": True})
                return
        closing.clear()
        utterances.clear()
        if wake is not None:
            wake.pause()
        session.start(carry)
        with status_lock:
            # start 안에서 바로 끝났으면(이유가 이미 나갔다) 켜졌다고 하지 않는다: 앱이 마지막으로 듣는 말은 사실이어야 한다
            if session.active:
                out.emit({"type": "sessionStatus", "on": True})

    def apply_wake_cmd(msg: dict) -> None:
        if wake is not None:
            threshold = msg.get("threshold")
            if _is_number(threshold):  # 범위는 Electron이 맞춘다. 숫자가 아니면 이전 값 유지
                wake.set_threshold(float(threshold))
            enabled = msg.get("enabled")
            if isinstance(enabled, bool):
                wake.set_enabled(enabled)
        out.emit(wake_status())

    out.emit({"type": "ready", "device": transcriber.device})
    out.emit(wake_status())
    if wake is not None:
        wake.set_on_wake(on_wake)
    def on_session_off() -> None:  # 읽기 스레드
        closing.set()
        utterances.clear()

    threading.Thread(
        target=_read_stdin, args=(stdin, jobs, out, on_session_off), name="haru-stdin", daemon=True
    ).start()
    try:
        while True:
            kind, arg = jobs.get()
            if kind == "shutdown":
                return
            if kind == "listen":
                # followup: Electron이 확인 카드를 띄운 뒤 호출어 없이 잠깐 듣는 녹음
                # dictation: "받아써줘" 뒤 길게 듣는 녹음(받아쓰기는 힌트 없이)
                record(arg or "hotkey", HOTKEY_PREROLL_FRAMES)
            elif kind == "wake":
                out.emit({"type": "wake", "score": float(arg)})
                record("wake", WAKE_PREROLL_FRAMES)
            elif kind == "wake_cmd":
                apply_wake_cmd(arg)
            elif kind == "hints":
                transcriber.set_hints(clean_hints(arg))
            elif kind == "session":
                apply_session(*arg)
            elif kind == "utterance":
                transcribe_utterance()
            elif kind == "session_ended":
                # 세션이 스스로 끝났다(마이크·오류): 기다리던 말은 버리고 호출어를 다시 깨운다. 그새 새로 켰으면 그대로 둔다
                if not (session is not None and session.active):
                    utterances.clear()
                    if wake is not None:
                        wake.resume()
            elif kind == "emit":
                out.emit(arg)
    finally:
        if session is not None:
            session.stop()
        if wake is not None:
            wake.set_on_wake(None)
            wake.stop()
