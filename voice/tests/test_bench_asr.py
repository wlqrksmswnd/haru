from haru_voice.train.bench_asr import cer, normalize, wake_heard


def test_cer_identical_is_zero():
    assert cer("서버 켜줘", "서버 켜줘") == 0


def test_cer_ignores_spaces_and_punctuation():
    assert normalize("서버 켜줘.") == "서버켜줘"
    assert cer("서버 켜줘.", "서버켜줘") == 0


def test_cer_counts_substitutions():
    assert cer("그럼 열어줘", "크롬 열어줘") == 2 / 5


def test_cer_accepts_korean_number():
    assert cer("삼천 번 포트 꺼줘", "3000번 포트 꺼줘") == 0
    assert cer("3,000번 포트 꺼줘", "3000번 포트 꺼줘") == 0


def test_cer_empty_hypothesis_is_one():
    assert cer("", "응") == 1


def test_wake_heard():
    assert wake_heard("바로야 서버")
    assert wake_heard("하루야, 서버 켜줘")
    assert not wake_heard("서버 켜줘")


def test_cer_accepts_vs_code_spellings():
    assert cer("VS Code 로 열어줘", "VS 코드로 열어줘") == 0
