import numpy as np
import pytest

from haru_voice.recorder import (
    FRAME_MS,
    FRAME_SAMPLES,
    SILENCE_FRAMES,
    START_TIMEOUT_SECONDS,
    HOTKEY_PREROLL_FRAMES,
    PREROLL_FRAMES,
    WAKE_PREROLL_FRAMES,
    WAKE_MIN_VOICED_FRAMES,
    MicBuffer,
    collect,
    is_speech_finished,
    trim_wake_preroll,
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
    assert [f[0] for f in b.begin(WAKE_PREROLL_FRAMES)] == list(range(60))  # 60개 모두 남아 있다
    b.end()
    for i in range(80):
        b.push(np.full(480, i, "float32"))
    assert [f[0] for f in b.begin(WAKE_PREROLL_FRAMES)] == list(range(80 - WAKE_PREROLL_FRAMES, 80))
    assert HOTKEY_PREROLL_FRAMES == 16 and WAKE_PREROLL_FRAMES == 67  # 약 2초


def test_begin_with_fewer_frames_than_requested_returns_all():
    b = MicBuffer(preroll_frames=67)
    for i in range(10):
        b.push(np.full(480, i, "float32"))
    assert [f[0] for f in b.begin(16)] == list(range(10))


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


# --- 호출어 녹음: 직전 소리 다듬기, 말 시작 판단 ---


def levels(frames):
    return [round(float(f[0]), 3) for f in frames]


def test_trim_wake_preroll_drops_earlier_unrelated_speech():
    # 앞 문장 10프레임 → 무음 10프레임(300ms) → 무음 7 → "하루야" 20프레임 → 발동 직전 무음 3
    frames = [frame(0.2)] * 10 + [frame(0.0)] * 17 + [frame(0.3)] * 20 + [frame(0.0)] * 3
    out = trim_wake_preroll(frames)
    assert levels(out) == [0.0] * 7 + [0.3] * 20 + [0.0] * 3  # "하루야" + 앞 0.2초만


def test_trim_wake_preroll_keeps_run_with_short_gaps():
    # "하 루 야" 사이 무음 5프레임(150ms) 이하는 한 덩어리로 본다
    word = [frame(0.3)] * 6 + [frame(0.0)] * 5 + [frame(0.3)] * 6 + [frame(0.0)] * 3 + [frame(0.3)] * 6
    frames = [frame(0.001)] * 30 + word
    out = trim_wake_preroll(frames)
    assert len(out) == 7 + len(word)
    assert levels(out[7:]) == levels(word)


def test_trim_wake_preroll_keeps_everything_when_too_short_to_trim():
    frames = [frame(0.0)] * 3 + [frame(0.3)] * 20
    assert len(trim_wake_preroll(frames)) == 23  # 앞쪽 0.2초를 채울 만큼도 없으면 있는 만큼


def test_trim_wake_preroll_all_silent_is_kept():
    frames = [frame(0.001)] * 67
    assert len(trim_wake_preroll(frames)) == 67
    assert trim_wake_preroll([]) == []


def test_wake_collect_ignores_single_click_before_paused_command():
    # 발동 직후 숨소리·딸깍 1프레임 → 1초 쉼 → 명령 10프레임 → 무음
    live = [frame(0.5)] + [frame(0.0)] * 33 + [frame(0.3)] * 10 + [frame(0.0)] * 25
    audio = collect([], feeder(live), min_voiced_frames=WAKE_MIN_VOICED_FRAMES)
    assert audio.size == len(live) * FRAME_SAMPLES  # 명령까지 들어 있다
    assert WAKE_MIN_VOICED_FRAMES == 3


def test_hotkey_collect_still_starts_on_single_loud_frame():
    live = [frame(0.5)] + [frame(0.0)] * 33 + [frame(0.3)] * 10 + [frame(0.0)] * 25
    audio = collect([], feeder(live))
    assert audio.size == 26 * FRAME_SAMPLES  # 단축키는 예전 그대로: 1프레임 + 무음 25프레임에서 끝


def test_wake_collect_only_clicks_returns_audio_on_timeout():
    # 짧은 소리만 반복(말 시작 아님) → 3초를 다 채우고, 호출어 녹음은 그래도 소리를 돌려준다
    live = ([frame(0.5)] + [frame(0.0)] * 4) * 40
    audio = collect([], feeder(live), min_voiced_frames=WAKE_MIN_VOICED_FRAMES, keep_on_timeout=True)
    assert audio.size == (START_TIMEOUT_SECONDS * 1000 // FRAME_MS) * FRAME_SAMPLES


def test_wake_collect_timeout_returns_audio():
    # "하루야 응"을 한숨에: "응"은 직전 소리에 있고 깨어난 뒤에는 조용
    pre = [frame(0.3)] * 10
    live = [frame(0.0)] * 100
    audio = collect(pre, feeder(live), 3, keep_on_timeout=True)
    assert audio.size == (10 + START_TIMEOUT_SECONDS * 1000 // FRAME_MS) * FRAME_SAMPLES


def test_wake_collect_starts_on_three_frame_answer():
    # 깨어난 뒤 짧은 "응"(4프레임) → 말 시작, 무음 SILENCE_FRAMES에서 끝
    live = [frame(0.0)] * 5 + [frame(0.3)] * 4 + [frame(0.0)] * 30
    audio = collect([], feeder(live), WAKE_MIN_VOICED_FRAMES, keep_on_timeout=True)
    assert audio.size == (5 + 4 + SILENCE_FRAMES) * FRAME_SAMPLES


def test_hotkey_collect_timeout_still_empty():
    assert collect([], feeder([frame(0.0)] * 200)).size == 0


def test_recorder_wake_record_trims_preroll_and_needs_voiced_run(monkeypatch):
    from haru_voice import recorder as R

    rec = R.Recorder()

    class Active:
        active = True

    rec._stream = Active()
    for f in [frame(0.2)] * 10 + [frame(0.0)] * 17 + [frame(0.3)] * 20 + [frame(0.0)] * 3:
        rec._buffer.push(f)
    live = [frame(0.5)] + [frame(0.0)] * 33 + [frame(0.3)] * 10 + [frame(0.0)] * 25
    it = iter(live)
    monkeypatch.setattr(rec._buffer, "next", lambda timeout: next(it, None))
    calls = []
    real_collect = R.collect

    def spy(pre, nxt, min_voiced_frames=1, keep_on_timeout=False, start_timeout=R.START_TIMEOUT_SECONDS):
        calls.append((min_voiced_frames, keep_on_timeout))
        return real_collect(pre, nxt, min_voiced_frames, keep_on_timeout, start_timeout)

    monkeypatch.setattr(R, "collect", spy)
    audio = rec.record(preroll_frames=R.WAKE_PREROLL_FRAMES, wake=True)
    assert calls == [(3, True)]
    assert audio.size == (30 + len(live)) * FRAME_SAMPLES
    assert audio[0] == pytest.approx(0.0) and audio[7 * FRAME_SAMPLES] == pytest.approx(0.3)


def test_recorder_hotkey_record_keeps_preroll_untrimmed(monkeypatch):
    from haru_voice import recorder as R

    rec = R.Recorder()

    class Active:
        active = True

    rec._stream = Active()
    for f in [frame(0.2)] * 20:
        rec._buffer.push(f)
    live = [frame(0.3)] * 5 + [frame(0.0)] * 25
    it = iter(live)
    monkeypatch.setattr(rec._buffer, "next", lambda timeout: next(it, None))
    audio = rec.record()
    assert audio.size == (R.HOTKEY_PREROLL_FRAMES + 30) * FRAME_SAMPLES


def test_followup_collect_waits_longer_for_speech_start():
    from haru_voice.recorder import FOLLOWUP_START_SECONDS

    # 카드를 읽고 4초 뒤에 "응"(4프레임): 단축키(3초)라면 버려졌을 말
    quiet = 4000 // FRAME_MS
    live = [frame(0.0)] * quiet + [frame(0.3)] * 4 + [frame(0.0)] * 30
    audio = collect([], feeder(live), WAKE_MIN_VOICED_FRAMES, start_timeout=FOLLOWUP_START_SECONDS)
    assert audio.size == (quiet + 4 + SILENCE_FRAMES) * FRAME_SAMPLES
    assert FOLLOWUP_START_SECONDS > START_TIMEOUT_SECONDS


def test_followup_collect_silence_is_empty():
    from haru_voice.recorder import FOLLOWUP_START_SECONDS

    live = [frame(0.0)] * (FOLLOWUP_START_SECONDS * 1000 // FRAME_MS + 10)
    assert collect([], feeder(live), WAKE_MIN_VOICED_FRAMES, start_timeout=FOLLOWUP_START_SECONDS).size == 0


def test_recorder_followup_record_needs_voiced_run_and_waits_longer(monkeypatch):
    from haru_voice import recorder as R

    rec = R.Recorder()

    class Active:
        active = True

    rec._stream = Active()
    for f in [frame(0.2)] * 20:
        rec._buffer.push(f)
    it = iter([frame(0.3)] * 5 + [frame(0.0)] * 25)
    monkeypatch.setattr(rec._buffer, "next", lambda timeout: next(it, None))
    calls = []
    real_collect = R.collect

    def spy(pre, nxt, min_voiced_frames=1, keep_on_timeout=False, start_timeout=R.START_TIMEOUT_SECONDS):
        calls.append((len(pre), min_voiced_frames, keep_on_timeout, start_timeout))
        return real_collect(pre, nxt, min_voiced_frames, keep_on_timeout, start_timeout)

    monkeypatch.setattr(R, "collect", spy)
    rec.record(followup=True)
    assert calls == [(R.HOTKEY_PREROLL_FRAMES, 3, False, R.FOLLOWUP_START_SECONDS)]


def test_collect_calls_on_frame_for_preroll_and_every_live_frame():
    pre = [frame(0.3), frame(0.3)]
    live = [frame(0.3)] * 5 + [frame(0.0)] * 25
    seen = []
    collect(pre, feeder(live), on_frame=lambda f: seen.append(f[0]))
    assert len(seen) == 2 + 30


def test_collect_keeps_recording_when_on_frame_fails():
    def boom(f):
        raise RuntimeError("partial failed")

    live = [frame(0.3)] * 5 + [frame(0.0)] * 25
    audio = collect([], feeder(live), on_frame=boom)
    assert audio.size == 30 * FRAME_SAMPLES


def test_dictation_collect_keeps_listening_through_a_long_pause_and_ends_after_two_seconds():
    from haru_voice.recorder import DICTATION_SILENCE_FRAMES

    pause = 1500 // FRAME_MS  # 1.5초 쉼은 끝이 아니다
    live = [frame(0.3)] * 5 + [frame(0.0)] * pause + [frame(0.3)] * 5 + [frame(0.0)] * (DICTATION_SILENCE_FRAMES + 10)
    audio = collect([], feeder(live), WAKE_MIN_VOICED_FRAMES, silence_frames=DICTATION_SILENCE_FRAMES, max_seconds=60)
    assert audio.size == (5 + pause + 5 + DICTATION_SILENCE_FRAMES) * FRAME_SAMPLES
    assert DICTATION_SILENCE_FRAMES * FRAME_MS >= 2000 - FRAME_MS


def test_dictation_collect_stops_at_sixty_seconds():
    from haru_voice.recorder import DICTATION_MAX_SECONDS

    live = [frame(0.3)] * (65 * 1000 // FRAME_MS)
    audio = collect([], feeder(live), WAKE_MIN_VOICED_FRAMES, silence_frames=67, max_seconds=DICTATION_MAX_SECONDS)
    assert audio.size == DICTATION_MAX_SECONDS * 1000 // FRAME_MS * FRAME_SAMPLES


def test_recorder_dictation_record_uses_long_settings(monkeypatch):
    from haru_voice import recorder as R

    rec = R.Recorder()

    class Active:
        active = True

    rec._stream = Active()
    for f in [frame(0.2)] * 20:
        rec._buffer.push(f)
    monkeypatch.setattr(rec._buffer, "next", lambda timeout: None)
    calls = []

    def spy(pre, nxt, min_voiced_frames=1, keep_on_timeout=False, start_timeout=0, **kw):
        calls.append((min_voiced_frames, keep_on_timeout, start_timeout, kw))
        return np.zeros(0, dtype="float32")

    monkeypatch.setattr(R, "collect", spy)
    rec.record(dictation=True)
    assert calls == [
        (3, False, R.FOLLOWUP_START_SECONDS, {"silence_frames": R.DICTATION_SILENCE_FRAMES, "max_seconds": R.DICTATION_MAX_SECONDS})
    ]


# --- 마이크 잡음에 맞춘 말 시작 기준 (3.6단계 ①) ---

from haru_voice.recorder import THRESHOLD, speech_threshold


def test_speech_threshold():
    assert speech_threshold(None) == THRESHOLD == 0.01
    assert speech_threshold(0.002) == pytest.approx(0.006)
    assert speech_threshold(0.0005) == pytest.approx(0.004)
    assert speech_threshold(0.05) == pytest.approx(0.02)  # 잡음이 커도 기준은 0.02까지


def test_noise_floor_needs_frames():
    buf = MicBuffer()
    for _ in range(99):
        buf.push(frame(0.002))
    assert buf.noise_floor() is None
    buf.push(frame(0.002))
    assert buf.noise_floor() == pytest.approx(0.002)


def test_noise_floor_ignores_recording():
    buf = MicBuffer()
    for _ in range(100):
        buf.push(frame(0.002))
    buf.begin()
    for _ in range(300):
        buf.push(frame(0.5))
    buf.end()
    assert buf.noise_floor() == pytest.approx(0.002)


def test_noise_floor_is_low_percentile_of_recent_frames():
    buf = MicBuffer()
    for _ in range(300):
        buf.push(frame(0.5))  # 오래된 큰 소리는 밀려난다
    for i in range(300):
        buf.push(frame(0.001 if i % 2 else 0.003))
    assert buf.noise_floor() == pytest.approx(0.001)


def test_collect_uses_threshold():
    sound = [frame(0.007)] * 20 + [frame(0.0)] * 100
    audio = collect([], feeder(sound), threshold=0.006)
    assert audio.size == 45 * FRAME_SAMPLES  # 0.006이면 말로 시작하고 0.75초 무음으로 끝
    assert collect([], feeder(sound)).size == 0  # 기본값(0.01)이면 3초 뒤 빈 배열


def test_collect_no_start_log_shows_threshold(capsys):
    collect([], feeder([frame(0.0)] * 100), threshold=0.006)
    assert "threshold 0.0060" in capsys.readouterr().err


def test_recorder_record_uses_noise_floor_threshold(monkeypatch):
    from haru_voice import recorder as R

    rec = R.Recorder()

    class Active:
        active = True

    rec._stream = Active()
    for _ in range(150):
        rec._buffer.push(frame(0.002))
    monkeypatch.setattr(rec._buffer, "next", lambda timeout: frame(0.0))
    seen = []

    def spy(pre, nxt, *a, **kw):
        seen.append(kw.get("threshold"))
        return np.zeros(0, "float32")

    monkeypatch.setattr(R, "collect", spy)
    rec.record()
    assert seen == [pytest.approx(0.006)]


def _active_recorder():
    from haru_voice.recorder import Recorder

    class Active:
        active = True

    rec = Recorder()
    rec._stream = Active()
    return rec


def test_open_stream_carry_returns_everything_since_last_recording():
    rec = _active_recorder()
    for i in range(60):
        rec._buffer.push(frame(i))
    assert [f[0] for f in rec.open_stream(carry=True)] == list(range(60))


def test_open_stream_without_carry_returns_half_a_second():
    rec = _active_recorder()
    for i in range(60):
        rec._buffer.push(frame(i))
    got = rec.open_stream(carry=False)
    assert [f[0] for f in got] == list(range(60 - PREROLL_FRAMES, 60))


def test_open_stream_opens_the_mic_when_it_is_closed(monkeypatch):
    from haru_voice.recorder import Recorder

    rec = Recorder()
    opened = []
    monkeypatch.setattr(rec, "_open", lambda: opened.append(1))
    rec.open_stream(carry=True)
    assert opened == [1]


def test_next_frame_and_close_stream():
    rec = _active_recorder()
    rec.open_stream(carry=False)
    rec._buffer.push(frame(3))
    assert rec.next_frame()[0] == 3
    rec.close_stream()
    assert rec.next_frame() is None  # 큐를 놓았다


def test_stale_token_cannot_read_or_end_the_current_queue():
    rec = _active_recorder()
    old, _ = rec.open_owned(carry=False)
    rec.close_stream(old)
    new, _ = rec.open_owned(carry=False)  # 다른 쪽(받아쓰기 녹음 등)이 가져갔다
    assert new != old
    rec._buffer.push(frame(5))
    assert rec.next_frame(old) is None  # 옛 주인은 읽지 못하고
    rec.close_stream(old)  # 놓지도 못한다
    assert rec.next_frame(new)[0] == 5
    rec.close_stream(new)
    assert rec.next_frame() is None


def test_open_stream_guard_false_does_not_take_the_queue():
    rec = _active_recorder()
    assert rec.open_stream(carry=False, guard=lambda: False) is None
    assert rec._buffer._queue is None


def test_reopen_reinitialises_portaudio_before_opening(monkeypatch):
    import sys
    import types

    from haru_voice.recorder import Recorder

    calls = []

    class Stream:
        active = True

        def __init__(self, **kw):
            calls.append("open")

        def start(self):
            calls.append("start")

        def close(self):
            calls.append("close")

    sd = types.SimpleNamespace(
        InputStream=Stream,
        _terminate=lambda: calls.append("terminate"),
        _initialize=lambda: calls.append("initialize"),
    )
    monkeypatch.setitem(sys.modules, "sounddevice", sd)
    rec = Recorder()
    rec._stream = Stream()
    calls.clear()
    rec.reopen()
    assert calls == ["close", "terminate", "initialize", "open", "start"]


def test_note_noise_moves_the_floor():
    rec = _active_recorder()
    assert rec.threshold() == THRESHOLD  # 모르면 고정 기준
    for _ in range(300):
        rec.note_noise(0.005)
    assert rec.threshold() == pytest.approx(0.015)


def test_reopen_tries_initialize_even_when_terminate_fails(monkeypatch):
    import sys
    import types

    from haru_voice.recorder import Recorder

    calls = []

    def bad_terminate():
        calls.append("terminate")
        raise OSError("x")

    class Stream:
        active = True

        def __init__(self, **kw):
            pass

        def start(self):
            calls.append("start")

        def close(self):
            pass

    sd = types.SimpleNamespace(
        InputStream=Stream, _terminate=bad_terminate, _initialize=lambda: calls.append("initialize")
    )
    monkeypatch.setitem(sys.modules, "sounddevice", sd)
    assert Recorder().reopen() is True
    assert calls == ["terminate", "initialize", "start"]


def test_reopen_with_a_refusing_guard_touches_nothing(monkeypatch):
    import sys
    import types

    from haru_voice.recorder import Recorder

    calls = []
    sd = types.SimpleNamespace(
        InputStream=lambda **kw: calls.append("open"),
        _terminate=lambda: calls.append("terminate"),
        _initialize=lambda: calls.append("initialize"),
    )
    monkeypatch.setitem(sys.modules, "sounddevice", sd)
    assert Recorder().reopen(guard=lambda: False) is False
    assert calls == []
