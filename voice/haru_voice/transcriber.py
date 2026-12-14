import os
import re
import site
import sys
from typing import Optional

import numpy as np


def _add_nvidia_dll_dirs() -> None:
    """pip로 설치한 nvidia-cublas/cudnn의 bin 폴더를 Windows DLL 검색 경로에 추가."""
    if not hasattr(os, "add_dll_directory"):
        return
    for base in site.getsitepackages():
        nvidia = os.path.join(base, "nvidia")
        if not os.path.isdir(nvidia):
            continue
        for pkg in os.listdir(nvidia):
            bin_dir = os.path.join(nvidia, pkg, "bin")
            if os.path.isdir(bin_dir):
                os.add_dll_directory(bin_dir)
                os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")


# 2026-12-04 사용자 녹음 비교: beam 5 + 힌트 + 타임스탬프 끔이 "하루야 + 명령" CER을 10.9% → 4.9%로.
# VAD는 끄지 않는다(끄면 잡음에서 글자가 나오고, 힌트 단어를 지어낸다). prefix도 쓰지 않는다(뒤 명령을 버림).
TRANSCRIBE_OPTIONS = dict(language="ko", vad_filter=True, beam_size=5, without_timestamps=True)
DEFAULT_HINTS = ["하루야", "서버", "포트", "로그"]  # Electron이 hints를 보내기 전까지
MAX_HINTS = 12  # 많을수록 다른 말이 힌트 쪽으로 끌려간다
MAX_HINT_CHARS = 20


def clean_hints(words: object) -> list[str]:
    """hints 명령의 words를 거른다: 문자열만, 앞뒤 공백 제거, 빈 것·긴 것·중복 제외, 앞에서 MAX_HINTS개."""
    if not isinstance(words, list):
        return []
    out: list[str] = []
    for w in words:
        if not isinstance(w, str):
            continue
        w = w.strip()
        if w and len(w) <= MAX_HINT_CHARS and w not in out:
            out.append(w)
    return out[:MAX_HINTS]


# Whisper가 조용한 녹음에서 지어내는 문장(영상 자막에서 배운 것). normalize한 꼴로 둔다.
# 짧은 답(응·네·아니·N번·그래·취소)은 넣지 않는다: 진짜 답을 지우면 확인 카드가 막힌다.
HALLUCINATIONS: frozenset[str] = frozenset(
    {
        "다음영상에서만나요",
        "시청해주셔서감사합니다",
        "구독과좋아요부탁드립니다",
        "구독과좋아요",
        "mbc뉴스이덕영입니다",
        "끝까지시청해주셔서감사합니다",
        "오늘도시청해주셔서감사합니다",
    }
)
EMPTY_RETRY_MIN_SAMPLES = int(0.3 * 16000)  # 이보다 짧은 녹음은 빈 결과를 다시 받아쓰지 않는다


def normalize(text: str) -> str:
    """공백·문장부호를 빼고 소문자로."""
    return re.sub(r"[\W_]+", "", text).lower()


def is_hallucination(text: str) -> bool:
    """정규화한 전체 글이 환각 목록과 같은가."""
    n = normalize(text)
    return bool(n) and n in HALLUCINATIONS


def keep_segment(no_speech_prob: float, avg_logprob: float, compression_ratio: float) -> bool:
    """같은 말이 되풀이되는 세그먼트(압축률 큼)와, 말이 없을 듯한데 자신도 없는 세그먼트를 버린다."""
    if compression_ratio > 2.4:
        return False
    return not (no_speech_prob > 0.6 and avg_logprob < -1.0)


def _keep(s) -> bool:
    # 세그먼트에 값이 없으면(테스트 가짜) 남긴다
    return keep_segment(
        float(getattr(s, "no_speech_prob", 0.0)),
        float(getattr(s, "avg_logprob", 0.0)),
        float(getattr(s, "compression_ratio", 1.0)),
    )


class Transcriber:
    def __init__(self, model, device: str):
        self._model = model
        self.device = device
        self._hints = list(DEFAULT_HINTS)
        # 마지막 transcribe가 빈 글이면 "hallucination"(환각을 버림) 또는 "whisper_empty", 글이 있으면 None
        self.last_empty: Optional[str] = None

    def set_hints(self, words: list[str]) -> None:
        self._hints = list(words)

    def transcribe(self, audio: np.ndarray, use_hints: bool = True, log_text: bool = True) -> str:
        """use_hints=False(받아쓰기): 긴 글에서 힌트 단어가 끌려 들어오지 않게 힌트 없이 받아쓴다.

        log_text=False(계속 듣기): 버린 환각의 글을 로그에 찍지 않는다. 넘긴 말은 글로 남기지 않는다."""
        self.last_empty = None
        if audio.size == 0:
            self.last_empty = "whisper_empty"
            return ""
        hotwords = (" ".join(self._hints) or None) if use_hints else None
        text = self._run(audio, hotwords)
        if hotwords and only_hint_words(text, self._hints):
            # 받아쓰기 비교 ⑤: 짧은 "응"이 힌트 단어("Addictionary")로 끌려간다. 힌트 없이 한 번 더.
            plain = self._run(audio, None)
            if plain:
                text = plain
        elif hotwords and not text and audio.size >= EMPTY_RETRY_MIN_SAMPLES:
            # 힌트가 짧은 답을 밀어내 빈 글이 되기도 한다. 힌트 없이 한 번만 더.
            text = self._run(audio, None)
        if text and is_hallucination(text):
            shown = f": {text}" if log_text else ""
            print(f"[haru_voice] whisper dropped hallucination{shown}", file=sys.stderr, flush=True)
            self.last_empty = "hallucination"
            return ""
        if not text:
            self.last_empty = "whisper_empty"
            # 진단: 녹음은 됐는데 Whisper(VAD 포함)가 아무것도 못 받아씀
            peak = float(np.sqrt(np.mean(audio**2))) if audio.size else 0.0
            print(
                f"[haru_voice] whisper empty ({audio.size / 16000:.1f}s audio, rms {peak:.4f})",
                file=sys.stderr,
                flush=True,
            )
        return text

    def _run(self, audio: np.ndarray, hotwords: str | None) -> str:
        segments, _ = self._model.transcribe(audio, **TRANSCRIBE_OPTIONS, hotwords=hotwords)
        return "".join(s.text for s in segments if _keep(s)).strip()


def only_hint_words(text: str, hints: list[str]) -> bool:
    """받아쓴 낱말이 모두 힌트 단어인가(끝 문장부호 무시, 대소문자 무시). 호출어 하나만은 정상이라 아니다."""
    words = [w.strip(".,!?~…。") for w in text.split()]
    words = [w for w in words if w]
    if not words or words == ["하루야"]:
        return False
    known = {w.casefold() for h in hints for w in h.split()}  # "Path Mix"는 낱말 둘
    return all(w.casefold() in known for w in words)


def load_transcriber(model: str = "large-v3-turbo") -> Transcriber:
    from faster_whisper import WhisperModel

    _add_nvidia_dll_dirs()
    try:
        m = WhisperModel(model, device="cuda", compute_type="int8_float16")
        # 로딩만 성공하고 첫 추론에서 DLL 오류가 나는 경우를 미리 잡는다
        list(m.transcribe(np.zeros(16000, dtype="float32"), beam_size=1)[0])
        return Transcriber(m, "cuda")
    except Exception as e:
        msg = f"{type(e).__name__}: {e}".replace("\n", " ")
        print(f"CUDA unavailable, falling back to CPU: {msg}", file=sys.stderr, flush=True)
        return Transcriber(WhisperModel("small", device="cpu", compute_type="int8"), "cpu")
