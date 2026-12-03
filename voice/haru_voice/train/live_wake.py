"""'하루야' 실시간 시험 (sherpa-onnx 한국어 스트리밍 zipformer, CPU).

마이크로 계속 받아쓰다가 받아쓴 글에 "하루야"가 나오면 바로 '감지'를 띄운다.
감지 부품(Spotter)은 하루 본체(wake.py)와 같은 것을 쓴다. 결과는 화면과 로그 파일에 남는다.

    python -m haru_voice.train.live_wake              # 말해 보기: 감지·받아쓴 문장을 보여 줌
    python -m haru_voice.train.live_wake --quiet      # 오작동 시험: 감지만 보여 줌(평소처럼 지내며 켜 둠)

끝낼 때 Ctrl+C. 실행 시간, 감지 횟수, 시간당 감지가 나온다.
모델: voice/models/ko-zipformer/ (encoder/decoder/joiner *.int8.onnx, tokens.txt)
"""

from __future__ import annotations

import argparse
import queue
import sys
import time
from datetime import datetime
from pathlib import Path

import numpy as np

from ..fetch_model import MODEL_DIR
from ..wake import HOTWORD_SCORE, SAMPLE_RATE, Spotter, load_recognizer

VOICE_DIR = Path(__file__).resolve().parent.parent.parent
BLOCK = 1600  # 0.1초


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="'하루야' 실시간 시험")
    ap.add_argument("--quiet", action="store_true", help="받아쓴 문장은 숨기고 감지만 보여 준다")
    ap.add_argument("--model-dir", default=str(MODEL_DIR))
    ap.add_argument("--hotword-score", type=float, default=HOTWORD_SCORE)
    ap.add_argument("--log", default=str(VOICE_DIR / "data" / "live_wake.log"))
    args = ap.parse_args(argv)

    import sounddevice as sd

    print("모델을 불러오는 중…", flush=True)
    spotter = Spotter(load_recognizer(Path(args.model_dir), args.hotword_score))
    log_path = Path(args.log)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log = log_path.open("a", encoding="utf-8")
    log.write(f"\n# 시작 {datetime.now():%Y-%m-%d %H:%M:%S} quiet={args.quiet} score={args.hotword_score}\n")

    q: queue.Queue[np.ndarray] = queue.Queue()
    stream = sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype="float32", blocksize=BLOCK,
                            callback=lambda indata, *_: q.put(indata[:, 0].copy()))
    wakes = 0
    busy = 0.0
    start = time.perf_counter()
    print("듣는 중입니다. '하루야'라고 말해 보세요. 끝내려면 Ctrl+C.\n", flush=True)
    try:
        with stream:
            while True:
                block = q.get()
                t = time.perf_counter()
                events = spotter.feed(block)
                busy += time.perf_counter() - t
                for kind, text in events:
                    now = f"{datetime.now():%H:%M:%S}"
                    if kind == "wake":
                        wakes += 1
                        print(f"[{now}] ★ 감지 #{wakes}  ({text})", flush=True)
                        log.write(f"{now}\twake\t{text}\n")
                    elif not args.quiet:
                        print(f"[{now}]   받아씀: {text}", flush=True)
                        log.write(f"{now}\ttext\t{text}\n")
                log.flush()
    except KeyboardInterrupt:
        pass
    finally:
        log.close()
    elapsed = time.perf_counter() - start
    print(f"\n실행 {elapsed / 60:.1f}분, 감지 {wakes}회 (시간당 {wakes / max(elapsed, 1) * 3600:.1f}회), "
          f"처리 시간 비율 {busy / max(elapsed, 1):.3f} (CPU 코어 하나 기준)")
    print(f"기록: {log_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
