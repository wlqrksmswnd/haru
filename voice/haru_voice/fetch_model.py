"""호출어 감지에 쓰는 sherpa-onnx 한국어 스트리밍 모델 받기.

    python -m haru_voice.fetch_model

Hugging Face의 kangkyu/icefall-asr-ko-streaming-zipformer-174m(Apache-2.0)에서 chunk-16 int8 파일
세 개와 tokens.txt만 받는다(약 160MB). 받는 버전(커밋)을 고정하고 sha256으로 확인한다.
이미 있고 해시가 맞는 파일은 다시 받지 않는다.
k2-fsa 공식 배포의 한국어 스트리밍 모델은 다른 모델(BPE)이고 "하루야" 감지가 60개 중 6개라 쓰지 않는다.
"""

from __future__ import annotations

import hashlib
import sys
import urllib.request
from pathlib import Path
from typing import Callable

MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "ko-zipformer"
MODEL_REPO = "kangkyu/icefall-asr-ko-streaming-zipformer-174m"
MODEL_REVISION = "f0e73b1653c3ea75898c6d949dd71c690c9121da"
MODEL_FILES = {
    "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx": "e595e2e37f46078387868ffa656b775de787fa511cf851cf8e1892d7dbdabe54",
    "decoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx": "f5dfa6c8609b29da86c739d4904889475c33b62e28e70c619952a0ee6c31416f",
    "joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx": "64efd9aeb71fb2278c713b3d5eb5ec45edf6b2ccd8716d3709044f17723c13fd",
    "tokens.txt": "435dfb9e0a2b6a79124f1a4d8f0f33a951b25384726e2e0d854f081533e6ec9d",
}

Download = Callable[[str, Path], None]


def file_url(name: str) -> str:
    return f"https://huggingface.co/{MODEL_REPO}/resolve/{MODEL_REVISION}/{name}"


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def missing_files(dest: Path) -> list[str]:
    """없거나 해시가 다른 파일 이름."""
    return [n for n, h in MODEL_FILES.items() if not (dest / n).is_file() or sha256_of(dest / n) != h]


def fetch(dest: Path, download: Download) -> None:
    """빠진 파일을 받는다. 해시가 다르면 받은 것을 지우고 ValueError."""
    dest.mkdir(parents=True, exist_ok=True)
    for name in missing_files(dest):
        part = dest / f"{name}.part"
        try:
            download(file_url(name), part)
            if sha256_of(part) != MODEL_FILES[name]:
                raise ValueError(f"{name}: 받은 파일의 sha256이 다릅니다")
            part.replace(dest / name)
        finally:
            part.unlink(missing_ok=True)


def _urllib_download(url: str, path: Path) -> None:
    name = url.rsplit("/", 1)[1]
    with urllib.request.urlopen(url) as r, path.open("wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        done = 0
        while block := r.read(1 << 20):
            f.write(block)
            done += len(block)
            if total:
                print(f"\r{name}: {done * 100 // total}% ({done >> 20}MB)", end="", flush=True)
    print(flush=True)


def main(argv: list[str] | None = None, dest: Path = MODEL_DIR, download: Download = _urllib_download) -> int:
    if not missing_files(dest):
        print(f"호출어 모델이 이미 있어요: {dest}")
        return 0
    try:
        fetch(dest, download)
    except (ValueError, OSError) as e:
        print(f"호출어 모델을 받지 못했어요: {e}", file=sys.stderr)
        return 1
    print(f"호출어 모델을 받았어요: {dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
