"""마이크 녹음.

마이크 스트림은 앱이 켜져 있는 동안 계속 열어 둔다. 단축키를 누를 때마다 장치를 새로
열면 0.몇 초가 걸려 말 앞부분이 잘리기 때문이다. 듣지 않는 동안에는 최근 1.5초
(WAKE_PREROLL_FRAMES)만 메모리에 남기고 버린다. 듣기 시작하면 그 직전 소리부터 녹음에 넣는다
(단축키는 0.5초, 호출어는 "하루야"까지 들어가게 1.5초).
"""
import queue
import sys
import threading
from collections import deque
from typing import Callable, Optional

import numpy as np

SAMPLE_RATE = 16000
FRAME_MS = 30
FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS // 1000
THRESHOLD = 0.01
SILENCE_FRAMES = 25  # 약 0.75초
MAX_SECONDS = 10
START_TIMEOUT_SECONDS = 3
PREROLL_SECONDS = 0.5
PREROLL_FRAMES = int(PREROLL_SECONDS * 1000) // FRAME_MS
HOTKEY_PREROLL_FRAMES = PREROLL_FRAMES  # 0.5초: 단축키 직후 말이 잘리지 않게
WAKE_PREROLL_FRAMES = 50  # 1.5초: 받아쓰기에 "하루야"가 들어가게 해서 Electron이 2차 확인
FRAME_WAIT_SECONDS = 1.0  # 이 시간 동안 프레임이 하나도 안 오면 마이크가 멈춘 것


def is_speech_finished(rms_history: list[float], threshold: float, silence_frames: int) -> bool:
    """말이 한 번이라도 시작된 뒤 마지막 silence_frames 프레임이 모두 조용하면 True."""
    if len(rms_history) < silence_frames:
        return False
    if not any(r >= threshold for r in rms_history):
        return False
    return all(r < threshold for r in rms_history[-silence_frames:])


def rms(frame: np.ndarray) -> float:
    return float(np.sqrt(np.mean(frame**2))) if frame.size else 0.0


class MicBuffer:
    """오디오 콜백 스레드가 프레임을 넣고, 녹음 쪽이 꺼내 간다.

    듣지 않는 동안 들어온 프레임은 호출어 sink에도 넘긴다. sink는 오디오 콜백 스레드에서
    불리므로 큐에 넣기만 하고 곧바로 돌아와야 한다.
    """

    def __init__(self, preroll_frames: int = WAKE_PREROLL_FRAMES):
        self._lock = threading.Lock()
        self._preroll: deque[np.ndarray] = deque(maxlen=preroll_frames)
        self._queue: Optional[queue.Queue[np.ndarray]] = None
        self._sink: Optional[Callable[[np.ndarray], None]] = None

    def set_wake_sink(self, cb: Optional[Callable[[np.ndarray], None]]) -> None:
        with self._lock:
            self._sink = cb

    def push(self, frame: np.ndarray) -> None:
        with self._lock:
            if self._queue is not None:
                self._queue.put(frame)
                return
            self._preroll.append(frame)
            # 락 안에서 부른다: begin() 뒤의 프레임이 sink로 새지 않게. sink는 막히지 않는다.
            if self._sink is not None:
                self._sink(frame)

    def begin(self, preroll_frames: Optional[int] = None) -> list[np.ndarray]:
        """듣기 시작: 직전 프레임 중 뒤쪽 preroll_frames개(None이면 전부)를 돌려주고,
        이후 프레임은 next()로 받는다."""
        with self._lock:
            pre = list(self._preroll)
            if preroll_frames is not None:
                pre = pre[len(pre) - preroll_frames :] if preroll_frames > 0 else []
            self._preroll.clear()
            self._queue = queue.Queue()
            return pre

    def next(self, timeout: float) -> Optional[np.ndarray]:
        q = self._queue
        if q is None:
            return None
        try:
            return q.get(timeout=timeout)
        except queue.Empty:
            return None

    def end(self) -> None:
        with self._lock:
            self._queue = None


def collect(pre: list[np.ndarray], next_frame: Callable[[], Optional[np.ndarray]]) -> np.ndarray:
    """pre(직전 소리) + 이후 프레임을 말이 끝날 때까지 모은다.

    말 시작·끝 판단은 단축키 뒤 프레임만 본다. 직전 소리에는 단축키 누르는 소리가
    들어 있을 수 있어서, 그걸 말로 보면 사용자가 말하기도 전에 녹음이 끝난다.
    3초 안에 말이 없으면 빈 배열. next_frame이 None이면 마이크가 멈춘 것이다.
    """
    live: list[np.ndarray] = []
    rms_history: list[float] = []
    max_frames = MAX_SECONDS * 1000 // FRAME_MS
    start_timeout_frames = START_TIMEOUT_SECONDS * 1000 // FRAME_MS
    while len(live) < max_frames:
        frame = next_frame()
        if frame is None:
            raise RuntimeError("마이크 입력이 멈췄어요")
        live.append(frame)
        rms_history.append(rms(frame))
        if is_speech_finished(rms_history, THRESHOLD, SILENCE_FRAMES):
            break
        if len(live) >= start_timeout_frames and not any(r >= THRESHOLD for r in rms_history):
            return np.zeros(0, dtype="float32")
    return np.concatenate(pre + live).astype("float32", copy=False)


class Recorder:
    def __init__(self) -> None:
        self._buffer = MicBuffer()
        self._stream = None

    def start(self) -> None:
        """마이크를 연다. 실패해도 죽지 않고, 다음 record()에서 다시 시도한다."""
        try:
            self._open()
        except Exception as e:
            print(f"[haru_voice] mic open failed: {e}", file=sys.stderr, flush=True)

    def _open(self) -> None:
        import sounddevice as sd

        self._close()

        def callback(indata, frames, time, status):  # 오디오 스레드
            self._buffer.push(indata[:, 0].copy())

        stream = sd.InputStream(
            samplerate=SAMPLE_RATE,
            channels=1,
            dtype="float32",
            blocksize=FRAME_SAMPLES,
            callback=callback,
        )
        stream.start()
        self._stream = stream

    def _close(self) -> None:
        stream, self._stream = self._stream, None
        if stream is None:
            return
        try:
            stream.close()
        except Exception:
            pass

    def set_wake_sink(self, cb: Optional[Callable[[np.ndarray], None]]) -> None:
        self._buffer.set_wake_sink(cb)

    def record(self, preroll_frames: int = HOTKEY_PREROLL_FRAMES) -> np.ndarray:
        if self._stream is None or not self._stream.active:
            self._open()  # 실패하면 예외 → 서버가 error 줄로 보낸다
        pre = self._buffer.begin(preroll_frames)
        try:
            return collect(pre, lambda: self._buffer.next(FRAME_WAIT_SECONDS))
        except RuntimeError:
            self._close()  # 멈춘 스트림은 버리고 다음에 새로 연다
            raise
        finally:
            self._buffer.end()

    def close(self) -> None:
        self._close()
