import threading
import time

import numpy as np

from haru_voice.partial import PartialPump, PartialReader


def frame():
    return np.zeros(480, "float32")


class FakeRec:
    """결과를 차례로 낸다. "<endpoint>"는 바로 앞 글로 끝점이 된 것."""

    def __init__(self, results):
        self.results = list(results)
        self.last = ""
        self.ready = False
        self.endpoint = False
        self.streams = 0

    def create_stream(self):
        self.streams += 1
        rec = self

        class Stream:  # sherpa처럼 소리는 스트림이 받는다
            def accept_waveform(self, rate, samples):
                rec.ready = True

        return Stream()

    def is_ready(self, s):
        r, self.ready = self.ready, False
        return r

    def decode_stream(self, s):
        item = self.results.pop(0) if self.results else self.last
        self.endpoint = item == "<endpoint>"
        if not self.endpoint:
            self.last = item

    def get_result(self, s):
        return self.last

    def is_endpoint(self, s):
        return self.endpoint

    def reset(self, s):
        self.last = ""


class FakeClock:
    def __init__(self, step):
        self.t = 0.0
        self.step = step

    def __call__(self):
        self.t += self.step
        return self.t


def test_reports_only_changes_and_joins_segments():
    rec = FakeRec(results=["", "하", "하루", "하루", "<endpoint>", "서버", "서버 켜"])
    r = PartialReader(rec, min_interval_s=0.33, now=FakeClock(step=0.4))
    got = [r.feed(frame()) for _ in range(7)]
    assert [g for g in got if g] == ["하", "하루", "하루 서버", "하루 서버 켜"]
    assert rec.streams == 1  # 자기 스트림 하나


def test_rate_limited():
    r = PartialReader(FakeRec(results=["가", "가나", "가나다"]), min_interval_s=1.0, now=FakeClock(step=0.1))
    assert [g for g in (r.feed(frame()) for _ in range(3)) if g] == ["가"]


class SlowReader:
    def __init__(self, delay):
        self.delay = delay
        self.fed = 0

    def feed(self, f):
        time.sleep(self.delay)
        self.fed += 1
        return f"글{self.fed}"

    def close(self):
        pass


def test_pump_never_blocks_and_drops_oldest():
    slow = SlowReader(delay=0.2)
    p = PartialPump(lambda: slow, emit=lambda t: None, max_queue=4)
    t0 = time.monotonic()
    for _ in range(100):
        p.push(frame())
    assert time.monotonic() - t0 < 0.05
    p.stop()
    assert slow.fed <= 6  # 가득 찬 동안 들어온 것은 버렸다


def test_pump_emits_and_never_after_stop():
    got = []
    lock = threading.Lock()

    def emit(t):
        with lock:
            got.append(t)

    p = PartialPump(lambda: SlowReader(delay=0.01), emit=emit)
    for _ in range(3):
        p.push(frame())
    deadline = time.monotonic() + 2
    while len(got) < 3 and time.monotonic() < deadline:
        time.sleep(0.01)
    assert got == ["글1", "글2", "글3"]
    for _ in range(20):
        p.push(frame())
    p.stop()
    n = len(got)
    time.sleep(0.1)
    assert len(got) == n


def test_pump_survives_a_failing_reader():
    class Bad:
        def feed(self, f):
            raise RuntimeError("boom")

        def close(self):
            pass

    p = PartialPump(lambda: Bad(), emit=lambda t: None)
    p.push(frame())
    time.sleep(0.05)
    p.stop()
