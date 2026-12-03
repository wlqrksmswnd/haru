"""'하루야' 실시간 시험 (sherpa-onnx 한국어 스트리밍 zipformer, CPU).

마이크로 계속 받아쓰다가 받아쓴 글에 "하루야"가 나오면 바로 '감지'를 띄운다.
하루 본체와 상관없는 시험 도구다. 결과는 화면과 로그 파일에 남는다.

    python -m haru_voice.train.live_wake              # 말해 보기: 감지·받아쓴 문장을 보여 줌
    python -m haru_voice.train.live_wake --quiet      # 오작동 시험: 감지만 보여 줌(평소처럼 지내며 켜 둠)

끝낼 때 Ctrl+C. 실행 시간, 감지 횟수, 시간당 감지가 나온다.
모델: voice/models/ko-zipformer/ (encoder/decoder/joiner *.int8.onnx, tokens.txt)
"""

from __future__ import annotations

import argparse
import glob
import queue
import re
import sys
import time
from datetime import datetime
from pathlib import Path

import numpy as np

VOICE_DIR = Path(__file__).resolve().parent.parent.parent
MODEL_DIR = VOICE_DIR / "models" / "ko-zipformer"
WAKE = "하루야"
SAMPLE_RATE = 16000
BLOCK = 1600  # 0.1초


def _norm(text: str) -> str:
    return re.sub(r"[^가-힣]", "", text)


CARRY_SECONDS = 1.5  # "하루 / 야"처럼 끊긴 문장을 이어 붙여 볼 시간


class Spotter:
    """스트리밍 인식기에 소리를 넣고, 부분 결과에 호출어가 나오면 바로 알린다.

    "하루"와 "야" 사이에 잠깐 쉬면 끝점 규칙 때문에 문장이 둘로 끊긴다.
    그래서 끝난 문장이 호출어의 앞부분("하", "하루")으로 끝나면 잠시 들고 있다가
    곧 이어지는 문장 앞에 붙여서 다시 확인한다.
    """

    def __init__(self, rec, wake: str = WAKE) -> None:
        self.rec = rec
        self.wake = wake
        self.stream = rec.create_stream()
        self.samples = 0
        self.carry = ""  # 이어 붙일 호출어 앞부분(정규화된 글)
        self.carry_text = ""  # 보고용 원래 문장
        self.carry_until = 0

    def _set_carry(self, text: str) -> None:
        n = _norm(text)
        for k in range(len(self.wake) - 1, 0, -1):
            if n.endswith(self.wake[:k]):
                self.carry, self.carry_text = self.wake[:k], text
                self.carry_until = self.samples + int(CARRY_SECONDS * SAMPLE_RATE)
                return
        self.carry = self.carry_text = ""

    def feed(self, samples: np.ndarray) -> list[tuple[str, str]]:
        """("wake", 글) 또는 ("text", 끝난 문장) 목록."""
        self.stream.accept_waveform(SAMPLE_RATE, samples)
        self.samples += len(samples)
        events = []
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)
            text = self.rec.get_result(self.stream)
            if self.carry and self.samples > self.carry_until:
                self.carry = self.carry_text = ""
            if self.wake in self.carry + _norm(text):
                events.append(("wake", f"{self.carry_text} {text}" if self.carry and self.wake not in _norm(text) else text))
                self.carry = self.carry_text = ""
                self.rec.reset(self.stream)
            elif self.rec.is_endpoint(self.stream):
                if _norm(text):
                    events.append(("text", text))
                    self._set_carry(text)
                self.rec.reset(self.stream)
        return events


def load_recognizer(model_dir: Path, hotword_score: float = 2.0):
    import sherpa_onnx

    def pick(kind: str) -> str:
        found = sorted(glob.glob(str(model_dir / f"{kind}*.int8.onnx")))
        if not found:
            raise FileNotFoundError(f"{model_dir}에 {kind} 모델이 없습니다")
        return found[0]

    hot = model_dir / "hotwords.txt"
    hot.write_text(WAKE + "\n", encoding="utf-8")
    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=str(model_dir / "tokens.txt"),
        encoder=pick("encoder"),
        decoder=pick("decoder"),
        joiner=pick("joiner"),
        num_threads=1,
        sample_rate=SAMPLE_RATE,
        feature_dim=80,
        provider="cpu",
        decoding_method="modified_beam_search",
        hotwords_file=str(hot),
        hotwords_score=hotword_score,
        modeling_unit="cjkchar",
        enable_endpoint_detection=True,
        rule1_min_trailing_silence=1.2,
        rule2_min_trailing_silence=0.5,
        rule3_min_utterance_length=8.0,
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="'하루야' 실시간 시험")
    ap.add_argument("--quiet", action="store_true", help="받아쓴 문장은 숨기고 감지만 보여 준다")
    ap.add_argument("--model-dir", default=str(MODEL_DIR))
    ap.add_argument("--hotword-score", type=float, default=2.0)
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
