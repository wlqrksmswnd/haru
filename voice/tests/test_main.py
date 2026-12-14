import time

import pytest

from haru_voice.__main__ import load_both


def test_load_both_runs_in_parallel():
    def slow_t():
        time.sleep(0.3)
        return "t"

    def slow_w():
        time.sleep(0.3)
        return "w", None

    start = time.monotonic()
    assert load_both(slow_t, slow_w) == ("t", "w", None)
    assert time.monotonic() - start < 0.5


def test_load_both_wake_exception_becomes_reason():
    def bad_w():
        raise RuntimeError("boom")

    assert load_both(lambda: "t", bad_w) == ("t", None, "RuntimeError: boom")


def test_load_both_passes_wake_unavailable_reason():
    assert load_both(lambda: "t", lambda: (None, "no model")) == ("t", None, "no model")


def test_load_both_transcriber_exception_propagates():
    def bad_t():
        raise ValueError("cuda")

    with pytest.raises(ValueError):
        load_both(bad_t, lambda: ("w", None))


# --- 실시간 글 공장, 녹음 파일 시험 모드 ---

import wave as _wave

import numpy as np

from haru_voice.__main__ import partial_factory_for, wav_frames
from haru_voice.partial import PartialReader


class _Rec:
    def create_stream(self):
        return object()


class _Det:
    rec = _Rec()


class _Wake:
    detector = _Det()


def test_partial_factory_needs_the_wake_model_and_can_be_turned_off():
    assert partial_factory_for(None, {}) is None
    f = partial_factory_for(_Wake(), {})
    assert isinstance(f(), PartialReader)
    assert partial_factory_for(_Wake(), {"HARU_VOICE_NO_PARTIAL": "1"}) is None

    class NoRec:
        detector = object()

    assert partial_factory_for(NoRec(), {}) is None


def test_wav_frames_cuts_a_16k_mono_file_into_30ms_frames(tmp_path):
    p = tmp_path / "a.wav"
    samples = (np.arange(16000 * 0.1) % 100).astype("int16")  # 0.1초 = 1600 샘플
    with _wave.open(str(p), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(samples.tobytes())
    frames = wav_frames(str(p))
    assert [len(f) for f in frames] == [480, 480, 480, 480]  # 마지막 조각은 0으로 채움
    assert frames[0].dtype == np.float32
    assert frames[0][1] == np.float32(1 / 32768)


def test_session_factory_builds_a_session_loop_with_the_given_callbacks():
    from haru_voice.__main__ import session_factory_for
    from haru_voice.session import SessionLoop

    loop = session_factory_for(object(), None)(lambda e: None, lambda s, a: None)
    assert isinstance(loop, SessionLoop)


def test_feed_recorder_plays_the_file_when_the_session_takes_the_mic_queue(monkeypatch, tmp_path):
    from haru_voice.__main__ import FeedRecorder

    monkeypatch.setattr(FeedRecorder, "_open", lambda self: setattr(self, "_stream", FeedRecorder._Live()))
    rec = FeedRecorder(str(tmp_path / "x.wav"))
    assert not rec._play.is_set()
    got = rec.open_stream(carry=False)
    assert got == [] and rec._play.is_set()  # 마이크 큐를 쥐면 파일을 한 번 흘린다
    rec.close_stream()
    rec._play.clear()
    assert rec.open_stream(carry=False, guard=lambda: False) is None
    assert not rec._play.is_set()  # 큐를 못 쥐었으면 흘리지 않는다
