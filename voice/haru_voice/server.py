"""JSON Lines 서버: stdin 명령을 읽고 stdout으로 이벤트를 한 줄씩 내보낸다."""
import json
from typing import Protocol, TextIO

import numpy as np


class Recorder(Protocol):
    def record(self) -> np.ndarray: ...


class Transcriber(Protocol):
    device: str

    def transcribe(self, audio: np.ndarray) -> str: ...


def _emit(stdout: TextIO, obj: dict) -> None:
    stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    stdout.flush()


def run_server(stdin: TextIO, stdout: TextIO, recorder: Recorder, transcriber: Transcriber) -> None:
    _emit(stdout, {"type": "ready", "device": transcriber.device})
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line).get("cmd")
        except (json.JSONDecodeError, AttributeError):
            _emit(stdout, {"type": "error", "message": f"invalid json: {line}"})
            continue
        if cmd == "shutdown":
            return
        if cmd == "listen":
            _emit(stdout, {"type": "listening"})
            try:
                text = transcriber.transcribe(recorder.record())
            except Exception as e:  # 서버는 계속 살아 있어야 한다
                _emit(stdout, {"type": "error", "message": str(e)})
                continue
            _emit(stdout, {"type": "transcript", "text": text})
        else:
            _emit(stdout, {"type": "error", "message": f"unknown cmd: {cmd}"})
