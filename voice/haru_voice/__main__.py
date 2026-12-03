import os
import sys

from .recorder import Recorder
from .server import WakeLoop, run_server
from .transcriber import load_transcriber
from .wake import DEFAULT_MODEL_DIR, WakeGate, load_detector

# Electron이 시작하자마자 config의 문턱값을 wake 명령으로 보내므로 이 값은 그 전까지만 쓰인다.
# sherpa 감지기의 점수는 0 또는 1이라 지금은 쿨다운만 의미가 있다.
INITIAL_WAKE_THRESHOLD = 0.5


def _load_wake() -> tuple[WakeLoop | None, str | None]:
    """호출어 감지기를 만든다. 실패하면 (None, 이유)이고 이유는 stderr에 한 줄 남긴다."""
    model_dir = os.environ.get("HARU_WAKE_MODEL") or DEFAULT_MODEL_DIR  # 모델 폴더
    detector, reason = load_detector(model_dir)
    if detector is None:
        print(f"[haru_voice] wake word unavailable: {reason}", file=sys.stderr, flush=True)
        return None, reason
    clip_dir = os.environ.get("HARU_WAKE_CLIPS") or None  # 있으면 발동할 때마다 직전 2초를 저장
    return WakeLoop(detector, WakeGate(INITIAL_WAKE_THRESHOLD), clip_dir=clip_dir), None


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")  # 한국어 이유 문구가 Electron 로그에서 깨지지 않게
    transcriber = load_transcriber()
    wake, wake_reason = _load_wake()
    recorder = Recorder()
    if wake is not None:
        recorder.set_wake_sink(wake.sink)
        wake.start()
    recorder.start()  # 계속 열어 두어 단축키 직후 말이 잘리지 않게 한다
    try:
        run_server(sys.stdin, sys.stdout, recorder, transcriber, wake=wake, wake_unavailable_reason=wake_reason)
    finally:
        recorder.set_wake_sink(None)
        if wake is not None:
            wake.stop()
        recorder.close()


if __name__ == "__main__":
    main()
