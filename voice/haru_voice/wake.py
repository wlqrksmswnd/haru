"""호출어 감지기 부품: 프레임 재분할, 발동 게이트, openWakeWord 감싸기, 클립 저장."""
from __future__ import annotations

import os
import time
import wave
from pathlib import Path
from typing import Protocol

import numpy as np

SAMPLE_RATE = 16000
CHUNK = 1280  # openWakeWord가 받는 덩어리(80ms)

# voice/models/haru_ya.onnx. 환경 변수 HARU_WAKE_MODEL로 바꾸는 일은 호출하는 쪽이 한다.
DEFAULT_MODEL_PATH = str(Path(__file__).resolve().parent.parent / "models" / "haru_ya.onnx")


def _to_int16(x: np.ndarray) -> np.ndarray:
    return (np.clip(x, -1.0, 1.0) * 32767).astype(np.int16)


class Rechunker:
    """float32 [-1,1] 프레임을 int16 고정 길이 덩어리로 다시 자른다. 남는 샘플은 다음 push로 넘긴다."""

    def __init__(self, size: int = CHUNK):
        self._size = size
        self._buf = np.zeros(0, dtype=np.int16)

    def push(self, frame: np.ndarray) -> list[np.ndarray]:
        self._buf = np.concatenate([self._buf, _to_int16(frame)])
        out = []
        while len(self._buf) >= self._size:
            out.append(self._buf[: self._size].copy())
            self._buf = self._buf[self._size :]
        return out

    def reset(self) -> None:
        self._buf = np.zeros(0, dtype=np.int16)


class WakeGate:
    """점수가 문턱 이상이고 마지막 발동 뒤 쿨다운이 지났을 때만 True."""

    def __init__(self, threshold: float, cooldown_s: float = 2.0):
        self._threshold = threshold
        self._cooldown = cooldown_s
        self._last: float | None = None

    def set_threshold(self, t: float) -> None:
        self._threshold = t

    def check(self, score: float, now: float) -> bool:
        if score < self._threshold:
            return False
        if self._last is not None and now - self._last < self._cooldown:
            return False
        self._last = now
        return True


class WakeDetector(Protocol):
    def feed(self, chunk: np.ndarray) -> float:
        """int16 1280샘플을 넣고 0~1 점수를 돌려준다."""
        ...

    def reset(self) -> None: ...


class OwwDetector:
    """openwakeword.Model 하나를 감싼다. Windows에는 tflite가 없어 onnx로 고정."""

    def __init__(self, path: str):
        from openwakeword.model import Model

        self._model = Model(wakeword_models=[path], inference_framework="onnx")

    def feed(self, chunk: np.ndarray) -> float:
        scores = self._model.predict(chunk)
        return float(next(iter(scores.values())))

    def reset(self) -> None:
        self._model.reset()


FEATURE_MODEL_FILES = ("melspectrogram.onnx", "embedding_model.onnx")
FEATURE_MODELS_FIX = (
    "openWakeWord 특징 모델이 없어요: "
    r'voice\.venv\Scripts\python -c "import openwakeword.utils as u; u.download_models([])"'
)


def _feature_models_dir() -> str | None:
    """openwakeword가 특징 모델(melspectrogram·embedding)을 찾는 폴더. 패키지가 없으면 None."""
    try:
        import openwakeword
    except Exception:
        return None
    return os.path.join(os.path.dirname(os.path.abspath(openwakeword.__file__)), "resources", "models")


def _feature_models_missing(err: Exception) -> bool:
    """감지기 생성 실패가 특징 모델이 없어서인지: 오류 문구나 실제 파일로 판단한다."""
    if any(name in str(err) for name in FEATURE_MODEL_FILES):
        return True
    d = _feature_models_dir()
    return d is not None and not all(os.path.isfile(os.path.join(d, n)) for n in FEATURE_MODEL_FILES)


def load_detector(path: str) -> tuple[WakeDetector | None, str | None]:
    """감지기를 만든다. 실패해도 예외 대신 (None, 이유)를 돌려준다.
    openWakeWord 특징 모델이 없어서 실패하면 이유에 받는 명령을 넣는다."""
    if not os.path.isfile(path):
        return None, f"model not found: {path}"
    try:
        return OwwDetector(path), None
    except Exception as e:
        if _feature_models_missing(e):
            return None, FEATURE_MODELS_FIX
        return None, f"{type(e).__name__}: {e}"


def save_clip(dir: str, audio: np.ndarray, score: float, now: float) -> str:
    """오인식 튜닝용으로 클립을 16kHz mono int16 WAV로 저장하고 경로를 돌려준다."""
    os.makedirs(dir, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(now))
    path = os.path.join(dir, f"wake-{stamp}-{score:.2f}.wav")
    pcm = audio if audio.dtype == np.int16 else _to_int16(audio)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm.tobytes())
    return path
