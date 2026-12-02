import numpy as np
import pytest

from haru_voice.train import synth as S


def test_positive_jobs_cover_every_voice_text_and_prosody():
    jobs = S.positive_jobs()
    assert len(jobs) == len(S.VOICES) * len(S.POSITIVE_TEXTS) * len(S.RATES) * len(S.PITCHES)
    assert {j.voice for j in jobs} == set(S.VOICES)
    assert all(j.kind == "positive" for j in jobs)
    assert len({j.name for j in jobs}) == len(jobs)  # 파일 이름이 겹치지 않는다


def test_negative_jobs_use_same_voices_and_all_phrases():
    jobs = S.negative_jobs(np.random.default_rng(0))
    assert {j.voice for j in jobs} == set(S.VOICES)
    assert {j.text for j in jobs} == set(S.NEGATIVE_TEXTS)
    assert all("하루야" not in j.text for j in jobs)
    assert len({j.name for j in jobs}) == len(jobs)
    # 음성이 양성보다 적지 않다(합성 음색 = 호출어로 배우지 않게)
    assert len(jobs) >= len(S.positive_jobs())


def test_negative_jobs_are_deterministic():
    a = S.negative_jobs(np.random.default_rng(0))
    b = S.negative_jobs(np.random.default_rng(0))
    assert [j.name for j in a] == [j.name for j in b]


def test_synthesize_skips_existing_and_writes_new(tmp_path):
    jobs = S.positive_jobs()[:3]
    (tmp_path / "positive").mkdir()
    (tmp_path / "positive" / f"{jobs[0].name}.mp3").write_bytes(b"old")
    calls = []

    def tts(job, path):
        calls.append(job.name)
        path.write_bytes(b"mp3")

    done = S.synthesize(jobs, tmp_path, tts, sleep=lambda s: None)
    assert calls == [jobs[1].name, jobs[2].name]
    assert done == 2
    assert (tmp_path / "positive" / f"{jobs[0].name}.mp3").read_bytes() == b"old"


def test_synthesize_retries_then_gives_up(tmp_path):
    jobs = S.positive_jobs()[:2]
    tries = {}

    def tts(job, path):
        tries[job.name] = tries.get(job.name, 0) + 1
        if job is jobs[0] and tries[job.name] < 2:
            raise ConnectionError("일시 오류")
        if job is jobs[1]:
            raise ConnectionError("계속 실패")
        path.write_bytes(b"mp3")

    done = S.synthesize(jobs, tmp_path, tts, sleep=lambda s: None, retries=3)
    assert done == 1
    assert tries[jobs[0].name] == 2
    assert tries[jobs[1].name] == 3
    assert not (tmp_path / "positive" / f"{jobs[1].name}.mp3").exists()
    assert not list((tmp_path / "positive").glob("*.part"))


@pytest.mark.parametrize(
    "text,ok",
    [("하루야", True), (" 하루야!", True), ("하루야?", True), ("하루 야.", True),
     ("아루야", False), ("하루", False), ("하루야 하루야", False), ("", False)],
)
def test_is_wake_text(text, ok):
    assert S.is_wake_text(text) is ok


def test_filter_positives_moves_rejects(tmp_path):
    d = tmp_path / "positive"
    d.mkdir()
    for n in ("a", "b", "c"):
        (d / f"{n}.mp3").write_bytes(b"x")
    heard = {"a": "하루야", "b": "아루야", "c": "하루야!"}
    kept, rejected = S.filter_positives(tmp_path, lambda p: heard[p.stem])
    assert (kept, rejected) == (2, 1)
    assert sorted(p.stem for p in d.glob("*.mp3")) == ["a", "c"]
    assert [p.stem for p in (tmp_path / "rejected").glob("*.mp3")] == ["b"]
