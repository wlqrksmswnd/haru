import numpy as np

from haru_voice.train.export_bench import bench_rows, sherpa_text


def test_bench_rows_pairs_each_clip_with_its_phrase_and_empty_reason():
    clips = [(1, np.ones(10, "float32")), (3, np.zeros(10, "float32"))]
    refs = ["응", "아니", "크롬 켜줘"]
    texts = {1: ("응", None), 3: ("", "hallucination")}
    seen = []

    def transcribe(a):
        n = 1 if a[0] == 1 else 3
        seen.append(n)
        return texts[n]

    rows = bench_rows(clips, refs, transcribe, lambda a: "크롬 켜줘" if a[0] == 0 else "응")
    assert rows == [
        {"n": 1, "ref": "응", "whisper": "응", "sherpa": "응", "empty": None},
        {"n": 3, "ref": "크롬 켜줘", "whisper": "", "sherpa": "크롬 켜줘", "empty": "hallucination"},
    ]
    assert seen == [1, 3]


def test_sherpa_text_feeds_frames_then_finishes():
    class Rec:
        def __init__(self):
            self.samples = 0
            self.finished = False

        def create_stream(self):
            rec = self

            class S:
                def accept_waveform(self, rate, samples):
                    rec.samples += len(samples)

                def input_finished(self):
                    rec.finished = True

            return S()

        def is_ready(self, s):
            return False

        def get_result(self, s):
            return "크롬 켜줘" if self.finished else ""

    rec = Rec()
    assert sherpa_text(rec, np.zeros(1000, "float32")) == "크롬 켜줘"
    assert rec.samples == 1000
