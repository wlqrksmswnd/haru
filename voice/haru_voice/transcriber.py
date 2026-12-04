import os
import site
import sys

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


class Transcriber:
    def __init__(self, model, device: str):
        self._model = model
        self.device = device

    def transcribe(self, audio: np.ndarray) -> str:
        if audio.size == 0:
            return ""
        segments, _ = self._model.transcribe(audio, language="ko", vad_filter=True, beam_size=1)
        text = "".join(s.text for s in segments).strip()
        if not text:
            # 진단: 녹음은 됐는데 Whisper(VAD 포함)가 아무것도 못 받아씀
            peak = float(np.sqrt(np.mean(audio**2))) if audio.size else 0.0
            print(
                f"[haru_voice] whisper empty ({audio.size / 16000:.1f}s audio, rms {peak:.4f})",
                file=sys.stderr,
                flush=True,
            )
        return text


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
