"""곁에 있는 동안의 듣기: 마이크 스레드와 받아쓰기 대기열.

SessionLoop는 마이크 프레임을 자기 스레드에서 Segmenter에 넣어 말 단위로 자르고, 말이 시작·끝날 때와
실시간 글이 바뀔 때 줄을 내보낸다. 받아쓰기(Whisper)는 메인 스레드가 하므로 이 스레드는 끝난 말을
on_audio로 넘기기만 한다(UtteranceQueue에 넣는 일). 막히면 마이크 프레임을 잃는다.

마이크 큐(MicBuffer.begin/end)를 쥐고 있는 동안 호출어 쪽으로는 프레임이 가지 않는다.
받아쓰기("받아써줘") 녹음 중에는 pause()로 큐를 놓았다가 resume()으로 다시 쥔다.
마이크 장치와 큐는 이 스레드만 만진다. start/pause/resume은 스레드가 처리했음을 잠깐 기다려 확인한다.

글(받아쓴 문장·실시간 글)은 로그에 남기지 않는다. 로그에는 이유만 적는다.
"""
import sys
import threading
import time
from collections import deque
from typing import Callable, Optional

import numpy as np

from .partial import PartialPump
from .segmenter import Segmenter, SpeechEnd, SpeechFrame, SpeechStart, StreamingVad

QUEUE_MAX = 5  # 받아쓰기 대기: 이보다 쌓이면 가장 오래된 말을 버린다
MAX_RETRIES = 5  # 마이크를 다시 여는 횟수
ACK_WAIT = 3.0  # start/pause/resume이 스레드를 기다리는 한계
JOIN_WAIT = 3.0
PREV_WAIT = 10.0  # 앞 실행의 스레드가 끝나길 기다리는 한계. 넘으면 마이크 문제로 끝낸다
PREV_POLL = 0.02  # 앞 실행이 끝나길 기다리며 stop을 확인하는 간격


def _log(msg: str) -> None:
    print(f"[haru_voice] {msg}", file=sys.stderr, flush=True)


class UtteranceQueue:
    """끝난 말(seq, 소리)의 대기열. 마이크 스레드가 넣고 메인 스레드가 꺼낸다."""

    def __init__(self, maxlen: int = QUEUE_MAX):
        self._max = maxlen
        self._items: deque = deque()
        self._lock = threading.Lock()

    def put(self, seq: int, audio: np.ndarray) -> Optional[int]:
        """꽉 차 있으면 가장 오래된 것을 버리고 그 seq를 돌려준다."""
        with self._lock:
            dropped = None
            if len(self._items) >= self._max:
                dropped = self._items.popleft()[0]
            self._items.append((seq, audio))
            return dropped

    def pop(self) -> Optional[tuple]:
        with self._lock:
            return self._items.popleft() if self._items else None

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


_LOST = object()  # 다시 열기를 다 썼다
_INTERRUPTED = object()  # 기다리는 동안 stop/pause가 왔다


class _Run:
    """start() 한 번의 상태. 늦게 끝나는 옛 스레드가 새 실행을 건드리지 않게 따로 둔다."""

    def __init__(self) -> None:
        self.cv = threading.Condition()
        self.stop = False  # emit_lock 아래에서만 켠다
        self.paused = False
        self.thread: Optional[threading.Thread] = None
        self.opened = threading.Event()  # 마이크 열기를 한 번 시도했다(성공이든 실패든) 또는 스레드 끝
        self.released = threading.Event()  # pause를 처리했다 또는 스레드 끝
        self.holding = False  # 마이크 큐를 쥐고 있다
        self.token: Optional[int] = None  # 쥔 큐의 번호(놓을 때·읽을 때 주인인지 확인)
        self.done = False  # 스레드가 끝났다(cv 아래에서만 바꾼다)
        self.prev: list = []  # 아직 끝나지 않은 앞 실행의 스레드: 그것이 끝나기 전에는 마이크를 건드리지 않는다
        self.streak = 0  # 프레임 없이 다시 연 횟수
        self.seq: Optional[int] = None  # 열려 있는 말
        self.pump: Optional[PartialPump] = None
        self.seg: Optional[Segmenter] = None
        self.vad = None


class SessionLoop:
    def __init__(
        self,
        recorder,
        emit: Callable[[dict], None],
        on_audio: Callable[[int, np.ndarray], None],
        vad_factory=StreamingVad,
        partial_factory=None,
        retry_wait: float = 1.0,
        ack_wait: float = ACK_WAIT,
        join_wait: float = JOIN_WAIT,
        prev_wait: float = PREV_WAIT,
    ):
        self._rec = recorder
        self._emit = emit
        self._on_audio = on_audio
        self._vad_factory = vad_factory
        self._partial_factory = partial_factory
        self._retry_wait = retry_wait
        self._ack_wait = ack_wait
        self._join_wait = join_wait
        self._prev_wait = prev_wait
        self._state_lock = threading.Lock()  # start/stop과 active
        self._emit_lock = threading.Lock()  # 내보내기와 stop 표시: stop 뒤에는 아무것도 나가지 않는다
        self._run: Optional[_Run] = None
        self.active = False

    # --- 밖에서 부르는 것 ---

    def start(self, carry: bool) -> None:
        with self._state_lock:
            if self.active:
                return
            run = _Run()
            old = self._run
            if old is not None:
                run.prev = [t for t in old.prev + [old.thread] if t is not None and t.is_alive()]
            self._run = run
            self.active = True
            run.thread = threading.Thread(
                target=self._thread_main, args=(run, carry), name="haru-session", daemon=True
            )
            run.thread.start()
        run.opened.wait(self._ack_wait)  # 마이크 큐를 쥔 뒤(호출어 쪽이 쉰 뒤)에 돌아온다

    def stop(self) -> bool:
        """멈춘다. 스레드가 제때 끝나지 않았으면 False(그 마이크는 아직 놓이지 않았을 수 있다)."""
        with self._state_lock:
            run = self._run
            t = run.thread if run is not None else None
        if run is None:
            return True
        with self._emit_lock:
            run.stop = True
        with run.cv:
            run.cv.notify_all()
        if t is not None and t is not threading.current_thread():
            t.join(timeout=self._join_wait)
        alive = t is not None and t.is_alive()
        if alive:
            _log("session thread did not stop in time")
        with self._state_lock:
            if self._run is run:
                self.active = False
        return not alive

    def pause(self) -> bool:
        """받아쓰기 녹음을 위해 마이크 큐를 놓는다. 제때 못 놓았으면 False(그 마이크를 쓰면 안 된다)."""
        with self._state_lock:
            run = self._run
        if run is None:
            return True
        with run.cv:
            if not (run.done or run.paused or run.stop):
                run.released.clear()
                run.paused = True
                run.cv.notify_all()
        # 이미 멈춘 실행도 스레드가 끝나야(또는 놓았다고 알려야) released가 선다. 앞 실행의 스레드도 다 끝나야 한다
        if not run.released.wait(self._ack_wait) or any(t.is_alive() for t in run.prev):
            _log("session thread did not release the mic in time")
            return False
        return True

    def resume(self) -> None:
        with self._state_lock:
            run = self._run
        if run is None:
            return
        with run.cv:
            if run.done or not run.paused or run.stop:
                return
            run.opened.clear()
            run.released.clear()  # 앞 pause의 "놓았다"가 남아 다음 pause를 속이지 않게
            run.paused = False
            run.cv.notify_all()
        run.opened.wait(self._ack_wait)

    # --- 내보내기 ---

    def _send(self, run: _Run, obj: dict) -> None:
        with self._emit_lock:
            if run.stop:
                return
            try:
                self._emit({**obj, "source": "session"})
            except Exception as e:
                _log(f"session emit failed: {type(e).__name__}")

    def _deliver(self, run: _Run, seq: int, audio: np.ndarray) -> None:
        with self._emit_lock:
            if run.stop:
                return
            try:
                self._on_audio(seq, audio)
            except Exception as e:
                _log(f"session on_audio failed: {type(e).__name__}")

    # --- 스레드 ---

    def _thread_main(self, run: _Run, carry: bool) -> None:
        try:
            self._loop(run, carry)
        except Exception as e:
            _log(f"session thread failed: {type(e).__name__}: {e}")
            self._finish(run, "error")
        finally:
            self._drop(run, emit=False)
            self._release(run)
            with run.cv:
                run.done = True  # pause/resume이 이미 끝난 실행을 기다리지 않게
            run.opened.set()
            run.released.set()

    def _finish(self, run: _Run, reason: str) -> None:
        """스스로 끝난다: 마이크를 놓고 active를 내린 뒤 한 번 알린다."""
        self._drop(run, emit=False)
        self._release(run)
        with self._state_lock:  # active를 내리고 알리는 사이에 새 start()가 끼어들지 못하게
            if self._run is run:
                self.active = False
            self._send(run, {"type": "sessionStatus", "on": False, "reason": reason})

    def _release(self, run: _Run) -> None:
        if not run.holding:
            return
        run.holding = False
        try:
            self._rec.close_stream(run.token)
        except Exception as e:
            _log(f"close_stream failed: {type(e).__name__}")

    def _drop(self, run: _Run, emit: bool) -> None:
        """모으던 말을 버린다. 실시간 글을 멈추고, emit이면 열린 말을 닫는 빈 transcript를 보낸다."""
        pump, run.pump = run.pump, None
        if pump is not None:
            pump.stop()
        seq, run.seq = run.seq, None
        if run.seg is not None:
            run.seg.reset()
        if run.vad is not None:
            run.vad.reset()
        if emit and seq is not None:
            self._send(run, {"type": "transcript", "text": "", "seq": seq, "empty": "dropped"})

    def _wait(self, run: _Run) -> bool:
        """retry_wait만큼 기다린다. stop/pause가 오면 True."""
        with run.cv:
            return run.cv.wait_for(lambda: run.stop or run.paused, timeout=self._retry_wait)

    def _retry(self, run: _Run, action):
        while run.streak < MAX_RETRIES:
            if self._wait(run):
                return _INTERRUPTED
            run.streak += 1
            try:
                return action()
            except Exception as e:
                _log(f"mic reopen failed: {type(e).__name__}: {e}")
        return _LOST

    @staticmethod
    def _wanted(run: _Run) -> Callable[[], bool]:
        """장치·큐를 만지기 직전에 확인한다: 그 사이 stop/pause가 왔으면 건드리지 않는다."""
        return lambda: not (run.stop or run.paused)

    def _acquire(self, run: _Run, carry: bool):
        """마이크 큐를 쥐고 직전 소리를 돌려준다. 안 열리면 1초 간격으로 다시 시도."""
        run.streak = 0

        wanted = self._wanted(run)
        try:
            got = self._rec.open_owned(carry, wanted)
            run.opened.set()
            if got is None:
                return _INTERRUPTED
            run.token, pre = got
            run.holding = True
            return pre
        except Exception as e:
            _log(f"mic open failed: {type(e).__name__}: {e}")
        run.opened.set()

        def again():
            if self._rec.reopen(wanted) is False:
                return None
            return self._rec.open_owned(carry, wanted)

        got = self._retry(run, again)
        if got is None:
            return _INTERRUPTED
        if got is _LOST or got is _INTERRUPTED:
            return got
        run.token, pre = got
        run.holding = True
        return pre

    def _loop(self, run: _Run, carry: bool) -> None:
        rec = self._rec
        # 앞 실행의 스레드(늦게 끝나는 중)가 마이크를 다 놓은 뒤에야 시작한다. 기다리는 동안에도 stop은 먹는다
        deadline = time.monotonic() + self._prev_wait
        for t in run.prev:
            while t.is_alive():
                with run.cv:
                    if run.stop:
                        return
                if time.monotonic() >= deadline:
                    _log("previous session thread never finished")
                    self._finish(run, "mic")
                    return
                t.join(PREV_POLL)
        run.vad = self._vad_factory()
        run.seg = Segmenter(run.vad.push, rec.threshold, rec.note_noise)
        need_open = True
        while True:
            with run.cv:
                if run.stop:
                    return
                paused = run.paused
            if paused:
                self._release(run)
                self._drop(run, emit=True)
                need_open, carry = True, False
                run.released.set()
                with run.cv:
                    run.cv.wait_for(lambda: run.stop or not run.paused)
                continue
            if need_open:
                pre = self._acquire(run, carry)
                if pre is _INTERRUPTED:
                    continue
                if pre is _LOST:
                    self._finish(run, "mic")
                    return
                need_open = False
                for f in pre:
                    self._feed(run, f)
                continue
            frame = rec.next_frame(run.token)
            with run.cv:
                if run.stop or run.paused:
                    continue  # 그 사이 stop/pause가 왔다. 이 프레임은 버린다
            if frame is None:
                # 마이크가 멈췄다: 모으던 말을 닫고 장치를 다시 연다
                self._drop(run, emit=True)
                wanted = self._wanted(run)
                result = self._retry(run, lambda: rec.reopen(wanted))
                if result is _LOST:
                    self._finish(run, "mic")
                    return
                continue
            run.streak = 0
            self._feed(run, frame)

    def _feed(self, run: _Run, frame: np.ndarray) -> None:
        for ev in run.seg.push(frame):
            if isinstance(ev, SpeechStart):
                run.seq = ev.seq
                self._send(run, {"type": "speechStart", "seq": ev.seq})
                if self._partial_factory is not None:
                    seq = ev.seq
                    run.pump = PartialPump(
                        self._partial_factory,
                        lambda t, seq=seq: self._send(run, {"type": "partial", "text": t, "seq": seq}),
                    )
                    for f in ev.frames:
                        run.pump.push(f)
            elif isinstance(ev, SpeechFrame):
                if run.pump is not None:
                    run.pump.push(ev.frame)
            elif isinstance(ev, SpeechEnd):
                partial = run.pump.finish() if run.pump is not None else ""
                run.pump = None
                run.seq = None
                self._send(run, {"type": "speechEnd", "partial": partial, "seq": ev.seq})
                self._deliver(run, ev.seq, ev.audio)
