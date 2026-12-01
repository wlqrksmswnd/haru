"""호출어 학습용 녹음 도우미.

python -m haru_voice.train.record positive|negative|ambient [--count N] [--minutes M]
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import wave
from pathlib import Path

import numpy as np

from haru_voice.train.phrases import NEGATIVE_PHRASES, POSITIVE_PROMPTS

SAMPLE_RATE = 16000
DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"

POSITIVE_SECONDS = 2.0
NEGATIVE_SECONDS = 3.0

_TIPS = [
    "가까이에서 보통 목소리로",
    "조금 멀리서 크게",
    "작게 속삭이듯",
    "빠르게",
    "천천히 또박또박",
    "의자에 기대서 편하게",
    "일어나서 멀리서",
    "하품하듯 힘 빼고",
]


def next_index(dir: str) -> int:
    """폴더의 NNN.wav 중 가장 큰 번호 + 1. 없으면 1."""
    best = 0
    if os.path.isdir(dir):
        for name in os.listdir(dir):
            m = re.fullmatch(r"(\d+)\.wav", name)
            if m:
                best = max(best, int(m.group(1)))
    return best + 1


def write_wav(path: str, audio: np.ndarray) -> None:
    """float32 [-1,1] 오디오를 16kHz mono 16비트 WAV로 저장한다."""
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm.tobytes())


def _record(seconds: float) -> np.ndarray:
    import sounddevice as sd

    n = int(seconds * SAMPLE_RATE)
    audio = sd.rec(n, samplerate=SAMPLE_RATE, channels=1, dtype="float32")
    sd.wait()
    return audio[:, 0].copy()


def _save_next(dir: str, audio: np.ndarray) -> str:
    os.makedirs(dir, exist_ok=True)
    path = os.path.join(dir, f"{next_index(dir):03d}.wav")
    write_wav(path, audio)
    return path


def run_positive(count: int) -> None:
    dir = str(DATA_DIR / "positive")
    print(f"'하루야'를 {count}번 녹음합니다. Enter를 누르고 바로 말하세요 (2초). 그만하려면 Ctrl+C.")
    print("거리, 크기, 말투를 바꿔 가며 말해 주세요.")
    for i in range(count):
        prompt = POSITIVE_PROMPTS[i % len(POSITIVE_PROMPTS)]
        tip = _TIPS[(i // 3) % len(_TIPS)]
        input(f"\n[{i + 1}/{count}] ({tip})  >>> {prompt}  (Enter 후 말하기)")
        path = _save_next(dir, _record(POSITIVE_SECONDS))
        print(f"저장: {path}")


def run_negative() -> None:
    dir = str(DATA_DIR / "negative")
    total = len(NEGATIVE_PHRASES)
    print(f"호출어가 아닌 문장 {total}개를 녹음합니다. Enter를 누르고 화면의 문장을 읽으세요 (3초).")
    for i, phrase in enumerate(NEGATIVE_PHRASES):
        input(f"\n[{i + 1}/{total}]  >>> {phrase}  (Enter 후 말하기)")
        path = _save_next(dir, _record(NEGATIVE_SECONDS))
        print(f"저장: {path}")


def run_ambient(minutes: float) -> None:
    dir = str(DATA_DIR / "ambient")
    print(f"{minutes}분 동안 아무 말 없이 주변 소리만 녹음합니다.")
    if minutes < 20:
        print("참고: 오작동 평가가 믿을 만하려면 20분 이상 녹음하는 것이 좋습니다.")
    print("키보드를 치고, 유튜브나 음악, 통화를 틀어 두세요. (말은 하지 마세요)")
    input("준비되면 Enter...")
    audio = _record(minutes * 60)
    print(f"저장: {_save_next(dir, audio)}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="호출어 학습용 녹음")
    ap.add_argument("kind", choices=["positive", "negative", "ambient"])
    ap.add_argument("--count", type=int, default=60)
    ap.add_argument("--minutes", type=float, default=20.0)
    args = ap.parse_args(argv)
    try:
        if args.kind == "positive":
            run_positive(args.count)
        elif args.kind == "negative":
            run_negative()
        else:
            run_ambient(args.minutes)
    except KeyboardInterrupt:
        print("\n중단했습니다. 지금까지 저장한 파일은 그대로 남아 있습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
