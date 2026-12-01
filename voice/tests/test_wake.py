import wave

import numpy as np

from haru_voice.wake import Rechunker, WakeGate, load_detector, save_clip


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


def test_load_detector_missing_file(tmp_path):
    det, reason = load_detector(str(tmp_path / "none.onnx"))
    assert det is None and "not found" in reason


def test_load_detector_bad_file_does_not_raise(tmp_path):
    p = tmp_path / "bad.onnx"
    p.write_bytes(b"not an onnx model")
    det, reason = load_detector(str(p))
    assert det is None and reason


def test_save_clip_writes_wav(tmp_path):
    audio = np.zeros(8000, "float32")  # 0.5초 무음
    path = save_clip(str(tmp_path), audio, 0.876, 0.0)
    assert path.endswith(".wav") and "-0.88" in path
    with wave.open(path, "rb") as w:
        assert w.getframerate() == 16000
        assert w.getnchannels() == 1
        assert w.getsampwidth() == 2
        assert w.getnframes() == 8000


def test_load_detector_missing_feature_models_gives_fix_command(tmp_path, monkeypatch):
    from haru_voice import wake as W

    model = tmp_path / "haru_ya.onnx"
    model.write_bytes(b"x")

    def boom(path):
        raise RuntimeError("[ONNXRuntimeError] : 3 : NO_SUCHFILE : Load model from .../melspectrogram.onnx failed")

    monkeypatch.setattr(W, "OwwDetector", boom)
    det, reason = W.load_detector(str(model))
    assert det is None
    assert "openWakeWord 특징 모델이 없어요" in reason
    assert 'u.download_models([])' in reason and r"voice\.venv\Scripts\python" in reason


def test_load_detector_feature_files_missing_detected_by_dir(tmp_path, monkeypatch):
    from haru_voice import wake as W

    model = tmp_path / "haru_ya.onnx"
    model.write_bytes(b"x")
    feat_dir = tmp_path / "oww_models"
    feat_dir.mkdir()
    (feat_dir / "melspectrogram.onnx").write_bytes(b"x")  # embedding_model.onnx만 없음

    def boom(path):
        raise ValueError("something opaque")

    monkeypatch.setattr(W, "OwwDetector", boom)
    monkeypatch.setattr(W, "_feature_models_dir", lambda: str(feat_dir))
    det, reason = W.load_detector(str(model))
    assert det is None and "openWakeWord 특징 모델이 없어요" in reason

    (feat_dir / "embedding_model.onnx").write_bytes(b"x")  # 다 있으면 원래 오류를 그대로
    det, reason = W.load_detector(str(model))
    assert det is None and reason == "ValueError: something opaque"
