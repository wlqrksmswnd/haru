from haru_voice.recorder import is_speech_finished


def test_speech_finished_after_silence():
    assert is_speech_finished([0.2] * 10 + [0.001] * 25, threshold=0.01, silence_frames=25) is True
    assert is_speech_finished([0.001] * 40, threshold=0.01, silence_frames=25) is False  # 말이 시작된 적 없음
    assert is_speech_finished([0.2] * 10 + [0.001] * 5, threshold=0.01, silence_frames=25) is False
