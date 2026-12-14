import queue
import threading
import time

import numpy as np
import pytest

from haru_voice.recorder import rms
from haru_voice.segmenter import END_FRAMES, START_FRAMES
from haru_voice.session import SessionLoop, UtteranceQueue

A = np.zeros(480, "float32")


def loud():
    return np.full(480, 0.1, "float32")


def quiet():
    return np.zeros(480, "float32")


def tagged(i):
    f = np.full(480, 0.1, "float32")
    f[0] = 0.1 + i * 1e-6
    return f


class FakeVad:
    def __init__(self):
        self.resets = 0

    def push(self, f):
        return 1.0 if rms(f) > 0.05 else 0.0

    def reset(self):
        self.resets += 1


class FakeRec:
    """프레임은 feed()로 넣는다. 안 넣으면 0.1초 뒤 조용한 프레임(None은 마이크 멈춤을 흉내 낼 때만)."""

    def __init__(self, carried=(), open_fails=0, reopen_fails=0):
        self.q: "queue.Queue" = queue.Queue()
        self.held = False
        self.carried = list(carried)
        self.open_fails = open_fails
        self.reopen_fails = reopen_fails
        self.opens = []
        self.reopens = 0
        self.closes = 0
        self.noise = []

    def feed(self, *frames):
        for f in frames:
            self.q.put(f)

    def open_stream(self, carry):
        self.opens.append(carry)
        if self.open_fails > 0:
            self.open_fails -= 1
            raise OSError("no mic")
        self.held = True
        return self.carried if carry else []

    def next_frame(self):
        if not self.held:
            time.sleep(0.005)
            return None
        try:
            return self.q.get(timeout=0.1)
        except queue.Empty:
            return quiet()  # 실제 마이크는 쉬지 않고 조용한 프레임을 준다

    def close_stream(self):
        self.closes += 1
        self.held = False

    def reopen(self):
        self.reopens += 1
        if self.reopen_fails > 0:
            self.reopen_fails -= 1
            raise OSError("still no mic")

    def note_noise(self, level):
        self.noise.append(level)

    def threshold(self):
        return 0.01


class Harness:
    def __init__(self, rec=None, partial_factory=None, retry_wait=0.0, vad_factory=FakeVad, on_audio=None):
        self.rec = rec or FakeRec()
        self.events = []
        self.audio = []
        self.lock = threading.Lock()

        def emit(obj):
            with self.lock:
                self.events.append(obj)

        def default_audio(seq, a):
            with self.lock:
                self.events.append({"type": "audio", "seq": seq})
                self.audio.append((seq, a))

        self.loop = SessionLoop(
            self.rec, emit, on_audio or default_audio, vad_factory=vad_factory,
            partial_factory=partial_factory, retry_wait=retry_wait,
        )

    def types(self):
        with self.lock:
            return [(e["type"], e.get("seq")) for e in self.events]

    def wait(self, pred, timeout=3.0):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if pred():
                return True
            time.sleep(0.005)
        return False

    def has(self, typ, seq=None):
        return (typ, seq) in self.types()


@pytest.fixture
def make():
    made = []

    def build(**kw):
        h = Harness(**kw)
        made.append(h)
        return h

    yield build
    for h in made:
        h.loop.stop()


def utterance(n_loud=10):
    return [loud()] * n_loud + [quiet()] * END_FRAMES


def test_queue_drops_oldest_after_five():
    q = UtteranceQueue()
    assert [q.put(i, A) for i in range(1, 7)] == [None] * 5 + [1]
    assert q.pop()[0] == 2
    q.clear()
    assert q.pop() is None


def test_carried_sound_is_heard_first(make):
    carried = [loud()] * 12 + [quiet()] * END_FRAMES
    h = make(rec=FakeRec(carried=carried))
    h.loop.start(carry=True)
    assert h.wait(lambda: h.has("speechEnd", 1))
    assert h.rec.opens == [True]


def test_event_order_is_start_end_audio(make):
    h = make()
    h.loop.start(carry=False)
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 1))
    assert h.types() == [("speechStart", 1), ("speechEnd", 1), ("audio", 1)]
    assert all(e.get("source") == "session" for e in h.events if e["type"] != "audio")


def test_speech_end_without_partial_factory_has_empty_text(make):
    h = make()
    h.loop.start(carry=False)
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 1))
    end = next(e for e in h.events if e["type"] == "speechEnd")
    assert end["partial"] == ""


class FakeReader:
    def __init__(self):
        self.n = 0

    def feed(self, frame):
        self.n += 1
        return "안녕" if self.n == 1 else None

    def finish(self):
        return "안녕하세요"

    def close(self):
        pass


def test_partials_and_final_partial_come_from_the_pump(make):
    h = make(partial_factory=FakeReader)
    h.loop.start(carry=False)
    h.rec.feed(*([loud()] * 6))  # 실제 마이크처럼 천천히: 펌프가 읽을 틈을 준다
    assert h.wait(lambda: h.has("partial", 1))
    h.rec.feed(*([loud()] * 4 + [quiet()] * END_FRAMES))
    assert h.wait(lambda: h.has("audio", 1))
    end = next(e for e in h.events if e["type"] == "speechEnd")
    assert end["partial"] == "안녕하세요"
    partials = [e for e in h.events if e["type"] == "partial"]
    assert partials and all(p["seq"] == 1 for p in partials)
    assert h.types().index(("speechStart", 1)) < h.types().index(("partial", 1))
    assert h.types().index(("partial", 1)) < h.types().index(("speechEnd", 1))


def test_stop_discards_open_utterance(make):
    h = make()
    h.loop.start(carry=False)
    h.rec.feed(*([loud()] * 6))
    assert h.wait(lambda: h.has("speechStart", 1))
    h.loop.stop()
    n = len(h.events)
    h.rec.feed(*([quiet()] * END_FRAMES))
    time.sleep(0.1)
    assert len(h.events) == n  # speechEnd도 transcript도 on_audio도 없다
    assert h.loop.active is False
    assert h.rec.held is False  # 마이크 큐를 놓았다
    h.loop.stop()  # 거듭 불러도 안전


def test_stop_without_start_and_repeated_start_are_safe(make):
    h = make()
    h.loop.stop()
    h.loop.start(carry=False)
    h.loop.start(carry=False)
    assert h.rec.opens == [False]
    assert h.loop.active is True


def test_pause_releases_mic_and_resume_takes_it_back(make):
    h = make()
    h.loop.start(carry=True)
    h.loop.pause()
    assert h.rec.held is False and h.loop.active is True
    h.loop.pause()  # 거듭 불러도 안전
    h.loop.resume()
    assert h.rec.held is True
    assert h.rec.opens == [True, False]  # 되찾을 때는 직전 0.5초만
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 1))
    assert not any(e["type"] == "sessionStatus" for e in h.events)


def test_pause_closes_open_utterance_with_dropped_transcript(make):
    h = make(partial_factory=FakeReader)
    h.loop.start(carry=False)
    h.rec.feed(*([loud()] * 6))
    assert h.wait(lambda: h.has("speechStart", 1))
    h.loop.pause()
    closing = [e for e in h.events if e["type"] == "transcript"]
    assert closing == [
        {"type": "transcript", "text": "", "source": "session", "seq": 1, "empty": "dropped"}
    ]
    n = len(h.events)
    time.sleep(0.1)
    assert len(h.events) == n  # 버린 말에 partial이 더 붙지 않는다
    h.loop.resume()
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 2))  # seq는 이어진다


def test_resume_when_not_paused_is_a_noop(make):
    h = make()
    h.loop.resume()
    h.loop.start(carry=False)
    h.loop.resume()
    assert h.rec.opens == [False]


def test_reopens_then_reports_mic_lost(make):
    h = make(rec=FakeRec(reopen_fails=99))
    h.loop.start(carry=False)
    h.rec.feed(None)
    assert h.wait(lambda: not h.loop.active)
    status = [e for e in h.events if e["type"] == "sessionStatus"]
    assert status == [{"type": "sessionStatus", "on": False, "reason": "mic", "source": "session"}]
    assert h.rec.reopens == 5
    assert h.rec.held is False


def test_mic_loss_closes_open_utterance_and_continues_after_reopen(make):
    h = make()
    h.loop.start(carry=False)
    h.rec.feed(*([loud()] * 6))
    assert h.wait(lambda: h.has("speechStart", 1))
    h.rec.feed(None)
    assert h.wait(lambda: h.has("transcript", 1))
    assert h.rec.reopens == 1
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 2))
    assert h.loop.active is True


def test_mic_that_never_opens_retries_then_reports(make):
    h = make(rec=FakeRec(open_fails=99, reopen_fails=0))
    h.loop.start(carry=False)
    assert h.wait(lambda: not h.loop.active)
    assert [e["reason"] for e in h.events if e["type"] == "sessionStatus"] == ["mic"]
    assert h.rec.reopens == 5


def test_mic_that_opens_on_retry_starts_listening(make):
    h = make(rec=FakeRec(open_fails=2))
    h.loop.start(carry=False)
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 1))
    assert h.loop.active is True


def test_vad_factory_failure_ends_with_error(make):
    def boom():
        raise RuntimeError("no model")

    h = make(vad_factory=boom)
    h.loop.start(carry=False)
    assert h.wait(lambda: not h.loop.active)
    assert [(e["on"], e["reason"]) for e in h.events if e["type"] == "sessionStatus"] == [(False, "error")]
    assert h.rec.held is False


def test_unexpected_exception_in_thread_ends_with_error(make):
    class BadVad(FakeVad):
        def push(self, f):
            raise ValueError("bad")

    h = make(vad_factory=BadVad)
    h.loop.start(carry=False)
    h.rec.feed(loud())
    assert h.wait(lambda: not h.loop.active)
    assert [e["reason"] for e in h.events if e["type"] == "sessionStatus"] == ["error"]


def test_stop_does_not_wait_for_retry_wait(make):
    h = make(rec=FakeRec(open_fails=99), retry_wait=30.0)
    h.loop.start(carry=False)
    t = time.monotonic()
    h.loop.stop()
    assert time.monotonic() - t < 2
    assert h.loop.active is False
    assert not any(e["type"] == "sessionStatus" for e in h.events)


def test_pause_while_retrying_releases_quickly_and_resume_works(make):
    rec = FakeRec(open_fails=1)
    h = make(rec=rec, retry_wait=30.0)
    h.loop.start(carry=False)
    t = time.monotonic()
    h.loop.pause()
    assert time.monotonic() - t < 2
    h.loop.resume()  # 열기가 되돌아온다(실패 한 번은 지났다)
    assert rec.held is True


def test_session_can_restart_after_ending_itself(make):
    h = make(rec=FakeRec(reopen_fails=99))
    h.loop.start(carry=False)
    h.rec.feed(None)
    assert h.wait(lambda: not h.loop.active)
    h.rec.reopen_fails = 0
    h.loop.start(carry=False)
    h.rec.feed(*utterance())
    assert h.wait(lambda: h.has("audio", 1))


def test_whisper_thread_is_never_waited_on(make):
    h = make()
    h.loop.start(carry=False)
    frames = utterance(4) * 100
    h.rec.feed(*frames)
    assert h.wait(lambda: h.has("audio", 100), timeout=10)
    assert h.rec.q.qsize() == 0  # 모든 프레임을 읽었다
    assert h.types().count(("speechEnd", None)) == 0
    assert len(h.audio) == 100


def test_slow_on_audio_only_delays_never_loses_frames(make):
    got = []

    def slow(seq, a):
        time.sleep(0.01)
        got.append(seq)

    h = make(on_audio=slow)
    h.loop.start(carry=False)
    h.rec.feed(*(utterance(4) * 10))
    assert h.wait(lambda: len(got) == 10, timeout=10)


def test_noise_between_utterances_is_noted(make):
    h = make()
    h.loop.start(carry=False)
    h.rec.feed(*([quiet()] * 5))
    assert h.wait(lambda: len(h.rec.noise) >= 3)


def test_start_frames_constant_matches_brief():
    assert START_FRAMES == 3 and END_FRAMES == 30
