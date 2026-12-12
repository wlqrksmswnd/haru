"""녹음하는 동안의 실시간 글(partial).

호출어용으로 이미 띄워 둔 sherpa-onnx 스트리밍 인식기에 **새 스트림**을 하나 만들어 녹음 프레임을
넣고, 글이 바뀌면 알린다. 최종 문장은 지금처럼 Whisper가 만든다. 실시간 글은 화면에 잠깐
보이는 것뿐이라 틀려도 된다.

녹음 스레드는 막히면 안 된다(프레임을 잃으면 Whisper에 가는 소리가 깨진다). 그래서 PartialPump가
큐로 받아 자기 스레드에서 디코딩하고, 큐가 가득 차면 가장 오래된 프레임을 버린다.
"""
import queue
import sys
import threading
import time
from typing import Callable, Optional

import numpy as np

SAMPLE_RATE = 16000


class PartialReader:
    """sherpa 인식기의 자기 스트림. feed는 보고할 글(바뀌었고 min_interval_s가 지났을 때) 또는 None."""

    def __init__(self, rec, min_interval_s: float = 0.33, now: Callable[[], float] = time.monotonic):
        self._rec = rec
        self._stream = rec.create_stream()
        self._min = min_interval_s
        self._now = now
        self._done = ""  # 끝점에서 끝난 조각들
        self._reported = ""
        self._last_at: Optional[float] = None

    def feed(self, frame: np.ndarray) -> Optional[str]:
        rec, s = self._rec, self._stream
        s.accept_waveform(SAMPLE_RATE, frame)
        text = ""
        while rec.is_ready(s):
            rec.decode_stream(s)
            text = rec.get_result(s)
            if rec.is_endpoint(s):
                if text.strip():
                    self._done = f"{self._done} {text.strip()}".strip()
                text = ""
                rec.reset(s)
        current = f"{self._done} {text.strip()}".strip()
        now = self._now()
        if current == "" or current == self._reported:
            return None
        if self._last_at is not None and now - self._last_at < self._min:
            return None
        self._reported, self._last_at = current, now
        return current

    def finish(self) -> str:
        """녹음이 끝났다고 알리고 남은 소리까지 디코딩한 전체 글. 보고 간격과 무관하다."""
        rec, s = self._rec, self._stream
        s.input_finished()
        while rec.is_ready(s):
            rec.decode_stream(s)
        text = rec.get_result(s)
        return f"{self._done} {text.strip()}".strip()

    def close(self) -> None:
        self._stream = None


class PartialPump:
    """녹음 스레드가 push로 프레임을 넘기면(막히지 않음) 자기 스레드에서 reader로 읽고 emit한다.

    stop()·finish()가 돌아온 뒤에는 emit하지 않는다(transcript 뒤에 partial이 나가지 않게).
    finish()는 남은 프레임까지 읽어 마지막 글을 돌려준다(speechEnd).
    """

    def __init__(
        self,
        reader_factory: Callable[[], "PartialReader"],
        emit: Callable[[str], None],
        max_queue: int = 64,
    ):
        self._factory = reader_factory
        self._emit = emit
        self._frames: "queue.Queue[np.ndarray]" = queue.Queue(maxsize=max_queue)
        self._lock = threading.Lock()
        self._stopped = False
        self._finishing = False
        self._final: Optional[str] = None
        self._last = ""  # 마지막으로 보고한 글
        self._thread = threading.Thread(target=self._run, name="haru-partial", daemon=True)
        self._thread.start()

    def push(self, frame: np.ndarray) -> None:
        while not self._stopped:
            try:
                self._frames.put_nowait(frame)
                return
            except queue.Full:
                try:
                    self._frames.get_nowait()  # 가장 오래된 것 버림
                except queue.Empty:
                    pass

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
        self._thread.join(timeout=1)

    def finish(self, timeout: float = 0.3) -> str:
        """더 받지 않고, 큐에 남은 프레임을 모두 읽은 뒤 마지막 글을 돌려준다.

        timeout 안에 못 끝내거나 오류면 마지막으로 보고한 글(없으면 "").
        """
        with self._lock:
            self._stopped = True
            self._finishing = True
        self._thread.join(timeout=timeout)
        with self._lock:
            if self._thread.is_alive() or self._final is None:
                return self._last
            return self._final

    def _feed(self, reader, frame: np.ndarray, last_error: Optional[str]) -> tuple[Optional[str], Optional[str]]:
        try:
            return reader.feed(frame), None
        except Exception as e:  # 실시간 글은 없어도 된다. 같은 오류는 한 번만 남긴다
            msg = f"{type(e).__name__}: {e}"
            if msg != last_error:
                print(f"[haru_voice] partial error: {msg}", file=sys.stderr, flush=True)
            return None, msg

    def _run(self) -> None:
        reader = None
        last_error = None
        try:
            reader = self._factory()
            while not self._stopped:
                try:
                    frame = self._frames.get(timeout=0.05)
                except queue.Empty:
                    continue
                text, err = self._feed(reader, frame, last_error)
                if err is not None:
                    last_error = err
                    continue
                if text:
                    with self._lock:
                        if not self._stopped:
                            self._last = text
                            self._emit(text)
            if self._finishing:
                while True:
                    try:
                        frame = self._frames.get_nowait()
                    except queue.Empty:
                        break
                    _, err = self._feed(reader, frame, last_error)
                    last_error = err or last_error
                try:
                    final = reader.finish()
                except Exception as e:
                    print(f"[haru_voice] partial finish failed: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
                else:
                    with self._lock:
                        self._final = final
        except Exception as e:
            print(f"[haru_voice] partial reader failed: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
        finally:
            if reader is not None:
                try:
                    reader.close()
                except Exception:
                    pass
