import numpy as np

from haru_voice.transcriber import DEFAULT_HINTS, MAX_HINTS, Transcriber, clean_hints


class Seg:
    def __init__(self, text):
        self.text = text


class FakeModel:
    def __init__(self):
        self.kwargs = None

    def transcribe(self, audio, **kwargs):
        self.kwargs = kwargs
        return [Seg(" 서버 켜줘")], None


def run(t: Transcriber, m: FakeModel) -> dict:
    assert t.transcribe(np.ones(1600, "float32")) == "서버 켜줘"
    return m.kwargs


def test_transcribe_uses_options_and_default_hints():
    m = FakeModel()
    kw = run(Transcriber(m, "cuda"), m)
    assert kw == {
        "language": "ko",
        "vad_filter": True,
        "beam_size": 5,
        "without_timestamps": True,
        "hotwords": "하루야 서버 포트 로그",
    }
    assert DEFAULT_HINTS == ["하루야", "서버", "포트", "로그"]


def test_set_hints_replaces_hotwords():
    m = FakeModel()
    t = Transcriber(m, "cuda")
    t.set_hints(["크롬"])
    assert run(t, m)["hotwords"] == "크롬"


def test_empty_hints_send_none():
    m = FakeModel()
    t = Transcriber(m, "cuda")
    t.set_hints([])
    assert run(t, m)["hotwords"] is None


def test_clean_hints():
    assert clean_hints("x") == []
    assert clean_hints(None) == []
    assert clean_hints([" 크롬 ", 3, "", "크롬", "가" * 21]) == ["크롬"]
    assert clean_hints([f"w{i}" for i in range(15)]) == [f"w{i}" for i in range(MAX_HINTS)]
    assert MAX_HINTS == 12
