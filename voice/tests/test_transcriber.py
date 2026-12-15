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


# --- 환각 걸러내기와 빈 받아쓰기 이유 (3.6단계 ①) ---

from types import SimpleNamespace

from haru_voice.transcriber import HALLUCINATIONS, is_hallucination, keep_segment


def seg(text, no_speech=0.1, logprob=-0.3, ratio=1.2):
    return SimpleNamespace(text=text, no_speech_prob=no_speech, avg_logprob=logprob, compression_ratio=ratio)


class SegModel:
    """hotwords가 있으면 hinted 세그먼트, 없으면 plain 세그먼트를 준다."""

    def __init__(self, hinted, plain=None):
        self.hinted, self.plain, self.calls = hinted, hinted if plain is None else plain, []

    def transcribe(self, audio, **kwargs):
        self.calls.append(kwargs.get("hotwords"))
        return list(self.hinted if kwargs.get("hotwords") else self.plain), None


def test_short_answers_are_not_hallucinations():
    for short in ["응", "네", "아니", "2번", "그래", "취소"]:
        assert not is_hallucination(short), short
    assert is_hallucination("다음 영상에서 만나요.")
    assert is_hallucination("시청해 주셔서 감사합니다!")
    assert is_hallucination("MBC 뉴스 이덕영입니다.")
    assert "응" not in HALLUCINATIONS


def test_keep_segment():
    assert keep_segment(0.1, -0.3, 1.2)
    assert not keep_segment(0.7, -1.2, 1.2)
    assert keep_segment(0.7, -0.5, 1.2)
    assert not keep_segment(0.1, -0.3, 2.6)


def test_transcribe_drops_hallucination(capsys):
    t = Transcriber(SegModel([seg(" 다음 영상에서 만나요.")]), "cuda")
    assert t.transcribe(np.ones(16000, "float32")) == ""
    assert t.last_empty == "hallucination"
    assert "whisper dropped hallucination" in capsys.readouterr().err


def test_transcribe_drops_bad_segments():
    m = SegModel([seg(" 크롬"), seg(" 켜줘", no_speech=0.8, logprob=-1.5)])
    t = Transcriber(m, "cuda")
    assert t.transcribe(np.ones(16000, "float32")) == "크롬"
    assert t.last_empty is None


def test_empty_retries_without_hints():
    m = SegModel([], [seg(" 응")])
    t = Transcriber(m, "cuda")
    assert t.transcribe(np.ones(8000, "float32")) == "응"
    assert m.calls == ["하루야 서버 포트 로그", None]
    assert t.last_empty is None

    m = SegModel([], [seg(" 응")])
    t = Transcriber(m, "cuda")
    assert t.transcribe(np.ones(3200, "float32")) == ""
    assert m.calls == ["하루야 서버 포트 로그"]
    assert t.last_empty == "whisper_empty"


def test_last_empty_clears_when_text_comes_back():
    m = SegModel([seg(" 다음 영상에서 만나요.")])
    t = Transcriber(m, "cuda")
    t.transcribe(np.ones(16000, "float32"))
    m.hinted = m.plain = [seg(" 크롬 켜줘")]
    assert t.transcribe(np.ones(16000, "float32")) == "크롬 켜줘"
    assert t.last_empty is None


def test_log_text_false_keeps_the_dropped_sentence_out_of_the_log(capsys):
    t = Transcriber(SegModel([seg(" 다음 영상에서 만나요.")]), "cuda")
    assert t.transcribe(np.ones(16000, "float32"), log_text=False) == ""
    assert t.last_empty == "hallucination"
    err = capsys.readouterr().err
    assert "whisper dropped hallucination" in err
    assert "영상" not in err and "만나요" not in err
