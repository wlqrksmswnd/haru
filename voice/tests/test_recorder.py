import numpy as np
import pytest

from haru_voice.recorder import (
    FRAME_SAMPLES,
    HOTKEY_PREROLL_FRAMES,
    WAKE_PREROLL_FRAMES,
    MicBuffer,
    collect,
    is_speech_finished,
)


def test_speech_finished_after_silence():
    assert is_speech_finished([0.2] * 10 + [0.001] * 25, threshold=0.01, silence_frames=25) is True
    assert is_speech_finished([0.001] * 40, threshold=0.01, silence_frames=25) is False  # 말이 시작된 적 없음
    assert is_speech_finished([0.2] * 10 + [0.001] * 5, threshold=0.01, silence_frames=25) is False


def frame(level: float) -> np.ndarray:
    return np.full(FRAME_SAMPLES, level, dtype="float32")


def feeder(frames):
    it = iter(frames)
    return lambda: next(it, None)


def test_mic_buffer_keeps_only_recent_preroll_then_queues_while_listening():
    buf = MicBuffer(preroll_frames=3)
    for i in range(5):
        buf.push(frame(i))
    pre = buf.begin()
    assert [f[0] for f in pre] == [2, 3, 4]  # 가장 최근 3개
    buf.push(frame(9))
    assert buf.next(timeout=0.1)[0] == 9
    assert buf.next(timeout=0.01) is None  # 아직 아무것도 없음
    buf.end()
    buf.push(frame(7))  # 듣기 끝난 뒤에는 다시 preroll로
    assert [f[0] for f in buf.begin()] == [7]


def test_begin_returns_last_n_preroll_frames():
    b = MicBuffer(preroll_frames=50)
    for i in range(60):
        b.push(np.full(480, i, "float32"))
    assert [f[0] for f in b.begin(16)] == list(range(44, 60))


def test_default_buffer_keeps_wake_preroll():
    b = MicBuffer()
    for i in range(60):
        b.push(np.full(480, i, "float32"))
    assert [f[0] for f in b.begin(WAKE_PREROLL_FRAMES)] == list(range(10, 60))
    assert HOTKEY_PREROLL_FRAMES == 16 and WAKE_PREROLL_FRAMES == 50


def test_sink_gets_frames_only_while_not_listening():
    b = MicBuffer(preroll_frames=5)
    got = []
    b.set_wake_sink(lambda f: got.append(f[0]))
    b.push(frame(1))
    b.begin(5)
    b.push(frame(2))  # 듣는 중 → sink로 안 감
    b.end()
    b.push(frame(3))
    b.set_wake_sink(None)
    b.push(frame(4))
    assert got == [1, 3]


def test_collect_includes_preroll_in_audio():
    pre = [frame(0.3), frame(0.3)]  # 단축키 직후 이미 말하는 중
    live = [frame(0.3)] * 5 + [frame(0.0)] * 25
    audio = collect(pre, feeder(live))
    assert audio.size == (2 + 30) * FRAME_SAMPLES
    assert audio.dtype == np.float32
    assert audio[0] == pytest.approx(0.3)


def test_collect_ignores_preroll_noise_when_deciding_speech_started():
    # 직전 소리에 단축키 딸깍 소리만 있고 이후로 조용 → 말 없음 (빈 배열)
    pre = [frame(0.5)]
    live = [frame(0.0)] * 200
    assert collect(pre, feeder(live)).size == 0


def test_collect_stalled_mic_raises():
    with pytest.raises(RuntimeError):
        collect([], feeder([frame(0.0)] * 3))
