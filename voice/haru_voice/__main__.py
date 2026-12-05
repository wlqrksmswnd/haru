import os
import sys
import threading
import time
from typing import Callable, Optional, TypeVar

from .clips import ClipSaver
from .recorder import Recorder
from .server import WakeLoop, run_server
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


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")  # 한국어 이유 문구가 Electron 로그에서 깨지지 않게
    started = time.monotonic()
    recorder = Recorder()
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
    try:
        run_server(
            sys.stdin, sys.stdout, recorder, transcriber, wake=wake, wake_unavailable_reason=wake_reason, clips=clips
        )
    finally:
        recorder.set_wake_sink(None)
        if wake is not None:
            wake.stop()
        recorder.close()


if __name__ == "__main__":
    main()
