import wave

import numpy as np

from haru_voice import wake as W
from haru_voice.wake import (
    MODEL_MISSING_FIX,
    Rechunker,
    SherpaDetector,
    Spotter,
    WakeGate,
    load_detector,
    save_clip,
)


def test_rechunker_carries_remainder():
    r = Rechunker(1280)
    out = []
    for _ in range(8):  # 480*8 = 3840 = 1280*3
        out += r.push(np.full(480, 0.5, "float32"))
    assert [c.shape for c in out] == [(1280,)] * 3
    assert out[0].dtype == np.int16 and out[0][0] == 16383


def test_rechunker_reset_drops_remainder():
    r = Rechunker(1280)
    r.push(np.zeros(480, "float32"))
    r.reset()
    assert r.push(np.zeros(800, "float32")) == []


def test_gate_threshold_and_cooldown():
    g = WakeGate(0.5, cooldown_s=2.0)
    assert g.check(0.4, 0.0) is False
    assert g.check(0.6, 0.0) is True
    assert g.check(0.9, 1.0) is False  # 쿨다운 중
    assert g.check(0.9, 2.1) is True


def test_gate_set_threshold():
    g = WakeGate(0.5)
    g.set_threshold(0.8)
    assert g.check(0.7, 0.0) is False
    assert g.check(0.8, 0.0) is True


def test_save_clip_writes_wav(tmp_path):
    audio = np.zeros(8000, "float32")  # 0.5초 무음
    path = save_clip(str(tmp_path), audio, 0.876, 0.0)
    assert path.endswith(".wav") and "-0.88" in path
    with wave.open(path, "rb") as w:
        assert w.getframerate() == 16000
        assert w.getnchannels() == 1
        assert w.getsampwidth() == 2
        assert w.getnframes() == 8000


# --- Spotter (sherpa 스트리밍 인식 결과에서 호출어 찾기) ---


class FakeStream:
    def __init__(self):
        self.samples = 0
        self.last = None

    def accept_waveform(self, sr, x):
        self.samples += len(x)
        self.last = x


class FakeRec:
    """feed 한 번마다 정해 둔 (부분 결과, 끝점 여부)를 차례로 돌려준다."""

    def __init__(self, script):
        self.script = list(script)
        self.cur = ("", False)
        self.resets = 0
        self.streams = []

    def create_stream(self):
        self.streams.append(FakeStream())
        return self.streams[-1]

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


def test_split_wake_across_endpoint_fires():
    # "하루" 뒤에 잠깐 쉬어 문장이 끊겨도, 곧 이어지는 "야"와 합쳐 감지한다
    rec = FakeRec([("하루", True), ("야", False)])
    sp = Spotter(rec)
    assert sp.feed(chunk()) == [("text", "하루")]
    assert sp.feed(chunk()) == [("wake", "하루 야")]


def test_split_wake_carries_only_wake_prefix():
    rec = FakeRec([("오늘 하루", True), ("야", False)])
    sp = Spotter(rec)
    sp.feed(chunk())
    assert sp.feed(chunk()) == [("wake", "오늘 하루 야")]


def test_split_wake_expires():
    # 끊긴 뒤 1.5초가 지나서 나온 "야"는 붙이지 않는다
    rec = FakeRec([("하루", True)] + [("", False)] * 15 + [("야", True)])
    sp = Spotter(rec)
    events = [e for _ in range(17) for e in sp.feed(chunk())]
    assert events == [("text", "하루"), ("text", "야")]


def test_no_carry_when_segment_does_not_end_with_wake_prefix():
    rec = FakeRec([("하루 종일", True), ("야", False)])
    sp = Spotter(rec)
    sp.feed(chunk())
    assert sp.feed(chunk()) == []


def test_carry_cleared_after_wake():
    rec = FakeRec([("하루", True), ("야", False), ("", True), ("야", False)])
    sp = Spotter(rec)
    events = [e for _ in range(4) for e in sp.feed(chunk())]
    assert events == [("text", "하루"), ("wake", "하루 야")]


def test_empty_endpoint_is_silent():
    rec = FakeRec([("", True)])
    sp = Spotter(rec)
    assert sp.feed(chunk()) == []
    assert rec.resets == 1


def test_spotter_reset_clears_carry():
    rec = FakeRec([("하루", True), ("야", False)])
    sp = Spotter(rec)
    sp.feed(chunk())
    sp.reset()
    assert len(rec.streams) == 2  # reset은 새 스트림을 만든다
    assert sp.feed(chunk()) == []


# --- SherpaDetector (WakeLoop가 쓰는 감지기) ---


def i16():
    return np.zeros(1280, np.int16)


def test_sherpa_detector_scores():
    det = SherpaDetector(FakeRec([("하", False), ("하루야", False)]))
    assert [det.feed(i16()), det.feed(i16())] == [0.0, 1.0]


def test_sherpa_detector_converts_int16():
    rec = FakeRec([("", False)])
    det = SherpaDetector(rec)
    det.feed(np.full(1280, 16384, np.int16))
    got = rec.streams[-1].last
    assert got.dtype == np.float32 and np.allclose(got, 0.5)


def test_sherpa_detector_reset_drops_carry():
    rec = FakeRec([("하루", True), ("야", False)])
    det = SherpaDetector(rec)
    assert det.feed(i16()) == 0.0
    det.reset()
    assert det.feed(i16()) == 0.0


# --- load_detector (모델 폴더) ---


def _model_files(d, skip=()):
    d.mkdir(exist_ok=True)
    for name in (
        "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
        "decoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
        "joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx",
        "tokens.txt",
    ):
        if not any(s in name for s in skip):
            (d / name).write_bytes(b"x")
    return d


def test_load_detector_missing_dir(tmp_path):
    assert load_detector(str(tmp_path / "none")) == (None, MODEL_MISSING_FIX)
    assert "python -m haru_voice.fetch_model" in MODEL_MISSING_FIX


def test_load_detector_missing_encoder(tmp_path):
    d = _model_files(tmp_path / "m", skip=("encoder",))
    assert load_detector(str(d)) == (None, MODEL_MISSING_FIX)


def test_load_detector_init_error_does_not_raise(tmp_path):
    d = _model_files(tmp_path / "m")
    det, reason = load_detector(str(d))
    assert det is None and reason and reason != MODEL_MISSING_FIX


def test_pick_prefers_chunk16(tmp_path):
    d = _model_files(tmp_path / "m")
    (d / "encoder-epoch-99-avg-1-chunk-32-left-128.int8.onnx").write_bytes(b"x")
    (d / "encoder-epoch-99-avg-1-chunk-08-left-128.int8.onnx").write_bytes(b"x")
    assert "chunk-16" in W._pick(d, "encoder")
