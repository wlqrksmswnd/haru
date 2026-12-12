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


# --- 녹음 끝에서 마지막 글 (3.6단계 ①) ---


class FinishRec(FakeRec):
    """input_finished() 뒤에야 마지막 글을 낸다."""

    def __init__(self, results, final):
        super().__init__(results)
        self.final = final
        self.finished = False

    def create_stream(self):
        s = super().create_stream()
        rec = self

        def input_finished():
            rec.finished = True
            rec.ready = True

        s.input_finished = input_finished
        return s

    def decode_stream(self, s):
        if self.finished:
            self.endpoint = False
            self.last = self.final
            return
        super().decode_stream(s)


def test_reader_finish_flushes_tail():
    rec = FinishRec(results=["크롬"], final="크롬 켜줘")
    r = PartialReader(rec, min_interval_s=0.0, now=FakeClock(step=0.4))
    assert r.feed(frame()) == "크롬"
    assert r.finish() == "크롬 켜줘"


def test_reader_finish_keeps_done_segments_and_ignores_interval():
    rec = FinishRec(results=["하루야", "<endpoint>", "크롬"], final="크롬 켜")
    r = PartialReader(rec, min_interval_s=100.0, now=FakeClock(step=0.1))
    for _ in range(3):
        r.feed(frame())
    assert r.finish() == "하루야 크롬 켜"


class RecordingReader:
    def __init__(self, final="끝 글", fail=False, texts=None):
        self.fed = 0
        self.final = final
        self.fail = fail
        self.texts = list(texts or [])

    def feed(self, f):
        self.fed += 1
        return self.texts.pop(0) if self.texts else None

    def finish(self):
        if self.fail:
            raise RuntimeError("boom")
        return self.final

    def close(self):
        pass


def test_pump_finish_drains_queue():
    reader = RecordingReader(final="크롬 켜줘")
    got = []
    gate = threading.Event()
    made = threading.Event()

    def factory():
        made.set()
        gate.wait(2)  # 프레임이 큐에 쌓이도록 늦게 시작
        return reader

    p = PartialPump(factory, emit=got.append)
    assert made.wait(2)
    for _ in range(5):
        p.push(frame())
    gate.set()
    assert p.finish() == "크롬 켜줘"
    assert reader.fed == 5
    p.push(frame())  # finish 뒤에는 받지 않는다
    time.sleep(0.05)
    assert reader.fed == 5
    assert got == []


def test_pump_finish_falls_back_on_error():
    got = []
    reader = RecordingReader(fail=True, texts=["크롬"])
    p = PartialPump(lambda: reader, emit=got.append)
    p.push(frame())
    deadline = time.monotonic() + 2
    while not got and time.monotonic() < deadline:
        time.sleep(0.01)
    assert got == ["크롬"]
    assert p.finish() == "크롬"


def test_pump_finish_times_out_with_last_reported():
    class Stuck(RecordingReader):
        def finish(self):
            time.sleep(1)
            return "늦은 글"

    p = PartialPump(lambda: Stuck(), emit=lambda t: None)
    t0 = time.monotonic()
    assert p.finish(timeout=0.1) == ""
    assert time.monotonic() - t0 < 0.5
