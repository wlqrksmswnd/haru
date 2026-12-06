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


class HintModel:
    """With hotwords it hears a hint word; without, `plain`."""

    def __init__(self, hinted, plain):
        self.hinted, self.plain, self.calls = hinted, plain, []

    def transcribe(self, audio, **kwargs):
        self.calls.append(kwargs.get("hotwords"))
        return [Seg(self.hinted if kwargs.get("hotwords") else self.plain)], None


def hinted(m):
    t = Transcriber(m, "cuda")
    t.set_hints(["하루야", "Addictionary", "크롬"])
    return t.transcribe(np.ones(1600, "float32"))


def test_only_hint_words_retries_without_hints():
    m = HintModel(" Addictionary.", " 응")
    assert hinted(m) == "응"
    assert m.calls == ["하루야 Addictionary 크롬", None]


def test_empty_retry_keeps_the_hinted_text():
    m = HintModel(" Addictionary", "")
    assert hinted(m) == "Addictionary"
    assert len(m.calls) == 2


def test_other_words_transcribe_once():
    m = HintModel(" 크롬 켜줘", "x")
    assert hinted(m) == "크롬 켜줘"
    assert len(m.calls) == 1


def test_wake_word_alone_is_normal():
    m = HintModel(" 하루야", "x")
    assert hinted(m) == "하루야"
    assert len(m.calls) == 1


def test_hint_with_a_space_counts_word_by_word():
    # the app sends "Path Mix" as one hint
    m = HintModel(" Addictionary Path Mix", " 응")
    t = Transcriber(m, "cuda")
    t.set_hints(["하루야", "Path Mix", "Addictionary"])
    assert t.transcribe(np.ones(1600, "float32")) == "응"
    assert len(m.calls) == 2
