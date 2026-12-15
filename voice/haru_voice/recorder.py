"""마이크 녹음.

마이크 스트림은 앱이 켜져 있는 동안 계속 열어 둔다. 단축키를 누를 때마다 장치를 새로
열면 0.몇 초가 걸려 말 앞부분이 잘리기 때문이다. 듣지 않는 동안에는 최근 약 2초
(WAKE_PREROLL_FRAMES)만 메모리에 남기고 버린다. 듣기 시작하면 그 직전 소리부터 녹음에 넣는다
(단축키는 0.5초, 호출어는 천천히 말한 "하루야"도 들어가게 약 2초).

호출어 녹음은 세 가지가 다르다.
- 직전 소리를 발동 지점에서 끝나는 말 덩어리("하루야")와 그 앞 0.2초만 남긴다(trim_wake_preroll).
  그보다 앞의 다른 말("음,"이나 앞 문장 끝)이 받아쓰기 맨 앞에 붙으면 Electron이 호출어를 못 찾는다.
- 말 시작을 3프레임(90ms) 이상 이어진 소리로만 본다. "야" 직후 숨소리·딸깍 한 번을 말로 보면
  명령을 꺼내기도 전에 0.75초 무음으로 녹음이 끝난다. 짧은 "응"은 3프레임이면 잡힌다.
- 3초 안에 말 시작이 없어도 빈 결과 대신 모은 소리를 보낸다. "하루야 응"을 한숨에 말하면 "응"이
  깨어나기 전에 끝나 직전 소리에만 들어 있기 때문이다. "하루야"뿐이면 Electron이 버린다.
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
FOLLOWUP_START_SECONDS = 6  # 후속 듣기: 카드를 읽고 답할 시간
DICTATION_MAX_SECONDS = 60  # 받아쓰기: 길게 말해도 되는 한계
DICTATION_SILENCE_FRAMES = 67  # 받아쓰기: 약 2초 쉬어야 끝(생각하며 쉬는 1.5초는 계속 듣는다)
PREROLL_SECONDS = 0.5
PREROLL_FRAMES = int(PREROLL_SECONDS * 1000) // FRAME_MS
HOTKEY_PREROLL_FRAMES = PREROLL_FRAMES  # 0.5초: 단축키 직후 말이 잘리지 않게
WAKE_PREROLL_FRAMES = 67  # 약 2초: 받아쓰기에 "하루야"가 들어가게 해서 Electron이 2차 확인
WAKE_GAP_FRAMES = 5  # 다듬기: 말 덩어리 안에서 허용하는 무음(150ms). 더 길면 다른 말로 본다
WAKE_LEAD_FRAMES = 7  # 다듬기: 말 덩어리 앞에 남기는 여유(약 0.2초)
WAKE_MIN_VOICED_FRAMES = 3  # 호출어 녹음: 이만큼(90ms) 이어진 소리여야 말이 시작된 것으로 본다
FRAME_WAIT_SECONDS = 1.0  # 이 시간 동안 프레임이 하나도 안 오면 마이크가 멈춘 것
NOISE_FRAMES = 300  # 잡음 바닥: 듣지 않는 동안의 최근 약 9초
NOISE_MIN_FRAMES = 100  # 이보다 적게 모였으면 잡음 바닥을 모른다(고정 기준)
NOISE_PERCENTILE = 20
MIN_THRESHOLD = 0.004  # 아주 조용한 방에서도 이 아래로는 내리지 않는다(숨소리를 말로 보지 않게)
MAX_THRESHOLD = 0.02  # 시끄러운 방에서도 이 위로는 올리지 않는다(녹음이 아예 안 시작하지 않게)


def is_speech_finished(rms_history: list[float], threshold: float, silence_frames: int) -> bool:
    """말이 한 번이라도 시작된 뒤 마지막 silence_frames 프레임이 모두 조용하면 True."""
    if len(rms_history) < silence_frames:
        return False
    if not any(r >= threshold for r in rms_history):
        return False
    return all(r < threshold for r in rms_history[-silence_frames:])


def rms(frame: np.ndarray) -> float:
    return float(np.sqrt(np.mean(frame**2))) if frame.size else 0.0


def speech_threshold(noise_floor: Optional[float]) -> float:
    """말 시작 기준: 잡음 바닥의 3배, MIN_THRESHOLD~MAX_THRESHOLD. 잡음 바닥을 모르면 THRESHOLD."""
    if noise_floor is None:
        return THRESHOLD
    return min(MAX_THRESHOLD, max(MIN_THRESHOLD, noise_floor * 3))


def trim_wake_preroll(frames: list[np.ndarray]) -> list[np.ndarray]:
    """호출어 발동 직전 소리에서 "하루야" 덩어리와 그 앞 약 0.2초만 남긴다.

    가장 최근 프레임부터 거꾸로 보며 먼저 발동 지연으로 생긴 끝 무음을 건너뛰고, 소리(RMS >= THRESHOLD)
    프레임을 따라간다. 사이 무음은 WAKE_GAP_FRAMES까지 같은 덩어리로 보고, 더 긴 무음을 만나면 멈춘다.
    소리가 하나도 없으면 손대지 않는다.
    """
    voiced = [rms(f) >= THRESHOLD for f in frames]
    last = next((i for i in range(len(frames) - 1, -1, -1) if voiced[i]), None)
    if last is None:
        return list(frames)
    start = last
    gap = 0
    for i in range(last - 1, -1, -1):
        if voiced[i]:
            start = i
            gap = 0
        else:
            gap += 1
            if gap > WAKE_GAP_FRAMES:
                break
    return list(frames[max(0, start - WAKE_LEAD_FRAMES) :])


class MicBuffer:
    """오디오 콜백 스레드가 프레임을 넣고, 녹음 쪽이 꺼내 간다.

    듣지 않는 동안 들어온 프레임은 호출어 sink에도 넘긴다. sink는 오디오 콜백 스레드에서
    불리므로 큐에 넣기만 하고 곧바로 돌아와야 한다.
    """

    def __init__(self, preroll_frames: int = WAKE_PREROLL_FRAMES):
        self._lock = threading.Lock()
        self._preroll: deque[np.ndarray] = deque(maxlen=preroll_frames)
        self._queue: Optional[queue.Queue[np.ndarray]] = None
        self.token = 0  # begin()마다 올라간다: 늦게 끝난 옛 소유자가 새 소유자의 큐를 건드리지 않게
        self._sink: Optional[Callable[[np.ndarray], None]] = None
        self._noise: deque[float] = deque(maxlen=NOISE_FRAMES)  # 듣지 않는 동안의 프레임 RMS

    def set_wake_sink(self, cb: Optional[Callable[[np.ndarray], None]]) -> None:
        with self._lock:
            self._sink = cb

    def push(self, frame: np.ndarray) -> None:
        with self._lock:
            if self._queue is not None:
                self._queue.put(frame)
                return
            self._preroll.append(frame)
            self._noise.append(rms(frame))  # 계산만 하므로 오디오 스레드를 막지 않는다
            # 락 안에서 부른다: begin() 뒤의 프레임이 sink로 새지 않게. sink는 막히지 않는다.
            if self._sink is not None:
                self._sink(frame)

    def note_noise(self, level: float) -> None:
        """듣는 동안 말과 말 사이의 조용한 프레임 RMS를 잡음 바닥에 더한다."""
        with self._lock:
            self._noise.append(level)

    def noise_floor(self) -> Optional[float]:
        """듣지 않는 동안 들어온 최근 프레임 RMS의 20번째 백분위. 모인 것이 적으면 None."""
        with self._lock:
            levels = list(self._noise)
        if len(levels) < NOISE_MIN_FRAMES:
            return None
        return float(np.percentile(levels, NOISE_PERCENTILE))

    def begin(self, preroll_frames: Optional[int] = None) -> list[np.ndarray]:
        """듣기 시작: 직전 프레임 중 뒤쪽 preroll_frames개(None이면 전부)를 돌려주고,
        이후 프레임은 next()로 받는다."""
        return self.begin_owned(preroll_frames)[1]

    def begin_owned(
        self, preroll_frames: Optional[int] = None, guard: Optional[Callable[[], bool]] = None
    ) -> Optional[tuple[int, list[np.ndarray]]]:
        """begin()과 같되 (큐 번호, 직전 프레임)을 함께 돌려준다. 번호는 next(token)·end(token)에 쓴다.
        guard가 False를 돌려주면(락 안에서 확인) 큐를 가지지 않고 None."""
        with self._lock:
            if guard is not None and not guard():
                return None
            self.token += 1
            pre = list(self._preroll)
            if preroll_frames is not None:
                # 쌓인 것이 preroll_frames보다 적으면 전부 (음수 시작으로 잘리지 않게)
                pre = pre[max(0, len(pre) - preroll_frames) :] if preroll_frames > 0 else []
            self._preroll.clear()
            self._queue = queue.Queue()
            return self.token, pre

    def next(self, timeout: float, token: Optional[int] = None) -> Optional[np.ndarray]:
        q = self._queue
        if q is None or (token is not None and token != self.token):
            return None
        try:
            return q.get(timeout=timeout)
        except queue.Empty:
            return None

    def end(self, token: Optional[int] = None) -> None:
        """큐를 놓는다. token을 주면 그 큐의 주인일 때만(이미 다른 쪽이 가져갔으면 아무 일 없음)."""
        with self._lock:
            if token is not None and token != self.token:
                return
            self._queue = None


def _longest_run(rms_history: list[float], threshold: float = THRESHOLD) -> int:
    best = run = 0
    for r in rms_history:
        run = run + 1 if r >= threshold else 0
        best = max(best, run)
    return best


def collect(
    pre: list[np.ndarray],
    next_frame: Callable[[], Optional[np.ndarray]],
    min_voiced_frames: int = 1,
    keep_on_timeout: bool = False,
    start_timeout: int = START_TIMEOUT_SECONDS,
    on_frame: Optional[Callable[[np.ndarray], None]] = None,
    silence_frames: int = SILENCE_FRAMES,
    max_seconds: int = MAX_SECONDS,
    threshold: float = THRESHOLD,
) -> np.ndarray:
    """pre(직전 소리) + 이후 프레임을 말이 끝날 때까지 모은다.

    말 시작·끝 판단은 단축키 뒤 프레임만 본다. 직전 소리에는 단축키 누르는 소리가
    들어 있을 수 있어서, 그걸 말로 보면 사용자가 말하기도 전에 녹음이 끝난다.
    소리(RMS >= threshold, 기본 THRESHOLD)가 min_voiced_frames 프레임 이어져야 말이 시작된 것으로 본다
    (단축키는 1, 호출어는 WAKE_MIN_VOICED_FRAMES). 말이 시작된 뒤 SILENCE_FRAMES 동안 조용하면 끝.
    start_timeout초(기본 3초) 안에 말이 시작되지 않으면 빈 배열(keep_on_timeout이면 그때까지 모은 소리).
    next_frame이 None이면 마이크가 멈춘 것이다.
    on_frame(실시간 글)은 직전 소리와 이후 프레임마다 한 번씩 부른다. 실패해도 녹음은 계속한다.
    """
    def tap(f: np.ndarray) -> None:
        nonlocal on_frame
        if on_frame is None:
            return
        try:
            on_frame(f)
        except Exception as e:
            print(f"[haru_voice] on_frame failed, partial text off: {e}", file=sys.stderr, flush=True)
            on_frame = None

    for f in pre:
        tap(f)
    live: list[np.ndarray] = []
    rms_history: list[float] = []
    max_frames = max_seconds * 1000 // FRAME_MS
    start_timeout_frames = start_timeout * 1000 // FRAME_MS
    started = False
    run = 0
    while len(live) < max_frames:
        frame = next_frame()
        if frame is None:
            raise RuntimeError("마이크 입력이 멈췄어요")
        live.append(frame)
        tap(frame)
        r = rms(frame)
        rms_history.append(r)
        run = run + 1 if r >= threshold else 0
        if run >= min_voiced_frames:
            started = True
        if started and is_speech_finished(rms_history, threshold, silence_frames):
            break
        if len(live) >= start_timeout_frames and not started:
            # 진단: 마이크 소리가 기준보다 작았는지(입력 레벨 문제) 로그로 남긴다
            print(
                f"[haru_voice] no speech start in {start_timeout}s "
                f"(peak rms {max(rms_history):.4f}, threshold {threshold:.4f}, "
                f"longest run {_longest_run(rms_history, threshold)} frames)"
                + (", sending anyway" if keep_on_timeout else ""),
                file=sys.stderr,
                flush=True,
            )
            if keep_on_timeout:
                break
            return np.zeros(0, dtype="float32")
    return np.concatenate(pre + live).astype("float32", copy=False)


class Recorder:
    def __init__(self) -> None:
        self._buffer = MicBuffer()
        self._stream = None
        # 장치(스트림) 열기·닫기·다시 초기화는 한 번에 한 쪽만. 오디오 콜백은 이 락을 잡지 않는다.
        self._dev_lock = threading.RLock()

    def start(self) -> None:
        """마이크를 연다. 실패해도 죽지 않고, 다음 record()에서 다시 시도한다."""
        try:
            self._open()
        except Exception as e:
            print(f"[haru_voice] mic open failed: {e}", file=sys.stderr, flush=True)

    def _open(self) -> None:
        import sounddevice as sd

        with self._dev_lock:
            self._open_locked(sd)

    def _open_locked(self, sd) -> None:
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

    def _ensure_open(self, guard: Optional[Callable[[], bool]] = None) -> bool:
        """스트림이 살아 있지 않으면 연다. 락을 기다리는 사이 다른 쪽이 열어 두었으면 그것을 쓴다.
        기다린 끝에 guard가 False면 열지 않고 False."""
        with self._dev_lock:
            if guard is not None and not guard():
                return False
            if self._stream is None or not self._stream.active:
                self._open()
            return True

    def _close(self) -> None:
        with self._dev_lock:
            self._close_locked()

    def _close_locked(self) -> None:
        stream, self._stream = self._stream, None
        if stream is None:
            return
        try:
            stream.close()
        except Exception:
            pass

    def set_wake_sink(self, cb: Optional[Callable[[np.ndarray], None]]) -> None:
        self._buffer.set_wake_sink(cb)

    # --- 계속 듣기(SessionLoop): record() 대신 프레임을 하나씩 받는다 ---

    def open_stream(self, carry: bool, guard: Optional[Callable[[], bool]] = None) -> Optional[list[np.ndarray]]:
        """프레임을 next_frame()으로 받기 시작한다. carry면 쌓인 직전 소리 전부(약 2초), 아니면 0.5초.
        마이크가 안 열리면 예외. 여는 데 오래 걸린 사이 guard가 False가 되면 큐를 가지지 않고 None."""
        got = self.open_owned(carry, guard)
        return None if got is None else got[1]

    def open_owned(
        self, carry: bool, guard: Optional[Callable[[], bool]] = None
    ) -> Optional[tuple[int, list[np.ndarray]]]:
        """open_stream과 같되 (큐 번호, 직전 소리)를 함께 돌려준다. 번호는 next_frame·close_stream에 쓴다."""
        if not self._ensure_open(guard):
            return None
        return self._buffer.begin_owned(None if carry else PREROLL_FRAMES, guard)

    def next_frame(self, token: Optional[int] = None) -> Optional[np.ndarray]:
        """프레임 하나. FRAME_WAIT_SECONDS 안에 안 오면 None(마이크가 멈춘 것).
        token을 주면 그 큐를 아직 가지고 있을 때만 읽는다(아니면 None)."""
        return self._buffer.next(FRAME_WAIT_SECONDS, token)

    def close_stream(self, token: Optional[int] = None) -> None:
        """큐를 놓는다(장치는 그대로). 이후 프레임은 다시 직전 소리와 호출어 쪽으로 간다.
        token을 주면 그 큐의 주인일 때만."""
        self._buffer.end(token)

    def reopen(self, guard: Optional[Callable[[], bool]] = None) -> bool:
        """장치 스트림을 닫고 새로 연다. 받는 큐는 그대로다. 실패하면 예외.
        락을 기다린 끝에 guard가 False면(세션이 이미 끝났다) 아무것도 건드리지 않고 False."""
        import sounddevice as sd

        with self._dev_lock:
            if guard is not None and not guard():
                return False
            self._close()
            # PortAudio는 시작할 때 한 번만 장치 목록을 읽는다. 마이크를 뽑았다 꽂거나 바꿨으면
            # 다시 초기화하지 않으면 새 장치를 영영 못 찾는다. 둘은 따로 시도한다(앞이 실패해도 뒤는 한다).
            for name in ("_terminate", "_initialize"):
                try:
                    getattr(sd, name)()
                except Exception as e:
                    print(f"[haru_voice] audio {name} failed: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            self._open()
            return True

    def note_noise(self, level: float) -> None:
        self._buffer.note_noise(level)

    def threshold(self) -> float:
        return speech_threshold(self._buffer.noise_floor())

    def record(
        self,
        preroll_frames: int = HOTKEY_PREROLL_FRAMES,
        wake: bool = False,
        followup: bool = False,
        on_frame: Optional[Callable[[np.ndarray], None]] = None,
        dictation: bool = False,
    ) -> np.ndarray:
        """dictation=True(받아쓰기)면 followup처럼 시작을 기다리고 짧은 소리로 시작하지 않으며,
        2초 쉬어야 끝나고 최대 60초까지 듣는다.

        wake=True(호출어 녹음)면 직전 소리를 다듬고, 짧은 소리 하나로는 말이 시작되지 않게 한다.

        followup=True(카드 뒤 후속 듣기)면 짧은 소리로는 시작하지 않고, 말 시작을 더 오래
        기다리며, 끝내 말이 없으면 빈 배열이다.
        """
        self._ensure_open()  # 실패하면 예외 → 서버가 error 줄로 보낸다
        threshold = speech_threshold(self._buffer.noise_floor())  # begin 전에: 녹음 소리는 들어가지 않는다
        pre = self._buffer.begin(preroll_frames)
        if wake:
            pre = trim_wake_preroll(pre)
        min_voiced = WAKE_MIN_VOICED_FRAMES if wake or followup or dictation else 1
        timeout = FOLLOWUP_START_SECONDS if followup or dictation else START_TIMEOUT_SECONDS
        extra: dict = {}
        if on_frame is not None:
            extra["on_frame"] = on_frame
        if threshold != THRESHOLD:
            extra["threshold"] = threshold
        if dictation:
            extra["silence_frames"] = DICTATION_SILENCE_FRAMES
            extra["max_seconds"] = DICTATION_MAX_SECONDS
        try:
            return collect(
                pre,
                lambda: self._buffer.next(FRAME_WAIT_SECONDS),
                min_voiced,
                keep_on_timeout=wake,
                start_timeout=timeout,
                **extra,
            )
        except RuntimeError:
            self._close()  # 멈춘 스트림은 버리고 다음에 새로 연다
            raise
        finally:
            self._buffer.end()

    def close(self) -> None:
        self._close()
