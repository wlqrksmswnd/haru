"""openWakeWord 공개 음성(negative) 특징 데이터를 받는다.

python -m haru_voice.train.fetch_negatives

- validation_set_features.npy (185MB, 약 11시간): 오작동 평가용. (N, 96) 프레임 연속열.
- openwakeword_features_ACAV100M_2000_hrs_16bit.npy (전체 17.3GB, (5625000, 16, 96) float16) 중
  파일 곳곳의 CHUNKS조각 x CHUNK_ROWS행(약 490MB, 약 57시간)만 HTTP Range로 받는다: 학습용.
출처: https://huggingface.co/datasets/davidscripka/openwakeword_features (CC BY-NC-SA 4.0, 비상업적 사용만)
"""
from __future__ import annotations

import os
import sys
import urllib.request
from pathlib import Path

import numpy as np

BASE = "https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/"
ACAV = "openwakeword_features_ACAV100M_2000_hrs_16bit.npy"
VALID = "validation_set_features.npy"
OUT_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "oww"
ACAV_SLICE = OUT_DIR / "acav_slice.npy"
VALID_PATH = OUT_DIR / VALID

ACAV_ROWS = 5625000
ROW_BYTES = 16 * 96 * 2
HEADER = 128  # np.lib.format 헤더 길이 (파일 앞 128바이트에서 확인)
CHUNKS = 8
CHUNK_ROWS = 20000


def _get(url: str, start: int | None = None, end: int | None = None) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "python-urllib"})
    if start is not None:
        req.add_header("Range", f"bytes={start}-{end}")
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def chunk_starts(total: int = ACAV_ROWS, chunks: int = CHUNKS, rows: int = CHUNK_ROWS) -> list[int]:
    """파일 전체에 고르게 흩어진 조각 시작 행."""
    step = (total - rows) // max(1, chunks - 1)
    return [i * step for i in range(chunks)]


def fetch_acav() -> None:
    parts = []
    for i, s in enumerate(chunk_starts()):
        b = _get(BASE + ACAV, HEADER + s * ROW_BYTES, HEADER + (s + CHUNK_ROWS) * ROW_BYTES - 1)
        if len(b) != CHUNK_ROWS * ROW_BYTES:
            raise IOError(f"조각 {i}: {len(b)}바이트를 받았습니다 (기대 {CHUNK_ROWS * ROW_BYTES})")
        parts.append(np.frombuffer(b, dtype="<f2").reshape(CHUNK_ROWS, 16, 96))
        print(f"ACAV 조각 {i + 1}/{CHUNKS}")
    np.save(ACAV_SLICE, np.concatenate(parts))


def fetch_valid() -> None:
    tmp = VALID_PATH.with_suffix(".part")
    tmp.write_bytes(_get(BASE + VALID))
    np.load(tmp, mmap_mode="r")  # 깨진 파일이면 여기서 실패
    os.replace(tmp, VALID_PATH)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not ACAV_SLICE.exists():
        fetch_acav()
    if not VALID_PATH.exists():
        fetch_valid()
    print(f"완료: {ACAV_SLICE}, {VALID_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
