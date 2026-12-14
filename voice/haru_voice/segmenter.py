"""연속 소리를 말 단위로 자른다(순수 로직. 마이크·스레드는 session.py가 맡는다)."""

from collections import deque
from dataclasses import dataclass
from typing import Callable, Optional, Union

import numpy as np

from .recorder import rms

START_FRAMES = 3  # 말 시작: 90ms
END_FRAMES = 30  # 말 끝: 0.9초
MAX_FRAMES = 1000  # 한 말 최대 30초
LEAD_FRAMES = 10  # 말 앞 여유
VAD_ON = 0.5
VAD_OFF = 0.35

VAD_CHUNK = 512  # Silero가 한 번에 보는 샘플 수(16kHz)
VAD_CONTEXT = 64  # 직전 청크의 끝 샘플을 앞에 붙인다


class StreamingVad:
    """Silero VAD를 상태를 이어 가며 돌린다.

    SileroVADModel.__call__은 부를 때마다 상태를 지우므로 쓰지 않고,
    onnx 세션을 직접 부른다. 세션은 Whisper와 같이 써도 되고(run은 스레드 안전),
    상태(h, c, 직전 샘플)는 이 객체가 가진다.
    """

    def __init__(self, session=None):
        if session is None:
            from faster_whisper.vad import get_vad_model

            session = get_vad_model().session
        self._session = session
        self.reset()

    def reset(self) -> None:
        self._h = np.zeros((1, 1, 128), dtype=np.float32)
        self._c = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros(VAD_CONTEXT, dtype=np.float32)
        self._pending = np.zeros(0, dtype=np.float32)
        self._prob = 0.0

    def push(self, frame: np.ndarray) -> float:
        """512 샘플이 모일 때마다 새로 계산하고, 마지막 확률을 돌려준다."""
        self._pending = np.concatenate([self._pending, frame.astype(np.float32)])
        while self._pending.size >= VAD_CHUNK:
            chunk, self._pending = self._pending[:VAD_CHUNK], self._pending[VAD_CHUNK:]
            window = np.concatenate([self._context, chunk])[None, :]
            probs, self._h, self._c = self._session.run(
                None, {"input": window, "h": self._h, "c": self._c}
            )
            self._context = chunk[-VAD_CONTEXT:]
            self._prob = float(np.asarray(probs).reshape(-1)[-1])
        return self._prob


@dataclass(frozen=True)
class SpeechStart:
    seq: int
    frames: list  # 말 앞 여유를 포함한 프레임


@dataclass(frozen=True)
class SpeechFrame:
    seq: int
    frame: np.ndarray


@dataclass(frozen=True)
class SpeechEnd:
    seq: int
    audio: np.ndarray


Event = Union[SpeechStart, SpeechFrame, SpeechEnd]


class Segmenter:
    def __init__(
        self,
        vad: Callable[[np.ndarray], float],
        threshold: Callable[[], float],
        on_quiet: Callable[[float], None] = lambda r: None,
    ):
        self._vad = vad
        self._threshold = threshold
        self._on_quiet = on_quiet
        self._seq = 0
        self._clear()

    def _clear(self) -> None:
        self._lead: deque = deque(maxlen=LEAD_FRAMES)
        self._cand: list = []
        self._open = False
        self._frames: list = []
        self._quiet = 0

    def reset(self) -> None:
        """모으던 말은 버린다. seq는 이어진다."""
        self._clear()

    def push(self, frame: np.ndarray) -> list:
        prob = self._vad(frame)  # 말 밖에서도 불러야 VAD 상태가 이어진다
        if self._open:
            return self._push_open(frame, prob)
        level = rms(frame)
        if prob >= VAD_ON and level >= self._threshold():
            self._cand.append(frame)
            if len(self._cand) < START_FRAMES:
                return []
            return [self._start(list(self._lead) + self._cand)]
        # 후보였다가 이어지지 못한 프레임은 말 앞 여유로 남는다
        self._lead.extend(self._cand)
        self._cand = []
        self._lead.append(frame)
        self._on_quiet(level)
        return []

    def _start(self, frames: list) -> SpeechStart:
        self._seq += 1
        self._open = True
        self._frames = list(frames)
        self._quiet = 0
        self._lead.clear()
        self._cand = []
        return SpeechStart(self._seq, list(frames))

    def _push_open(self, frame: np.ndarray, prob: float) -> list:
        events: list = [SpeechFrame(self._seq, frame)]
        self._frames.append(frame)
        self._quiet = self._quiet + 1 if prob < VAD_OFF else 0
        if self._quiet >= END_FRAMES or len(self._frames) >= MAX_FRAMES:
            split = self._quiet < END_FRAMES
            events.append(SpeechEnd(self._seq, np.concatenate(self._frames)))
            quiet = self._quiet
            self._clear()
            if split:
                # 30초에서 나뉘면 앞 여유 없이 바로 이어진다
                events.append(self._start([]))
                self._quiet = quiet
        return events
