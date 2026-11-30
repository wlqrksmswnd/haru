import io
import json

import numpy as np

from haru_voice.server import run_server


class FakeRecorder:
    def __init__(self, audio):
        self.audio = audio

    def record(self):
        return self.audio


class FakeTranscriber:
    def __init__(self, text="", device="cpu", error=None):
        self.text = text
        self.device = device
        self.error = error
        self.calls = 0

    def transcribe(self, audio):
        self.calls += 1
        if self.error and self.calls == 1:
            raise self.error
        return self.text


def run(commands, transcriber):
    stdin = io.StringIO("".join(commands))
    stdout = io.StringIO()
    run_server(stdin, stdout, FakeRecorder(np.ones(16000, "float32")), transcriber)
    return [json.loads(l) for l in stdout.getvalue().splitlines()]


def test_listen_emits_listening_then_transcript():
    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber("서버 켜줘", device="cuda"))
    assert lines == [
        {"type": "ready", "device": "cuda"},
        {"type": "listening"},
        {"type": "transcript", "text": "서버 켜줘"},
    ]


def test_transcriber_exception_becomes_error_line_and_server_continues():
    t = FakeTranscriber("두번째", error=RuntimeError("boom"))
    lines = run(['{"cmd":"listen"}\n', '{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], t)
    assert lines == [
        {"type": "ready", "device": "cpu"},
        {"type": "listening"},
        {"type": "error", "message": "boom"},
        {"type": "listening"},
        {"type": "transcript", "text": "두번째"},
    ]


def test_unknown_cmd_emits_error():
    lines = run(['{"cmd":"dance"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber())
    assert lines == [
        {"type": "ready", "device": "cpu"},
        {"type": "error", "message": "unknown cmd: dance"},
    ]


def test_invalid_json_emits_error_and_continues():
    lines = run(["not json\n", "\n", '{"cmd":"shutdown"}\n'], FakeTranscriber())
    assert lines[0] == {"type": "ready", "device": "cpu"}
    assert lines[1]["type"] == "error"
    assert len(lines) == 2
