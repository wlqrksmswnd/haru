import os
import sys
import threading
import time
from typing import Callable, Optional, TypeVar

import wave

import numpy as np

from .clips import ClipSaver
from .partial import PartialReader
from .recorder import FRAME_SAMPLES, FRAME_MS, Recorder
from .server import WakeLoop, run_server
from .session import SessionLoop
from .transcriber import load_transcriber
from .wake import DEFAULT_MODEL_DIR, WakeGate, load_detector

# Electron이 시작하자마자 config의 문턱값을 wake 명령으로 보내므로 이 값은 그 전까지만 쓰인다.
# sherpa 감지기의 점수는 0 또는 1이라 지금은 쿨다운만 의미가 있다.
INITIAL_WAKE_THRESHOLD = 0.5

T = TypeVar("T")
W = TypeVar("W")


def _load_wake() -> tuple[WakeLoop | None, str | None]:
    """호출어 감지기를 만든다. 실패하면 (None, 이유)이고 이유는 stderr에 한 줄 남긴다."""
    model_dir = os.environ.get("HARU_WAKE_MODEL") or DEFAULT_MODEL_DIR  # 모델 폴더
    detector, reason = load_detector(model_dir)
    if detector is None:
        print(f"[haru_voice] wake word unavailable: {reason}", file=sys.stderr, flush=True)
        return None, reason
    clip_dir = os.environ.get("HARU_WAKE_CLIPS") or None  # 있으면 발동할 때마다 직전 2초를 저장
    return WakeLoop(detector, WakeGate(INITIAL_WAKE_THRESHOLD), clip_dir=clip_dir), None


def load_both(
    load_transcriber: Callable[[], T],
    load_wake: Callable[[], tuple[Optional[W], Optional[str]]],
) -> tuple[T, Optional[W], Optional[str]]:
    """Whisper(약 4.7초)와 호출어 모델(약 3.4초)을 동시에 올린다. 호출어 쪽은 별도 스레드.

    호출어 쪽 예외는 (None, 이유)가 되고, 받아쓰기 쪽 예외는 그대로 올라간다.
    """
    result: list = [None, "wake word model not loaded"]

    def wake_job() -> None:
        try:
            result[0], result[1] = load_wake()
        except Exception as e:
            result[0], result[1] = None, f"{type(e).__name__}: {e}"
            print(f"[haru_voice] wake word unavailable: {result[1]}", file=sys.stderr, flush=True)

    t = threading.Thread(target=wake_job, name="haru-wake-load", daemon=True)
    t.start()
    transcriber = load_transcriber()
    t.join()
    return transcriber, result[0], result[1]


def partial_factory_for(wake, env) -> Optional[Callable[[], PartialReader]]:
    """녹음 중 실시간 글: 호출어 모델(sherpa 인식기)이 있을 때만. HARU_VOICE_NO_PARTIAL=1이면 끔(시험용)."""
    if wake is None or env.get("HARU_VOICE_NO_PARTIAL") == "1":
        return None
    rec = getattr(getattr(wake, "detector", None), "rec", None)
    if rec is None:
        return None
    return lambda: PartialReader(rec)


def session_factory_for(recorder, partial_factory):
    """계속 듣기 세션을 만드는 함수: run_server가 줄 내보내기·말 넘기기 콜백을 넣어 부른다."""
    return lambda emit, on_audio: SessionLoop(recorder, emit, on_audio, partial_factory=partial_factory)


def wav_frames(path: str) -> list[np.ndarray]:
    """16kHz 모노 16비트 wav를 30ms float32 프레임으로(마지막 조각은 0으로 채움)."""
    with wave.open(path, "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("16kHz mono 16-bit wav only")
        data = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype("float32") / 32768.0
    n = -(-len(data) // FRAME_SAMPLES)
    padded = np.zeros(n * FRAME_SAMPLES, dtype="float32")
    padded[: len(data)] = data
    return [padded[i * FRAME_SAMPLES : (i + 1) * FRAME_SAMPLES] for i in range(n)]


class FeedRecorder(Recorder):
    """시험 모드(HARU_VOICE_FEED=<wav>): 마이크 대신 그 파일을 실시간 속도로 흘린다(개발·Claude 시험용).

    평소에는 조용한 프레임을 흘리고, 듣기를 시작할 때와 파일을 다시 저장(수정 시각이 바뀜)할 때 한 번
    파일을 흘린다. 듣지 않는 동안 흘리면 호출어 쪽으로만 간다.
    """

    class _Live:
        active = True

    def __init__(self, path: str):
        super().__init__()
        self._path = path
        self._play = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def _open(self) -> None:
        self._stream = FeedRecorder._Live()
        if self._thread is None:
            self._thread = threading.Thread(target=self._run, name="haru-feed", daemon=True)
            self._thread.start()

    def _close(self) -> None:
        pass

    def record(self, *a, **kw):
        self._play.set()
        return super().record(*a, **kw)

    def open_owned(self, carry, guard=None):
        # 계속 듣기: 마이크 큐를 쥘 때마다(세션을 켤 때, 받아쓰기 녹음 뒤 되찾을 때) 파일을 한 번 흘린다
        got = super().open_owned(carry, guard)
        if got is not None:
            self._play.set()
        return got

    def _run(self) -> None:
        silence = np.zeros(FRAME_SAMPLES, dtype="float32")
        step = FRAME_MS / 1000
        mtime = os.path.getmtime(self._path)
        next_at = time.monotonic()
        while True:
            try:
                m = os.path.getmtime(self._path)
            except OSError:
                m = mtime
            if m != mtime:
                mtime = m
                self._play.set()
            frames = [silence]
            if self._play.is_set():
                self._play.clear()
                try:
                    frames = wav_frames(self._path)
                except Exception as e:
                    print(f"[haru_voice] feed failed: {e}", file=sys.stderr, flush=True)
            for f in frames:
                next_at += step
                time.sleep(max(0.0, next_at - time.monotonic()))
                self._buffer.push(f)


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")  # 한국어 이유 문구가 Electron 로그에서 깨지지 않게
    started = time.monotonic()
    feed = os.environ.get("HARU_VOICE_FEED")
    recorder = FeedRecorder(feed) if feed else Recorder()
    if feed:
        print(f"[haru_voice] feeding {feed} instead of the microphone", file=sys.stderr, flush=True)
    recorder.start()  # 계속 열어 두어 단축키 직후 말이 잘리지 않게 한다(모델을 올리는 동안 먼저 연다)
    transcriber, wake, wake_reason = load_both(load_transcriber, _load_wake)
    print(f"[haru_voice] models loaded in {time.monotonic() - started:.1f}s", file=sys.stderr, flush=True)
    if wake is not None:
        recorder.set_wake_sink(wake.sink)
        wake.start()
    clips = None
    clips_dir = os.environ.get("HARU_VOICE_CLIPS")  # 있으면 받아쓴 녹음마다 wav + index.jsonl 저장(개발용)
    if clips_dir:
        clips = ClipSaver(clips_dir)
        print(f"[haru_voice] saving recordings to {clips_dir}", file=sys.stderr, flush=True)
    partial_factory = partial_factory_for(wake, os.environ)
    try:
        run_server(
            sys.stdin,
            sys.stdout,
            recorder,
            transcriber,
            wake=wake,
            wake_unavailable_reason=wake_reason,
            clips=clips,
            partial_factory=partial_factory,
            session_factory=session_factory_for(recorder, partial_factory),
        )
    finally:
        recorder.set_wake_sink(None)
        if wake is not None:
            wake.stop()
        recorder.close()


if __name__ == "__main__":
    main()
