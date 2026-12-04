"""녹음 모으기 (개발용, HARU_VOICE_CLIPS가 있을 때만).

받아쓴 녹음마다 16kHz mono 16-bit wav와 index.jsonl 한 줄을 남긴다. 받아쓰기 설정을 비교하는
재료(train/bench_asr)로 쓴다. 목소리 파일이므로 PC 밖으로 보내지 않는다. 저장이 실패해도
예외를 내지 않는다(받아쓰기는 그대로 나가야 한다).
"""
import json
import os
import sys
import time
import wave
from typing import Optional

import numpy as np

SAMPLE_RATE = 16000


class ClipSaver:
    def __init__(self, dir: str):
        self.dir = dir

    def save(self, audio: np.ndarray, text: str, source: str, now: float) -> Optional[str]:
        try:
            os.makedirs(self.dir, exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(now)) + f"-{int(now * 1000) % 1000:03d}"
            name = f"{stamp}-{source}.wav"
            path = os.path.join(self.dir, name)
            pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype(np.int16)
            with wave.open(path, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(SAMPLE_RATE)
                w.writeframes(pcm.tobytes())
            row = {"file": name, "text": text, "source": source, "seconds": round(audio.size / SAMPLE_RATE, 2), "at": now}
            with open(os.path.join(self.dir, "index.jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            return path
        except Exception as e:
            print(f"[haru_voice] clip save failed: {e}", file=sys.stderr, flush=True)
            return None
