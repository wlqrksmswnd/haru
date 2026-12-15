import numpy as np

from haru_voice.recorder import rms
from haru_voice.segmenter import (
    END_FRAMES,
    LEAD_FRAMES,
    START_FRAMES,
    Segmenter,
    SpeechEnd,
    SpeechFrame,
    SpeechStart,
    StreamingVad,
)


def loud():
    return np.full(480, 0.1, "float32")


def quiet():
    return np.zeros(480, "float32")


def fake_vad(f):
    return 1.0 if rms(f) > 0.05 else 0.0


def run(frames, vad=fake_vad, on_quiet=lambda r: None, seg=None):
    seg = seg or Segmenter(vad, lambda: 0.01, on_quiet)
    out = []
    for f in frames:
        out += seg.push(f)
    return out


def ends(ev):
    return [e.seq for e in ev if isinstance(e, SpeechEnd)]


def starts(ev):
    return [e.seq for e in ev if isinstance(e, SpeechStart)]


def test_three_frames_start_and_thirty_quiet_frames_end():
    ev = run([quiet()] * 20 + [loud()] * 10 + [quiet()] * 30)
    assert [type(e) for e in ev if not isinstance(e, SpeechFrame)] == [SpeechStart, SpeechEnd]
    assert ev[0].seq == 1 and len(ev[0].frames) == LEAD_FRAMES + START_FRAMES
    assert END_FRAMES == 30


def test_two_loud_frames_are_not_speech():
    assert run([loud()] * 2 + [quiet()] * 40) == []


def test_pause_under_900ms_keeps_one_utterance():
    assert ends(run([loud()] * 5 + [quiet()] * 29 + [loud()] * 5 + [quiet()] * 30)) == [1]


def test_next_utterance_gets_next_seq():
    assert ends(run(([loud()] * 5 + [quiet()] * 30) * 2)) == [1, 2]


def test_splits_at_30s():
    ev = run([loud()] * 2500)
    assert ends(ev) == [1, 2] and all(e.audio.size == 1000 * 480 for e in ev if isinstance(e, SpeechEnd))
    assert starts(ev) == [1, 2, 3]  # 나뉜 뒤에는 앞 여유 없이 바로 이어진다


def test_loud_noise_that_is_not_voice_is_ignored():
    assert run([loud()] * 50, vad=lambda f: 0.1) == []


def test_voice_like_but_below_level_is_ignored():
    assert run([np.full(480, 0.005, "float32")] * 50, vad=lambda f: 1.0) == []


def test_quiet_frames_between_utterances_report_noise():  # on_quiet는 말하는 동안 불리지 않는다
    levels = []
    run([quiet()] * 5 + [loud()] * 5, on_quiet=levels.append)
    assert len(levels) == 5


def test_reset_drops_open_utterance_and_keeps_counting():
    seg = Segmenter(fake_vad, lambda: 0.01)
    first = run([loud()] * 5, seg=seg)
    assert starts(first) == [1]
    seg.reset()
    assert ends(run([loud()] * 5 + [quiet()] * 30, seg=seg)) == [2]


def test_broken_candidates_stay_in_the_lead():
    # 후보 2개가 끊긴 뒤에도 그 프레임은 앞 여유에 남는다
    marked = [np.full(480, 0.1 + 0.001 * i, "float32") for i in range(2)]
    ev = run([quiet()] * 3 + marked + [quiet()] + [loud()] * 3)
    start = ev[0]
    assert isinstance(start, SpeechStart)
    assert len(start.frames) == 3 + 2 + 1 + START_FRAMES
    assert np.array_equal(start.frames[3], marked[0])


def test_end_audio_includes_lead_and_trailing_silence():
    ev = run([quiet()] * 4 + [loud()] * 5 + [quiet()] * 30)
    end = [e for e in ev if isinstance(e, SpeechEnd)][0]
    assert end.audio.size == (4 + 5 + 30) * 480


def test_threshold_is_read_only_while_idle():
    calls = []

    def thr():
        calls.append(1)
        return 0.01

    seg = Segmenter(fake_vad, thr)
    run([loud()] * 3, seg=seg)
    n = len(calls)
    run([loud()] * 10, seg=seg)
    assert len(calls) == n


class FakeSession:
    def __init__(self):
        self.calls = []

    def run(self, _outputs, feeds):
        self.calls.append({k: np.array(v, copy=True) for k, v in feeds.items()})
        n = len(self.calls)
        return [np.array([0.1 * n], "float32"), np.full((1, 1, 128), n, "float32"), np.full((1, 1, 128), -n, "float32")]


def test_streaming_vad_keeps_state_between_calls():
    sess = FakeSession()
    vad = StreamingVad(sess)
    f1 = np.arange(480, dtype="float32")
    f2 = np.arange(480, 960, dtype="float32")
    assert vad.push(f1) == 0.0  # 512 샘플이 모이기 전에는 계산하지 않는다
    assert sess.calls == []
    p = vad.push(f2)  # 960 샘플: 청크 하나
    assert len(sess.calls) == 1 and abs(p - 0.1) < 1e-6
    first = sess.calls[0]
    assert first["input"].shape == (1, 576)
    assert np.all(first["input"][0, :64] == 0) and np.array_equal(first["input"][0, 64:], np.arange(512))
    assert np.all(first["h"] == 0) and np.all(first["c"] == 0)
    vad.push(np.zeros(480, "float32"))  # 남은 448 + 480 = 928 → 청크 하나 더
    second = sess.calls[1]
    assert np.array_equal(second["input"][0, :64], np.arange(448, 512))  # 직전 64샘플
    assert np.all(second["h"] == 1) and np.all(second["c"] == -1)  # 앞 호출의 출력
    vad.reset()
    assert vad.push(f1) == 0.0
