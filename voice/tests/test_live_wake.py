import numpy as np

from haru_voice.train.live_wake import Spotter


class FakeStream:
    def __init__(self):
        self.samples = 0

    def accept_waveform(self, sr, x):
        self.samples += len(x)


class FakeRec:
    """feed 한 번마다 정해 둔 (부분 결과, 끝점 여부)를 차례로 돌려준다."""

    def __init__(self, script):
        self.script = list(script)
        self.cur = ("", False)
        self.resets = 0

    def create_stream(self):
        return FakeStream()

    def is_ready(self, s):
        if self.script and s.samples:
            s.samples = 0
            return True
        return False

    def decode_stream(self, s):
        self.cur = self.script.pop(0)

    def get_result(self, s):
        return self.cur[0]

    def is_endpoint(self, s):
        return self.cur[1]

    def reset(self, s):
        self.resets += 1
        self.cur = ("", False)


def chunk():
    return np.zeros(1600, np.float32)


def test_fires_on_partial_and_resets():
    rec = FakeRec([("하", False), ("하루", False), ("하루야", False), ("", False)])
    sp = Spotter(rec)
    events = [sp.feed(chunk()) for _ in range(4)]
    assert events[2] == [("wake", "하루야")]
    assert sum(len(e) for e in events) == 1
    assert rec.resets == 1


def test_wake_with_spaces_and_command_counts():
    rec = FakeRec([("하루 야 서버", False)])
    assert Spotter(rec).feed(chunk()) == [("wake", "하루 야 서버")]


def test_endpoint_without_wake_reports_text():
    rec = FakeRec([("하루", False), ("하루 종일", True)])
    sp = Spotter(rec)
    assert sp.feed(chunk()) == []
    assert sp.feed(chunk()) == [("text", "하루 종일")]
    assert rec.resets == 1


def test_empty_endpoint_is_silent():
    rec = FakeRec([("", True)])
    sp = Spotter(rec)
    assert sp.feed(chunk()) == []
    assert rec.resets == 1
