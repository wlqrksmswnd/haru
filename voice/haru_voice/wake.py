"""호출어 감지기 부품: 프레임 재분할, 발동 게이트, sherpa-onnx 스트리밍 인식 감지기, 클립 저장."""
from __future__ import annotations

import glob
import os
import re
import time
import wave
from pathlib import Path
from typing import Protocol

import numpy as np

from .fetch_model import MODEL_DIR

SAMPLE_RATE = 16000
CHUNK = 1280  # 감지기에 넣는 덩어리(80ms)

# voice/models/ko-zipformer. 환경 변수 HARU_WAKE_MODEL로 바꾸는 일은 호출하는 쪽이 한다.
DEFAULT_MODEL_DIR = str(MODEL_DIR)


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


WAKE = "하루야"
HOTWORD_SCORE = 2.0  # 핫워드 가산점. 실시간 시험(live_wake)에서 잰 값
CARRY_SECONDS = 1.5  # "하루 / 야"처럼 끊긴 문장을 이어 붙여 볼 시간
MODEL_MISSING_FIX = r"호출어 모델이 없어요: voice\.venv\Scripts\python -m haru_voice.fetch_model"
_MODEL_KINDS = ("encoder", "decoder", "joiner")


def _norm(text: str) -> str:
    return re.sub(r"[^가-힣]", "", text)


class Spotter:
    """스트리밍 인식기에 소리를 넣고, 부분 결과에 호출어가 나오면 바로 알린다.

    "하루"와 "야" 사이에 잠깐 쉬면 끝점 규칙 때문에 문장이 둘로 끊긴다.
    그래서 끝난 문장이 호출어의 앞부분("하", "하루")으로 끝나면 잠시 들고 있다가
    곧 이어지는 문장 앞에 붙여서 다시 확인한다.
    """

    def __init__(self, rec, wake: str = WAKE) -> None:
        self.rec = rec
        self.wake = wake
        self.reset()

    def reset(self) -> None:
        """새 스트림으로 바꾸고 이어 붙이기 상태를 비운다."""
        self.stream = self.rec.create_stream()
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
        """float32 소리를 넣는다. ("wake", 글) 또는 ("text", 끝난 문장) 목록."""
        self.stream.accept_waveform(SAMPLE_RATE, samples)
        self.samples += len(samples)
        events = []
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)
            text = self.rec.get_result(self.stream)
            if self.carry and self.samples > self.carry_until:
                self.carry = self.carry_text = ""
            if self.wake in self.carry + _norm(text):
                joined = self.carry and self.wake not in _norm(text)
                events.append(("wake", f"{self.carry_text} {text}" if joined else text))
                self.carry = self.carry_text = ""
                self.rec.reset(self.stream)
            elif self.rec.is_endpoint(self.stream):
                if _norm(text):
                    events.append(("text", text))
                    self._set_carry(text)
                self.rec.reset(self.stream)
        return events


def _pick(model_dir: Path, kind: str) -> str:
    """encoder/decoder/joiner int8 파일. 청크 크기가 여러 개면 측정한 chunk-16을 고른다."""
    found = sorted(glob.glob(str(model_dir / f"{kind}*.int8.onnx")))
    if not found:
        raise FileNotFoundError(f"{model_dir}에 {kind} 모델이 없습니다")
    return next((f for f in found if "chunk-16" in os.path.basename(f)), found[0])


def load_recognizer(model_dir: Path, hotword_score: float = HOTWORD_SCORE):
    """sherpa-onnx 한국어 스트리밍 인식기. CPU 1스레드, "하루야" 핫워드."""
    import sherpa_onnx

    model_dir = Path(model_dir)
    hot = model_dir / "hotwords.txt"
    hot.write_text(WAKE + "\n", encoding="utf-8")
    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=str(model_dir / "tokens.txt"),
        encoder=_pick(model_dir, "encoder"),
        decoder=_pick(model_dir, "decoder"),
        joiner=_pick(model_dir, "joiner"),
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


class SherpaDetector:
    """WakeDetector: 받아쓴 글에 "하루야"가 나오면 1.0, 아니면 0.0."""

    def __init__(self, rec):
        self.rec = rec  # 녹음 중 실시간 글(partial.py)이 자기 스트림을 만든다
        self._spotter = Spotter(rec)

    def feed(self, chunk: np.ndarray) -> float:
        events = self._spotter.feed(chunk.astype(np.float32) / 32768.0)
        return 1.0 if any(kind == "wake" for kind, _ in events) else 0.0

    def reset(self) -> None:
        self._spotter.reset()


def _model_complete(model_dir: Path) -> bool:
    if not (model_dir / "tokens.txt").is_file():
        return False
    return all(glob.glob(str(model_dir / f"{k}*.int8.onnx")) for k in _MODEL_KINDS)


def load_detector(model_dir: str) -> tuple[WakeDetector | None, str | None]:
    """감지기를 만든다. 실패해도 예외 대신 (None, 이유)를 돌려준다.
    모델 파일이 없으면 이유에 받는 명령을 넣는다."""
    d = Path(model_dir)
    if not d.is_dir() or not _model_complete(d):
        return None, MODEL_MISSING_FIX
    try:
        return SherpaDetector(load_recognizer(d)), None
    except Exception as e:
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
