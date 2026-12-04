"""호출어 학습용 녹음 도우미.

python -m haru_voice.train.record positive|negative|ambient|bench [--count N] [--minutes M]
python -m haru_voice.train.record negative --only 39   # 39번 문장만 다시 녹음
python -m haru_voice.train.record positive --only 36 57   # positive/036.wav, 057.wav만 다시 녹음
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import wave
from pathlib import Path

import numpy as np

from haru_voice.train.phrases import BENCH_PHRASES, COMMAND_PHRASES, NEGATIVE_PHRASES, POSITIVE_PROMPTS

SAMPLE_RATE = 16000
DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"

POSITIVE_SECONDS = 2.0
NEGATIVE_SECONDS = 3.0
BENCH_SECONDS = 4.0  # "하루야 + 명령"도 들어가게
AMBIENT_FILE_SECONDS = 60  # ambient는 1분마다 파일 하나로 바로 저장한다(Ctrl+C로 멈춰도 남게)

# 양성은 "하루야"만 말하고 안내 문구(거리·크기·빠르기·말투)만 바꾼다.
_TIPS = [
    "가까이에서 보통 목소리로",
    "조금 멀리서 크게",
    "작게 속삭이듯",
    "빠르게",
    "천천히 또박또박",
    "의자에 기대서 편하게",
    "일어나서 멀리서",
    "하품하듯 힘 빼고",
    "부르듯이 끝을 올려서",
    "심드렁하게 툭",
    "모니터를 보면서 옆으로 고개 돌리고",
    "조금 급하게",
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


def run_positive(count: int, data_dir: Path = DATA_DIR, record=None, ask=input, only: list[int] | None = None) -> None:
    """'하루야'를 count번 녹음한다. only를 주면 positive/NNN.wav 그 번호만 다시 녹음해 덮어쓴다."""
    record = record or _record
    dir = str(Path(data_dir) / "positive")
    if only:
        os.makedirs(dir, exist_ok=True)
        for n in only:
            tip = _TIPS[(n - 1) % len(_TIPS)]
            ask(f"\n[{n:03d}.wav 다시 녹음] ({tip})  >>> 하루야  (Enter 후 말하기)")
            path = os.path.join(dir, f"{n:03d}.wav")
            write_wav(path, record(POSITIVE_SECONDS))
            print(f"덮어씀: {path}")
        return
    print(f"'하루야'를 {count}번 녹음합니다. Enter를 누르고 바로 말하세요 (2초). 그만하려면 Ctrl+C.")
    print("'하루야'만 말하세요(뒤에 명령은 붙이지 마세요). 안내에 따라 거리, 크기, 말투를 바꿔 주세요.")
    for i in range(count):
        prompt = POSITIVE_PROMPTS[i % len(POSITIVE_PROMPTS)]
        tip = _TIPS[i % len(_TIPS)]
        ask(f"\n[{i + 1}/{count}] ({tip})  >>> {prompt}  (Enter 후 말하기)")
        path = _save_next(dir, record(POSITIVE_SECONDS))
        print(f"저장: {path}")


def phrase_path(data_dir: Path, n: int) -> Path:
    """negative 녹음의 n번(화면의 [n/전체]) 문장이 처음 녹음 때 저장된 파일 경로.
    command/와 negative/는 번호를 따로 매기므로 같은 종류 안에서 몇 번째인지로 정한다."""
    if not 1 <= n <= len(NEGATIVE_PHRASES):
        raise ValueError(f"번호는 1~{len(NEGATIVE_PHRASES)} 사이여야 합니다: {n}")
    is_cmd = NEGATIVE_PHRASES[n - 1] in COMMAND_PHRASES
    k = sum((p in COMMAND_PHRASES) == is_cmd for p in NEGATIVE_PHRASES[:n])
    return Path(data_dir) / ("command" if is_cmd else "negative") / f"{k:03d}.wav"


def run_negative(data_dir: Path = DATA_DIR, record=None, ask=input, only: list[int] | None = None) -> None:
    """음성 문장을 녹음한다. 명령문(COMMAND_PHRASES)은 data/command/에, 나머지는 data/negative/에 둔다.
    명령 녹음은 학습 때 음성으로도 쓰고 "하루야" 뒤에 이어 붙여 한숨 양성도 만든다.
    only를 주면 그 번호의 문장만 다시 녹음해 원래 파일을 덮어쓴다."""
    record = record or _record
    total = len(NEGATIVE_PHRASES)
    if only:
        paths = [phrase_path(data_dir, n) for n in only]  # 번호가 틀리면 녹음 전에 멈춘다
        for n, path in zip(only, paths):
            ask(f"\n[{n}/{total}] 다시 녹음  >>> {NEGATIVE_PHRASES[n - 1]}  (Enter 후 말하기)")
            path.parent.mkdir(parents=True, exist_ok=True)
            write_wav(str(path), record(NEGATIVE_SECONDS))
            print(f"덮어씀: {path}")
        return
    print(f"호출어가 아닌 문장 {total}개를 녹음합니다. Enter를 누르고 화면의 문장을 읽으세요 (3초).")
    for i, phrase in enumerate(NEGATIVE_PHRASES):
        dir = str(Path(data_dir) / ("command" if phrase in COMMAND_PHRASES else "negative"))
        ask(f"\n[{i + 1}/{total}]  >>> {phrase}  (Enter 후 말하기)")
        path = _save_next(dir, record(NEGATIVE_SECONDS))
        print(f"저장: {path}")


def run_bench(data_dir: Path = DATA_DIR, record=None, ask=input, only: list[int] | None = None) -> None:
    """받아쓰기 비교용 문장(BENCH_PHRASES)을 녹음해 data/bench/NNN.wav(n은 목록 순서, 1부터)로 저장한다.
    only를 주면 그 번호만 다시 녹음해 덮어쓴다. 화면의 문장이 bench_asr의 정답이 된다."""
    record = record or _record
    total = len(BENCH_PHRASES)
    numbers = only or list(range(1, total + 1))
    bad = [n for n in numbers if not 1 <= n <= total]
    if bad:
        raise ValueError(f"번호는 1~{total} 사이여야 합니다: {bad}")
    dir = Path(data_dir) / "bench"
    dir.mkdir(parents=True, exist_ok=True)
    if not only:
        print(f"받아쓰기 비교용 문장 {total}개를 녹음합니다. 평소처럼, 마이크와 평소 거리에서 말하세요 ({BENCH_SECONDS:.0f}초).")
        print("'하루야 …' 문장은 쉬지 않고 한숨에 말하세요.")
    for n in numbers:
        ask(f"\n[{n}/{total}]  >>> {BENCH_PHRASES[n - 1]}  (Enter 후 말하기)")
        path = dir / f"{n:03d}.wav"
        write_wav(str(path), record(BENCH_SECONDS))
        print(f"저장: {path}")


def run_ambient(minutes: float, dir: str | None = None, record=None, ask=input) -> int:
    """주변 소리를 1분씩 녹음해 파일마다 바로 저장한다. Ctrl+C로 멈춰도 저장한 분은 남는다.
    저장한 파일 수(분)를 돌려준다. 녹음 중이던 1분은 버린다."""
    dir = dir or str(DATA_DIR / "ambient")
    record = record or _record
    print(f"{minutes}분 동안 아무 말 없이 주변 소리만 녹음합니다. 1분마다 파일로 저장합니다.")
    if minutes < 20:
        print("참고: 오작동 평가가 믿을 만하려면 20분 이상 녹음하는 것이 좋습니다.")
    print("키보드를 치고, 유튜브나 음악, 통화를 틀어 두세요. (말은 하지 마세요)")
    ask("준비되면 Enter...")
    saved = 0
    n = max(1, int(np.ceil(minutes * 60 / AMBIENT_FILE_SECONDS)))
    try:
        for i in range(n):
            seconds = min(AMBIENT_FILE_SECONDS, minutes * 60 - i * AMBIENT_FILE_SECONDS)
            path = _save_next(dir, record(seconds))
            saved += 1
            print(f"저장: {path} ({saved}/{n})")
    except KeyboardInterrupt:
        print(f"\n중단했습니다. ambient {saved}분을 저장했습니다.")
        return saved
    print(f"ambient {saved}분을 저장했습니다.")
    return saved


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="호출어 학습용 녹음")
    ap.add_argument("kind", choices=["positive", "negative", "ambient", "bench"])
    ap.add_argument("--count", type=int, default=60)
    ap.add_argument("--minutes", type=float, default=20.0)
    ap.add_argument("--only", type=int, nargs="+", metavar="N",
                    help="positive: NNN.wav 번호, negative·bench: 화면의 문장 번호만 다시 녹음해 덮어쓴다 (예: --only 39 41)")
    args = ap.parse_args(argv)
    if args.only and args.kind == "ambient":
        ap.error("--only는 positive, negative, bench에서만 쓸 수 있습니다")
    try:
        if args.kind == "positive":
            run_positive(args.count, only=args.only)
        elif args.kind == "negative":
            try:
                run_negative(only=args.only)
            except ValueError as e:
                print(e)
                return 1
        elif args.kind == "bench":
            try:
                run_bench(only=args.only)
            except ValueError as e:
                print(e)
                return 1
        else:
            run_ambient(args.minutes)
    except KeyboardInterrupt:
        print("\n중단했습니다. 지금까지 저장한 파일은 그대로 남아 있습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
