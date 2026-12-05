from haru_voice.train.bench_asr import cer, normalize, strip_wake, wake_heard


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


def test_bench_kind():
    from haru_voice.train.bench_asr import bench_kind

    assert bench_kind("하루야 응") == "breath"
    assert bench_kind("1번") == "short"
    assert bench_kind("두 번째") == "short"
    assert bench_kind("크롬 열어줘") == "command"
    assert bench_kind("하루 서버 켜줘") == "command"


def test_latin_wake_word_like_the_app():
    # 힌트에 프로젝트 이름 "Haru"가 있으면 Whisper가 "Haru야"로 쓴다(앱도 호출어로 받음)
    assert wake_heard("Haru야 테스트 돌려줘")
    assert strip_wake("Haru야 빌드해줘") == "빌드해줘"
    assert not wake_heard("Haruka 켜줘")
