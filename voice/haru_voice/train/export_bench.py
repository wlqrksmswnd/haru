"""받아쓰기 녹음 세트 → Whisper·sherpa 글 JSONL (개발용, 3.6단계 ①).

python -m haru_voice.train.export_bench [--out PATH]

data/bench/NNN.wav(record bench로 녹음, 정답은 BENCH_PHRASES[n-1])를 앱과 같은 길로 돌린다:
Whisper는 Transcriber(TRANSCRIBE_OPTIONS + DEFAULT_HINTS, 환각 걸러내기), sherpa는 호출어 모델의
스트리밍 인식기(PartialReader.feed → finish, speechEnd와 같은 글). 결과는
data/bench/transcripts.jsonl(커밋 안 함)에 한 줄씩 {n, ref, whisper, sherpa, empty}.
점수는 app/에서 `npm run eval:voice`가 앱의 규칙(matchIntent·pickAnswer)으로 매긴다.
"""
from __future__ import annotations

import argparse
import json
import os
from typing import Callable, Optional

import numpy as np

from .bench_asr import DATA, load_wav

FRAME = 480  # 30ms, 앱의 녹음 프레임과 같게


def bench_rows(
    clips: list[tuple[int, np.ndarray]],
    refs: list[str],
    transcribe: Callable[[np.ndarray], tuple[str, Optional[str]]],
    partial: Callable[[np.ndarray], str],
) -> list[dict]:
    """녹음마다 {n, ref, whisper, sherpa, empty}. transcribe는 (글, 빈 이유), partial은 sherpa의 마지막 글."""
    rows = []
    for n, audio in clips:
        text, empty = transcribe(audio)
        row = {"n": n, "ref": refs[n - 1], "whisper": text, "sherpa": partial(audio), "empty": empty if not text else None}
        rows.append(row)
    return rows


def sherpa_text(rec, audio: np.ndarray) -> str:
    """앱의 녹음처럼 30ms 프레임으로 넣고 끝에서 finish(): speechEnd.partial과 같은 글."""
    from ..partial import PartialReader

    reader = PartialReader(rec, min_interval_s=0.0)
    try:
        for i in range(0, len(audio), FRAME):
            reader.feed(audio[i : i + FRAME])
        return reader.finish()
    finally:
        reader.close()


def load_clips() -> list[tuple[int, np.ndarray]]:
    from .phrases import BENCH_PHRASES

    out = []
    for n in range(1, len(BENCH_PHRASES) + 1):
        path = os.path.join(DATA, "bench", f"{n:03d}.wav")
        if os.path.exists(path):
            out.append((n, load_wav(path)))
    return out


def main(argv: list[str] | None = None) -> int:
    from ..transcriber import load_transcriber
    from ..wake import DEFAULT_MODEL_DIR, load_recognizer
    from .phrases import BENCH_PHRASES

    ap = argparse.ArgumentParser(description="받아쓰기 녹음 세트 → Whisper·sherpa 글")
    ap.add_argument("--out", default=os.path.join(DATA, "bench", "transcripts.jsonl"))
    args = ap.parse_args(argv)

    clips = load_clips()
    if not clips:
        print("data/bench에 녹음이 없어요: python -m haru_voice.train.record bench", flush=True)
        return 1
    t = load_transcriber()
    rec = load_recognizer(os.environ.get("HARU_WAKE_MODEL") or DEFAULT_MODEL_DIR)
    rows = bench_rows(
        clips,
        BENCH_PHRASES,
        lambda a: (t.transcribe(a), t.last_empty),
        lambda a: sherpa_text(rec, a),
    )
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"{len(rows)}개 → {args.out} ({t.device})", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
