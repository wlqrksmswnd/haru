import numpy as np
import pytest

from haru_voice.train.phrases import NEGATIVE_PHRASES
from haru_voice.train.record import next_index
from haru_voice.train.train import augment_positive, evaluate, sliding_windows
from haru_voice.train.train import speech_region as real_speech_region


@pytest.fixture(autouse=True)
def _whole_clip_is_speech_region(monkeypatch):
    """합성 소리(사인파·상수)는 Silero가 말로 보지 않으므로, 테스트에서는 녹음 전체를 말소리 구간으로 둔다."""
    from haru_voice.train import train as T

    monkeypatch.setattr(T, "speech_region", lambda c: (0, len(c)))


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


def test_augment_aligns_speech_end_not_file_end():
    rng = np.random.default_rng(3)
    clip = np.zeros(32000, dtype=np.float32)
    clip[8000:14400] = 0.5  # 0.5~0.9초 말소리, 이후 무음
    for _ in range(10):
        out = augment_positive(clip, np.zeros(0, dtype=np.float32), rng)
        last = int(np.nonzero(np.abs(out) > 1e-6)[0].max()) + 1
        gap = (32000 - last) / 16000
        assert 0.1 - 0.01 <= gap <= 0.4 + 0.01


def test_speech_end_none_for_silence():
    from haru_voice.train.train import speech_end

    assert speech_end(np.zeros(32000, dtype=np.float32)) is None


def test_run_with_empty_data_returns_1(tmp_path, monkeypatch):
    from haru_voice.train import train as T

    monkeypatch.setattr(T, "DATA_DIR", tmp_path)
    assert T.run(str(tmp_path / "m.onnx")) == 1


def test_run_with_bad_wav_returns_1(tmp_path, monkeypatch):
    import wave

    from haru_voice.train import train as T

    for k in ("positive", "negative", "ambient"):
        (tmp_path / k).mkdir()
        with wave.open(str(tmp_path / k / "001.wav"), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(44100)
            w.writeframes(b"\0\0" * 200)
    monkeypatch.setattr(T, "DATA_DIR", tmp_path)
    assert T.run(str(tmp_path / "m.onnx")) == 1


def test_split_items_disjoint():
    from haru_voice.train.train import _split_items

    items = list(range(20))
    tr, te = _split_items(items, np.random.default_rng(0))
    assert not set(tr) & set(te) and sorted(tr + te) == items and len(te) == 4


def test_wav_round_trip_and_rejects_bad_format(tmp_path):
    import wave

    from haru_voice.train.record import write_wav
    from haru_voice.train.train import read_wav

    x = np.linspace(-0.9, 0.9, 1000).astype(np.float32)
    p = str(tmp_path / "a.wav")
    write_wav(p, x)
    assert np.allclose(read_wav(p), x, atol=1e-3)
    for ch, sr in [(2, 16000), (1, 44100)]:
        q = str(tmp_path / f"b{ch}{sr}.wav")
        with wave.open(q, "wb") as w:
            w.setnchannels(ch)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(b"\0\0" * 100)
        with pytest.raises(ValueError):
            read_wav(q)


# --- 한숨 양성("하루야, 명령"), 녹음 문장, ambient 조각 ---


def test_positive_prompts_are_wake_word_only():
    from haru_voice.train.phrases import COMMAND_PHRASES, POSITIVE_PROMPTS

    assert POSITIVE_PROMPTS and all(p == "하루야" for p in POSITIVE_PROMPTS)
    assert set(COMMAND_PHRASES) <= set(NEGATIVE_PHRASES)
    assert "서버 켜줘" in COMMAND_PHRASES and "하루 종일 코딩했어" not in COMMAND_PHRASES


def test_one_breath_keeps_wake_end_near_window_end_with_command_tail():
    from haru_voice.train.train import augment_one_breath

    rng = np.random.default_rng(5)
    clip = np.zeros(32000, dtype=np.float32)
    clip[8000:17600] = 0.3  # "하루야" (양수), 이후 무음
    command = np.zeros(48000, dtype=np.float32)
    command[4800:40000] = -0.3  # 0.3초 무음 뒤 명령 (음수)
    for _ in range(20):
        out = augment_one_breath(clip, command, np.zeros(0, dtype=np.float32), rng)
        assert out.shape == (32000,) and out.dtype == np.float32
        wake_end = int(np.nonzero(out > 1e-6)[0].max()) + 1
        gap = (32000 - wake_end) / 16000
        assert 0.1 - 0.01 <= gap <= 0.4 + 0.01
        tail = out[wake_end:]
        assert np.sqrt(np.mean(tail**2)) >= 0.01  # 꼬리는 명령 소리로 채워져 있다
        assert (out[-480:] < -1e-6).all()  # 창 끝까지 명령이 이어진다


def test_one_breath_count_is_fixed_fraction():
    from haru_voice.train.train import ONE_BREATH_FRACTION, one_breath_count

    assert ONE_BREATH_FRACTION == pytest.approx(0.3)
    assert one_breath_count(1000, n_commands=5) == 300
    assert one_breath_count(1000, n_commands=0) == 0


def test_ambient_pieces_split_across_files_without_overlap():
    from haru_voice.train.train import AMBIENT_PIECE, _ambient_pieces

    files = [np.full(60 * 16000, i, dtype=np.float32) for i in range(3)]  # 1분 파일 3개
    pieces = _ambient_pieces(files)
    assert len(pieces) == 6 and all(len(p) == AMBIENT_PIECE for p in pieces)
    assert [float(p[0]) for p in pieces] == [0, 0, 1, 1, 2, 2]  # 한 조각이 두 파일에 걸치지 않는다


def test_record_ambient_saves_each_minute_and_keeps_them_on_ctrl_c(tmp_path, capsys):
    from haru_voice.train import record as R

    calls = []

    def fake_record(seconds):
        calls.append(seconds)
        if len(calls) == 3:
            raise KeyboardInterrupt
        return np.zeros(int(seconds * 16000), dtype=np.float32)

    saved = R.run_ambient(5, dir=str(tmp_path), record=fake_record, ask=lambda _: "")
    assert saved == 2 and calls == [60, 60, 60]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["001.wav", "002.wav"]
    assert "2분" in capsys.readouterr().out


def test_record_negative_puts_commands_in_command_dir(tmp_path):
    from haru_voice.train import record as R
    from haru_voice.train.phrases import COMMAND_PHRASES, NON_COMMAND_PHRASES

    R.run_negative(data_dir=tmp_path, record=lambda s: np.zeros(160, dtype=np.float32), ask=lambda _: "")
    assert len(list((tmp_path / "negative").iterdir())) == len(NON_COMMAND_PHRASES)
    assert len(list((tmp_path / "command").iterdir())) == len(COMMAND_PHRASES)


def test_record_negative_only_overwrites_that_phrase_file(tmp_path):
    from haru_voice.train import record as R
    from haru_voice.train.phrases import NEGATIVE_PHRASES

    R.run_negative(data_dir=tmp_path, record=lambda s: np.zeros(1600, dtype=np.float32), ask=lambda _: "")
    before = {p: p.stat().st_size for p in tmp_path.rglob("*.wav")}
    target = R.phrase_path(tmp_path, 39)
    asked = []
    R.run_negative(data_dir=tmp_path, record=lambda s: np.zeros(3200, dtype=np.float32),
                   ask=asked.append, only=[39])
    after = {p: p.stat().st_size for p in tmp_path.rglob("*.wav")}
    assert set(after) == set(before)  # 새 파일 없이 덮어쓰기만
    assert [p for p in after if after[p] != before[p]] == [target]
    assert len(asked) == 1 and NEGATIVE_PHRASES[38] in asked[0]


def test_phrase_path_numbers_within_each_folder(tmp_path):
    from haru_voice.train import record as R
    from haru_voice.train.phrases import COMMAND_PHRASES, NEGATIVE_PHRASES

    first_cmd = next(i for i, p in enumerate(NEGATIVE_PHRASES, 1) if p in COMMAND_PHRASES)
    first_neg = next(i for i, p in enumerate(NEGATIVE_PHRASES, 1) if p not in COMMAND_PHRASES)
    assert R.phrase_path(tmp_path, first_cmd) == tmp_path / "command" / "001.wav"
    assert R.phrase_path(tmp_path, first_neg) == tmp_path / "negative" / "001.wav"
    import pytest
    with pytest.raises(ValueError):
        R.phrase_path(tmp_path, len(NEGATIVE_PHRASES) + 1)


def test_record_positive_only_overwrites_numbered_files(tmp_path):
    from haru_voice.train import record as R

    pos = tmp_path / "positive"
    pos.mkdir()
    for n in (1, 36, 57):
        R.write_wav(str(pos / f"{n:03d}.wav"), np.zeros(160, dtype=np.float32))
    asked = []
    R.run_positive(0, data_dir=tmp_path, record=lambda s: np.zeros(3200, dtype=np.float32),
                   ask=asked.append, only=[36, 57])
    sizes = {p.name: p.stat().st_size for p in pos.iterdir()}
    assert sorted(sizes) == ["001.wav", "036.wav", "057.wav"]
    assert sizes["036.wav"] > sizes["001.wav"] and sizes["057.wav"] > sizes["001.wav"]
    assert len(asked) == 2 and "하루야" in asked[0]


def test_record_only_rejected_for_ambient():
    import pytest
    from haru_voice.train import record as R

    with pytest.raises(SystemExit):
        R.main(["ambient", "--only", "3"])


def _tone(n, amp):
    return (amp * np.sqrt(2) * np.sin(np.arange(n) * 0.3)).astype(np.float32)  # RMS가 amp인 소리


def test_speech_end_ignores_click_after_pause():
    from haru_voice.train.train import speech_end, speech_start

    clip = np.zeros(32000, dtype=np.float32)
    clip[8160:14400] = _tone(6240, 0.1)  # 0.51~0.9초 말소리
    clip[25440:25920] = _tone(480, 0.05)  # 1.59초 키보드 딸깍 (말보다 작고 0.6초 뒤)
    assert abs(speech_end(clip) - 14400) <= 480
    assert abs(speech_start(clip) - 8160) <= 480


def test_speech_end_finds_quiet_speech_but_not_room_noise():
    from haru_voice.train.train import speech_end

    rng = np.random.default_rng(0)
    room = (rng.standard_normal(32000) * 0.001).astype(np.float32)
    assert speech_end(room) is None
    quiet = room.copy()
    quiet[8160:14400] += _tone(6240, 0.007)  # 속삭임 수준
    assert abs(speech_end(quiet) - 14400) <= 480


def test_speech_end_keeps_short_gap_inside_word():
    from haru_voice.train.train import speech_end

    clip = np.zeros(32000, dtype=np.float32)
    clip[8160:11040] = _tone(2880, 0.1)  # "하루"
    clip[13440:16320] = _tone(2880, 0.1)  # 0.15초 쉬고 "야"
    assert abs(speech_end(clip) - 16320) <= 480


def test_speech_span_ignores_loud_noise_outside_vad_region(monkeypatch):
    from haru_voice.train import train as T

    clip = np.zeros(32000, dtype=np.float32)
    clip[8160:14400] = _tone(6240, 0.05)  # 말소리
    clip[24000:24960] = _tone(960, 0.2)  # 말보다 큰 쿵 소리 (Silero가 말로 보지 않음)
    monkeypatch.setattr(T, "speech_region", lambda c: (8160, 14400))
    assert abs(T.speech_end(clip) - 14400) <= 480
    monkeypatch.setattr(T, "speech_region", lambda c: None)
    assert T.speech_end(clip) is None


def test_speech_region_finds_nothing_in_silence():
    assert real_speech_region(np.zeros(32000, dtype=np.float32)) is None


def test_public_negatives_samples_rows_or_none(tmp_path):
    from haru_voice.train import train as T

    assert T.public_negatives(tmp_path, 10, np.random.default_rng(0)) is None
    np.save(tmp_path / "acav_slice.npy", np.arange(50 * 16 * 96, dtype=np.float16).reshape(50, 16, 96))
    x = T.public_negatives(tmp_path, 10, np.random.default_rng(0))
    assert x.shape == (10, 16, 96) and x.dtype == np.float32
    assert len({float(r[0, 0]) for r in x}) == 10  # 겹치지 않는 행
    assert T.public_negatives(tmp_path, 999, np.random.default_rng(0)).shape == (50, 16, 96)


def test_public_validation_windows_slide_over_frames(tmp_path):
    from haru_voice.train import train as T

    assert T.public_validation_windows(tmp_path) is None
    frames = np.arange(20 * 96, dtype=np.float32).reshape(20, 96)
    np.save(tmp_path / "validation_set_features.npy", frames)
    w = T.public_validation_windows(tmp_path)
    assert w.shape == (5, 16, 96)
    assert np.array_equal(w[2], frames[2:18])


def test_train_weights_favor_negatives():
    from haru_voice.train.train import NEG_WEIGHT, train_weights

    y = np.array([1, 1, 0, 0, 0])
    w = train_weights(y)
    assert np.all(w[y == 1] == 1.0)
    assert np.all(w[y == 0] == NEG_WEIGHT) and NEG_WEIGHT > 1


# --- 시험용 녹음 세트 (bench) ---


def test_bench_phrases_kinds():
    from haru_voice.train.bench_asr import bench_kind
    from haru_voice.train.phrases import BENCH_PHRASES

    assert len(BENCH_PHRASES) == 63
    assert len(set(BENCH_PHRASES)) == 63
    kinds = [bench_kind(p) for p in BENCH_PHRASES]
    assert (kinds.count("short"), kinds.count("command"), kinds.count("breath")) == (14, 29, 20)


def test_run_bench_saves_numbered_files(tmp_path):
    from haru_voice.train import record as R

    R.run_bench(data_dir=tmp_path, record=lambda s: np.zeros(1600, dtype=np.float32), ask=lambda _: "")
    names = sorted(p.name for p in (tmp_path / "bench").iterdir())
    assert names[0] == "001.wav" and names[-1] == "063.wav" and len(names) == 63
    before = {p.name: p.stat().st_size for p in (tmp_path / "bench").iterdir()}
    asked = []
    R.run_bench(data_dir=tmp_path, record=lambda s: np.zeros(3200, dtype=np.float32), ask=asked.append, only=[5])
    after = {p.name: p.stat().st_size for p in (tmp_path / "bench").iterdir()}
    assert [n for n in after if after[n] != before[n]] == ["005.wav"]
    assert len(asked) == 1


def test_run_bench_rejects_bad_number(tmp_path):
    from haru_voice.train import record as R

    with pytest.raises(ValueError):
        R.run_bench(data_dir=tmp_path, record=lambda s: np.zeros(1600, dtype=np.float32), ask=lambda _: "", only=[64])
