import json
import wave

import numpy as np

from haru_voice.clips import ClipSaver


def test_clip_saver_writes_wav_and_index(tmp_path):
    d = tmp_path / "clips"
    saver = ClipSaver(str(d))
    path = saver.save(np.full(8000, 0.25, "float32"), "하루야 응", "wake", 1764800000.123)
    assert path is not None and path.endswith("-wake.wav")
    with wave.open(path) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()) == (16000, 1, 2, 8000)
    lines = (d / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    row = json.loads(lines[0])
    assert row["text"] == "하루야 응" and row["source"] == "wake"
    assert row["seconds"] == 0.5 and row["at"] == 1764800000.123
    assert row["file"] == path.replace("\\", "/").split("/")[-1]


def test_clip_saver_failure_returns_none(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    assert ClipSaver(str(blocker / "sub")).save(np.zeros(160, "float32"), "x", "hotkey", 0.0) is None
