"""호출어 감지에 쓰는 sherpa-onnx 한국어 스트리밍 모델 받기.

    python -m haru_voice.fetch_model
"""

from __future__ import annotations

from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "ko-zipformer"
