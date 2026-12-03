"""합성 음성으로 학습 데이터를 늘린다 (edge-tts, Microsoft 온라인 음성).

내 녹음은 한 사람·한 방이라 목소리가 다양하지 않다. 여러 합성 목소리와 빠르기·높낮이로
"하루야"(양성)와 헷갈리는 말·명령문(음성)을 같은 목소리로 만든다. 음성도 같은 목소리로 만들어야
모델이 "합성 음색 = 호출어"로 배우지 않는다. 합성 데이터는 학습에만 쓰고 평가는 내 녹음으로 한다.

보내는 글은 "하루야"와 phrases.py의 일반 문장뿐이다(개인 정보 없음).

    python -m haru_voice.train.synth generate   # data/synth/{positive,negative}/*.mp3, 이미 있는 파일은 건너뜀
    python -m haru_voice.train.synth filter     # Whisper로 양성을 받아써서 "하루야"가 아니면 rejected/로 옮김
"""

from __future__ import annotations

import argparse
import re
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from haru_voice.train.phrases import NEGATIVE_PHRASES

SYNTH_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "synth"

# 한국어를 읽을 수 있는 edge-tts 목소리 (ko-KR 3개 + 다국어 9개)
VOICES = [
    "ko-KR-SunHiNeural",
    "ko-KR-InJoonNeural",
    "ko-KR-HyunsuMultilingualNeural",
    "en-US-AvaMultilingualNeural",
    "en-US-AndrewMultilingualNeural",
    "en-US-EmmaMultilingualNeural",
    "en-US-BrianMultilingualNeural",
    "en-AU-WilliamMultilingualNeural",
    "fr-FR-RemyMultilingualNeural",
    "fr-FR-VivienneMultilingualNeural",
    "it-IT-GiuseppeMultilingualNeural",
    "pt-BR-ThalitaMultilingualNeural",
]
POSITIVE_TEXTS = ["하루야", "하루야!", "하루야?"]
RATES = ["-25%", "+0%", "+25%"]
PITCHES = ["-15Hz", "+0Hz", "+15Hz"]
# 음성: 녹음 목록 전체 + 녹음에 없던 헷갈리는 말
EXTRA_CONFUSABLES = ["가루야", "나루야", "바루야", "하로야", "하루를", "하룻밤", "할루야", "알루야"]
NEGATIVE_TEXTS = NEGATIVE_PHRASES + EXTRA_CONFUSABLES
NEG_PROSODY_PER_TEXT = 3  # 음성 문장마다 목소리별로 고르는 빠르기·높낮이 조합 수

WAKE = "하루야"


@dataclass(frozen=True)
class Job:
    kind: str  # "positive" | "negative"
    text: str
    voice: str
    rate: str
    pitch: str
    name: str  # 확장자 없는 파일 이름


def _sign(v: str) -> str:
    return v.replace("+", "p").replace("-", "m").replace("%", "").replace("Hz", "")


def _job(kind: str, ti: int, text: str, voice: str, rate: str, pitch: str) -> Job:
    vi = VOICES.index(voice)
    return Job(kind, text, voice, rate, pitch, f"v{vi:02d}_t{ti:02d}_r{_sign(rate)}_p{_sign(pitch)}")


def positive_jobs() -> list[Job]:
    return [
        _job("positive", ti, t, v, r, p)
        for v in VOICES
        for ti, t in enumerate(POSITIVE_TEXTS)
        for r in RATES
        for p in PITCHES
    ]


def negative_jobs(rng: np.random.Generator) -> list[Job]:
    combos = [(r, p) for r in RATES for p in PITCHES]
    jobs = []
    for v in VOICES:
        for ti, t in enumerate(NEGATIVE_TEXTS):
            for ci in rng.choice(len(combos), NEG_PROSODY_PER_TEXT, replace=False):
                jobs.append(_job("negative", ti, t, v, *combos[int(ci)]))
    return jobs


def synthesize(
    jobs: list[Job],
    out_dir: Path,
    tts: Callable[[Job, Path], None],
    sleep: Callable[[float], None] = time.sleep,
    retries: int = 4,
    pause: float = 0.2,
    workers: int = 1,
) -> int:
    """없는 파일만 만든다. 실패하면 늘어나는 간격으로 다시 시도하고, 끝내 실패한 것은 건너뛴다.
    workers개를 동시에 요청한다(요청 하나가 1~3초라 하나씩은 너무 느리다)."""
    from concurrent.futures import ThreadPoolExecutor

    def one(job: Job) -> bool:
        d = out_dir / job.kind
        d.mkdir(parents=True, exist_ok=True)
        path = d / f"{job.name}.mp3"
        if path.exists():
            return False
        part = path.with_suffix(f".{threading.get_ident()}.part")
        try:
            for attempt in range(retries):
                try:
                    tts(job, part)
                    part.replace(path)
                    return True
                except Exception as e:  # 네트워크 오류 등
                    part.unlink(missing_ok=True)
                    if attempt == retries - 1:
                        print(f"실패, 건너뜀: {job.name} ({job.text}): {e}", file=sys.stderr)
                    else:
                        sleep(2.0 * (attempt + 1))
            return False
        finally:
            sleep(pause)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        return sum(pool.map(one, jobs))


def edge_tts_save(job: Job, path: Path) -> None:
    import asyncio

    import edge_tts

    asyncio.run(edge_tts.Communicate(job.text, job.voice, rate=job.rate, pitch=job.pitch).save(str(path)))


def read_mp3(path: str | Path) -> np.ndarray:
    """mp3 → 16kHz 모노 float32."""
    import av

    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    frames = []
    with av.open(str(path)) as c:
        for f in c.decode(audio=0):
            frames += [g.to_ndarray() for g in resampler.resample(f)]
        frames += [g.to_ndarray() for g in resampler.resample(None)]
    if not frames:
        return np.zeros(0, np.float32)
    return np.concatenate(frames, axis=1)[0].astype(np.float32) / 32768.0


def is_wake_text(text: str) -> bool:
    return re.sub(r"[^가-힣]", "", text) == WAKE


def filter_positives(out_dir: Path, transcribe: Callable[[Path], str]) -> tuple[int, int]:
    """받아쓴 글이 "하루야"가 아닌 양성은 rejected/로 옮긴다."""
    rej = out_dir / "rejected"
    kept = rejected = 0
    for p in sorted((out_dir / "positive").glob("*.mp3")):
        text = transcribe(p)
        if is_wake_text(text):
            kept += 1
        else:
            rej.mkdir(exist_ok=True)
            p.replace(rej / p.name)
            print(f"제외: {p.name} → {text!r}")
            rejected += 1
    return kept, rejected


def _whisper_transcriber() -> Callable[[Path], str]:
    from haru_voice.transcriber import load_transcriber

    t = load_transcriber()
    return lambda p: t.transcribe(read_mp3(p))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="합성 음성 학습 데이터")
    ap.add_argument("step", choices=["generate", "filter"])
    ap.add_argument("--out", default=str(SYNTH_DIR))
    args = ap.parse_args(argv)
    out = Path(args.out)
    if args.step == "generate":
        jobs = positive_jobs() + negative_jobs(np.random.default_rng(1234))
        n = synthesize(jobs, out, edge_tts_save, workers=6)
        print(f"새로 만든 파일 {n}개 (전체 {len(jobs)}개)")
    else:
        kept, rejected = filter_positives(out, _whisper_transcriber())
        print(f"양성 {kept}개 유지, {rejected}개 제외")
    return 0


if __name__ == "__main__":
    sys.exit(main())
