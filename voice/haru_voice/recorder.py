import numpy as np

SAMPLE_RATE = 16000
FRAME_SAMPLES = SAMPLE_RATE * 30 // 1000  # 30ms
THRESHOLD = 0.01
SILENCE_FRAMES = 25  # 약 0.75초
MAX_SECONDS = 10
START_TIMEOUT_SECONDS = 3


def is_speech_finished(rms_history: list[float], threshold: float, silence_frames: int) -> bool:
    """말이 한 번이라도 시작된 뒤 마지막 silence_frames 프레임이 모두 조용하면 True."""
    if len(rms_history) < silence_frames:
        return False
    if not any(r >= threshold for r in rms_history):
        return False
    return all(r < threshold for r in rms_history[-silence_frames:])


class Recorder:
    def record(self) -> np.ndarray:
        import sounddevice as sd

        frames: list[np.ndarray] = []
        rms_history: list[float] = []
        max_frames = MAX_SECONDS * 1000 // 30
        start_timeout_frames = START_TIMEOUT_SECONDS * 1000 // 30
        with sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype="float32", blocksize=FRAME_SAMPLES) as stream:
            while len(frames) < max_frames:
                data, _ = stream.read(FRAME_SAMPLES)
                frame = data[:, 0].copy()
                frames.append(frame)
                rms_history.append(float(np.sqrt(np.mean(frame**2))))
                if is_speech_finished(rms_history, THRESHOLD, SILENCE_FRAMES):
                    break
                if len(frames) >= start_timeout_frames and not any(r >= THRESHOLD for r in rms_history):
                    return np.zeros(0, dtype="float32")
        return np.concatenate(frames)
