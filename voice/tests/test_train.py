import numpy as np
import pytest

from haru_voice.train.phrases import NEGATIVE_PHRASES
from haru_voice.train.record import next_index
from haru_voice.train.train import augment_positive, evaluate, sliding_windows


def test_evaluate_counts_false_wakes_with_cooldown():
    neg = np.zeros(45000)  # 45000 * 0.08초 = 1시간
    neg[[100, 105, 2000]] = 0.9  # 100과 105는 0.4초 차이 -> 쿨다운으로 1회
    pos = np.array([0.9, 0.8, 0.2, 0.6])
    rep = evaluate(pos, neg, step_s=0.08, thresholds=[0.5, 0.7])
    assert rep.false_per_hour[0.5] == pytest.approx(2.0)
    assert rep.recall[0.5] == 0.75 and rep.recall[0.7] == 0.5


def test_augment_keeps_length_and_range():
    rng = np.random.default_rng(0)
    clip = (rng.standard_normal(32000) * 0.9).astype(np.float32)
    ambient = (rng.standard_normal(160000) * 0.3).astype(np.float32)
    for _ in range(20):
        out = augment_positive(clip, ambient, rng)
        assert out.shape == (32000,) and out.dtype == np.float32
        assert np.abs(out).max() <= 1.0


def test_augment_handles_long_clip_and_empty_ambient():
    rng = np.random.default_rng(1)
    long_clip = np.full(48000, 0.2, dtype=np.float32)
    out = augment_positive(long_clip, np.zeros(0, dtype=np.float32), rng)
    assert out.shape == (32000,) and np.abs(out).max() <= 1.0


def test_sliding_windows_shape():
    x = np.zeros(32000 + 1280 * 3, dtype=np.float32)
    w = sliding_windows(x, window=32000, step=1280)
    assert w.shape == (4, 32000)
    assert sliding_windows(np.zeros(100, np.float32), 32000, 1280).shape == (0, 32000)


def test_next_index_continues_numbering(tmp_path):
    assert next_index(str(tmp_path)) == 1
    (tmp_path / "001.wav").write_bytes(b"")
    (tmp_path / "007.wav").write_bytes(b"")
    (tmp_path / "memo.txt").write_bytes(b"")
    assert next_index(str(tmp_path)) == 8


def test_negative_phrases_cover_requirements():
    assert len(NEGATIVE_PHRASES) >= 40
    assert len(set(NEGATIVE_PHRASES)) == len(NEGATIVE_PHRASES)
    for p in ["오늘 하루 어땠어", "하루 종일 코딩했어", "하루", "하루요", "서버 켜줘"]:
        assert p in NEGATIVE_PHRASES
