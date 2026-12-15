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
        self.token = 0

    def feed(self, *frames):
        for f in frames:
            self.q.put(f)

    def open_owned(self, carry, guard=None):
        pre = self.open_stream(carry, guard)
        return None if pre is None else (self.token, pre)

    def open_stream(self, carry, guard=None):
        self.opens.append(carry)
        if self.open_fails > 0:
            self.open_fails -= 1
            raise OSError("no mic")
        if guard is not None and not guard():
            return None
        self.held = True
        self.token += 1
        return self.carried if carry else []

    def next_frame(self, token=None):
        if not self.held or (token is not None and token != self.token):
            time.sleep(0.005)
            return None
        try:
            return self.q.get(timeout=0.1)
        except queue.Empty:
            return quiet()  # 실제 마이크는 쉬지 않고 조용한 프레임을 준다

    def close_stream(self, token=None):
        self.closes += 1
        if token is None or token == self.token:
            self.held = False

    def reopen(self, guard=None):
        self.reopens += 1
        if self.reopen_fails > 0:
            self.reopen_fails -= 1
            raise OSError("still no mic")

    def note_noise(self, level):
        self.noise.append(level)

    def threshold(self):
        return 0.01


class Harness:
    def __init__(self, rec=None, partial_factory=None, retry_wait=0.0, vad_factory=None, on_audio=None,
                 ack_wait=3.0, join_wait=3.0, prev_wait=10.0):
        self.rec = rec or FakeRec()
        self.vads = []

        def default_vad():
            v = FakeVad()
            self.vads.append(v)
            return v

        vad_factory = vad_factory or default_vad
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
            ack_wait=ack_wait, join_wait=join_wait, prev_wait=prev_wait,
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
    assert h.vads[0].resets >= 1  # 말 안 가진 VAD도 말 사이에 새로 시작한다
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


def test_pause_and_resume_after_self_end_do_not_wait(make):
    h = make(rec=FakeRec(reopen_fails=99), ack_wait=5.0)
    h.loop.start(carry=False)
    h.rec.feed(None)
    assert h.wait(lambda: not h.loop.active)
    t = time.monotonic()
    assert h.loop.pause() is True
    h.loop.resume()
    assert time.monotonic() - t < 1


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
    assert h.vads[0].resets == 1  # 다시 열 때 VAD 상태도 비운다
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
    tags = [tagged(i) for i in range(400)]
    frames = []
    for k in range(100):
        frames += tags[k * 4 : k * 4 + 4] + [quiet()] * END_FRAMES
    h.rec.feed(*frames)
    assert h.wait(lambda: h.has("audio", 100), timeout=10)
    assert h.rec.q.qsize() == 0
    assert len(h.audio) == 100
    for k, (seq, a) in enumerate(h.audio):  # 모든 프레임이 순서대로, 하나도 안 빠지고 들어 있다
        assert seq == k + 1 and a.size == (4 + END_FRAMES) * 480
        assert [float(a[i * 480]) for i in range(4)] == [float(t[0]) for t in tags[k * 4 : k * 4 + 4]]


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


# --- 늦게 끝나는 스레드: 진짜 Recorder/MicBuffer와 느리게 열리는 _open ---


class SlowOpenRecorder:
    """첫 _open은 gate가 열릴 때까지 걸린다(이미 시작된 느린 열기). 이후는 바로 연다."""

    def __init__(self):
        from haru_voice.recorder import Recorder

        self.rec = Recorder()
        self.gate = threading.Event()
        self.opens = 0

        class Active:
            active = True

        def _open():
            self.opens += 1
            if self.opens == 1:
                self.gate.wait(10)
            self.rec._stream = Active()

        self.rec._open = _open


def _push_frames(rec, frames):
    for f in frames:
        rec._buffer.push(f)


def test_late_thread_cannot_take_over_the_dictation_queue():
    from haru_voice.recorder import FRAME_SAMPLES

    slow = SlowOpenRecorder()
    rec = slow.rec
    events = []
    loop = SessionLoop(rec, events.append, lambda s, a: None, vad_factory=FakeVad, ack_wait=0.1, join_wait=0.1)
    try:
        loop.start(carry=False)  # 마이크 여는 데 걸려 있다
        assert loop.pause() is False  # 제때 못 놓았다고 알린다

        def feeder():  # record()가 큐를 가지면 말을 넣는다
            while rec._buffer._queue is None:
                time.sleep(0.005)
            _push_frames(rec, [np.full(FRAME_SAMPLES, 0.2, "float32")] * 10)
            late_open_done.wait(5)
            time.sleep(0.15)  # 늦은 스레드가 물러날 틈을 준 뒤에 말을 끝낸다
            _push_frames(rec, [np.zeros(FRAME_SAMPLES, "float32")] * 80)

        late_open_done = threading.Event()
        threading.Thread(target=feeder, daemon=True).start()

        def release_late_open():  # 늦은 스레드는 record() 도중에 열기를 마친다
            slow.gate.set()
            late_open_done.set()

        threading.Timer(0.2, release_late_open).start()
        audio = rec.record(dictation=True)  # 큐를 빼앗기면 "마이크 입력이 멈췄어요"
        assert audio.size > 0
        time.sleep(0.2)
        assert [e for e in events if e["type"] == "sessionStatus"] == []
    finally:
        slow.gate.set()
        loop.stop()


def test_late_thread_cannot_end_the_next_sessions_queue():
    from haru_voice.recorder import FRAME_SAMPLES

    slow = SlowOpenRecorder()
    rec = slow.rec
    events = []
    audio = []
    loop = SessionLoop(
        rec, events.append, lambda s, a: audio.append(s), vad_factory=FakeVad,
        ack_wait=0.1, join_wait=0.1, retry_wait=0.01,
    )
    try:
        loop.start(carry=False)
        loop.stop()  # 시간 안에 못 끝난다
        threading.Timer(0.3, slow.gate.set).start()
        loop.start(carry=False)  # 앞 스레드가 끝날 때까지 마이크를 건드리지 않고 기다린다
        assert slow.opens == 1
        time.sleep(0.5)  # 앞 스레드가 열기를 마치고 물러난 뒤
        for _ in range(3):
            _push_frames(rec, [np.full(FRAME_SAMPLES, 0.2, "float32")] * 10 + [np.zeros(FRAME_SAMPLES, "float32")] * 40)
            time.sleep(0.05)
        end = time.monotonic() + 3
        while not audio and time.monotonic() < end:
            time.sleep(0.01)
        assert audio  # 새 세션이 듣고 있다
        assert loop.active is True
        assert [e for e in events if e["type"] == "sessionStatus"] == []
    finally:
        slow.gate.set()
        loop.stop()


def test_new_start_waits_interruptibly_for_the_previous_thread():
    slow = SlowOpenRecorder()
    loop = SessionLoop(slow.rec, lambda e: None, lambda s, a: None, vad_factory=FakeVad, ack_wait=0.05, join_wait=0.05)
    try:
        loop.start(carry=False)
        loop.stop()
        loop.start(carry=False)
        t = time.monotonic()
        loop.stop()  # 앞 스레드를 기다리는 중에도 먹는다
        assert time.monotonic() - t < 1
    finally:
        slow.gate.set()
        loop.stop()


def test_start_after_self_end_never_gets_a_stale_status(make):
    h = make(rec=FakeRec(reopen_fails=99))
    h.loop.start(carry=False)
    h.rec.feed(None)
    assert h.wait(lambda: not h.loop.active)
    h.rec.reopen_fails = 0
    h.loop.start(carry=False)
    assert [e["on"] for e in h.events if e["type"] == "sessionStatus"] == [False]  # 옛 실행 것 하나뿐
    assert h.loop.active is True


# --- 장치 공유 / pause 확인 / 앞 스레드 기다리는 한계 ---


class FakeSd:
    """열린 스트림 수와 순서를 센다. gate가 닫혀 있으면 첫 InputStream 생성이 거기서 기다린다."""

    def __init__(self, gate=None):
        import types

        self.gate = gate
        self.streams = []
        self.calls = []
        outer = self

        class Stream:
            def __init__(self, callback=None, **kw):
                self.callback = callback
                self.active = False
                self.closed = False
                if outer.gate is not None and not outer.streams:
                    outer.streams.append(self)
                    outer.gate.wait(10)
                else:
                    outer.streams.append(self)

            def start(self):
                self.active = True

            def close(self):
                self.active = False
                self.closed = True

        self.mod = types.SimpleNamespace(
            InputStream=Stream,
            _terminate=lambda: self.calls.append("terminate"),
            _initialize=lambda: self.calls.append("initialize"),
        )

    def live(self):
        return [st for st in self.streams if not st.closed]


def test_timed_out_stop_then_record_shares_one_stream(monkeypatch):
    import sys

    from haru_voice.recorder import FRAME_SAMPLES, Recorder

    gate = threading.Event()
    sd = FakeSd(gate)
    monkeypatch.setitem(sys.modules, "sounddevice", sd.mod)
    rec = Recorder()
    loop = SessionLoop(rec, lambda e: None, lambda s, a: None, vad_factory=FakeVad,
                       ack_wait=0.1, join_wait=0.1, retry_wait=0.01)
    try:
        loop.start(carry=False)  # 첫 스트림을 여는 중(느림)
        assert loop.stop() is False
        out = {}

        def run_record():
            out["audio"] = rec.record(dictation=True)

        t = threading.Thread(target=run_record, daemon=True)
        t.start()  # 장치 락을 기다린다
        time.sleep(0.2)
        gate.set()  # 느린 열기가 끝나면 record()는 그 스트림을 쓴다
        end = time.monotonic() + 3
        while rec._buffer._queue is None and time.monotonic() < end:
            time.sleep(0.005)
        live = sd.live()
        assert len(live) == 1  # 열린 스트림은 하나뿐
        frames = [np.full(FRAME_SAMPLES, 0.2, "float32") + i * 1e-4 for i in range(10)] + [
            np.zeros(FRAME_SAMPLES, "float32")
        ] * 80
        for f in frames:
            live[0].callback(f[:, None], FRAME_SAMPLES, None, None)
        t.join(5)
        audio = out["audio"]
        loud_first = audio[:: FRAME_SAMPLES][:10]
        assert len([x for x in loud_first if x > 0.1]) == 10  # 프레임마다 한 번씩만 들어갔다
        assert audio.size == (10 + 67) * FRAME_SAMPLES  # 말 10프레임 + 끝 무음 67프레임, 중복 없음
    finally:
        gate.set()
        loop.stop()


def test_pause_is_false_while_the_thread_is_stuck_every_time(make):
    slow = SlowOpenRecorder()
    loop = SessionLoop(slow.rec, lambda e: None, lambda s, a: None, vad_factory=FakeVad, ack_wait=0.05, join_wait=0.05)
    try:
        loop.start(carry=False)
        assert loop.pause() is False
        assert loop.pause() is False  # 두 번째도 확인한다
        assert loop.stop() is False
        assert loop.pause() is False  # 멈추려 했지만 아직 안 끝난 스레드
        slow.gate.set()
        assert loop.stop() is True
        assert loop.pause() is True
    finally:
        slow.gate.set()
        loop.stop()


def test_pause_counts_previous_threads_still_alive():
    slow = SlowOpenRecorder()
    loop = SessionLoop(slow.rec, lambda e: None, lambda s, a: None, vad_factory=FakeVad,
                       ack_wait=0.05, join_wait=0.05, prev_wait=30)
    try:
        loop.start(carry=False)
        loop.stop()
        loop.start(carry=False)  # 앞 스레드가 아직 산다
        assert loop.pause() is False
    finally:
        slow.gate.set()
        loop.stop()


def test_waiting_for_a_stuck_previous_thread_gives_up_with_mic_status():
    slow = SlowOpenRecorder()
    events = []
    loop = SessionLoop(slow.rec, events.append, lambda s, a: None, vad_factory=FakeVad,
                       ack_wait=0.05, join_wait=0.05, prev_wait=0.2)
    try:
        loop.start(carry=False)
        loop.stop()
        loop.start(carry=False)
        end = time.monotonic() + 3
        while loop.active and time.monotonic() < end:
            time.sleep(0.01)
        assert loop.active is False
        assert [e["reason"] for e in events if e["type"] == "sessionStatus"] == ["mic"]
    finally:
        slow.gate.set()
        loop.stop()


def test_pause_after_resume_is_false_while_the_thread_is_stuck_reopening():
    gate = threading.Event()

    class StuckAfterFirstOpen(FakeRec):
        def open_owned(self, carry, guard=None):
            if self.opens:  # 두 번째 열기부터 gate가 열릴 때까지 걸린다
                gate.wait(10)
            return super().open_owned(carry, guard)

    rec = StuckAfterFirstOpen()
    loop = SessionLoop(rec, lambda e: None, lambda s, a: None, vad_factory=FakeVad, retry_wait=0.0,
                       ack_wait=0.5, join_wait=0.05)
    try:
        loop.start(carry=False)
        assert loop.pause() is True  # released가 선다
        loop.resume()  # 스레드가 다시 열다가 막힌다
        assert loop.stop() is False
        assert loop.pause() is False  # 앞의 pause가 남긴 released를 믿으면 안 된다
    finally:
        gate.set()
        loop.stop()
