"""받아쓰기 설정 비교 (개발용, 실행 경로에서는 쓰지 않음).

python -m haru_voice.train.bench_asr [--clips DIR] [--hints "단어 …"]

data/bench(record bench로 녹음한 세트)가 있으면 짧은 대답 정답 수, 명령 CER, 한숨 결과도 출력한다.

voice/data의 정답 있는 녹음으로 "이전"(beam 1, VAD, 힌트 없음)과 "지금"(TRANSCRIBE_OPTIONS + 힌트)을
비교해 명령·문장 CER, "하루야" 인식 수, 한숨("하루야 + 명령") 명령 CER, 잡음 환각 수, 평균 ms를 출력한다.
모델은 large-v3-turbo(GPU, int8_float16) 하나만 쓴다.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import time
import wave
from typing import Callable

import numpy as np

SR = 16000
DATA = os.path.join(os.path.dirname(__file__), "..", "..", "data")

_PUNCT = re.compile(r"[\s.,!?~·\-'\"…]")
# 정답 쪽 표기 변형: Whisper가 숫자를 한글·쉼표로 적어도 맞은 것으로 본다
_VARIANTS = {"3000번": ["삼천번", "3,000번"], "vs코드": ["vscode", "브이에스코드"]}
# "Haru야"·"Haru"도 호출어(앱의 wakeWord.ts와 같게, 2026-12-05)
_WAKE = re.compile(r"^\s*(?:\S{0,2}[루로]야|(?i:haru)\s*(?:야|아|ya)?)(?=$|[\s,.!?])[\s,.!?]*")


def normalize(s: str) -> str:
    return _PUNCT.sub("", s).lower()


def _refs(ref: str) -> list[str]:
    r = normalize(ref)
    out = [r]
    for k, vs in _VARIANTS.items():
        if k in r:
            out += [r.replace(k, normalize(v)) for v in vs]
    return out


def _edit(a: str, b: str) -> int:
    d = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, cb in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (ca != cb))
    return d[-1]


def cer(hyp: str, ref: str) -> float:
    """글자 오류율(공백·문장부호 무시). 정답 표기 변형 중 가장 가까운 것 기준."""
    h = normalize(hyp)
    return min(_edit(r, h) / max(1, len(r)) for r in _refs(ref))


def wake_heard(text: str) -> bool:
    """첫 낱말이 "○루야/○로야"(앱의 splitWakeWord와 비슷한 느슨한 기준)."""
    return _WAKE.match(text) is not None


def bench_kind(phrase: str) -> str:
    """BENCH_PHRASES의 종류: "하루야"로 시작하면 breath, 공백 뺀 길이 3 이하면 short, 아니면 command."""
    if phrase.startswith("하루야"):
        return "breath"
    return "short" if len(phrase.replace(" ", "")) <= 3 else "command"


def strip_wake(text: str) -> str:
    m = _WAKE.match(text)
    return text[m.end():] if m else text


# --- 녹음 읽기 ---


def load_wav(path: str) -> np.ndarray:
    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


def _trim(x: np.ndarray, thr: float = 0.01, pad: float = 0.15) -> np.ndarray:
    f = 480
    voiced = [i for i in range(0, len(x) - f, f) if np.sqrt(np.mean(x[i : i + f] ** 2)) >= thr]
    if not voiced:
        return x
    return x[max(0, voiced[0] - int(pad * SR)) : min(len(x), voiced[-1] + f + int(pad * SR))]


def _files(d: str) -> list[str]:
    return sorted(glob.glob(os.path.join(DATA, d, "*.wav")))


def build_sets(clips_dir: str | None) -> dict[str, list]:
    """{종류: [(소리, 정답 또는 None)]}. 정답 None은 '빈 받아쓰기 수'만 센다."""
    from .phrases import COMMAND_PHRASES, NON_COMMAND_PHRASES

    rng = np.random.default_rng(0)
    commands = [(load_wav(p), t) for p, t in zip(_files("command"), COMMAND_PHRASES)]
    sets: dict[str, list] = {
        "명령": commands,
        "문장": [(load_wav(p), t) for p, t in zip(_files("negative"), NON_COMMAND_PHRASES)],
    }
    breath = []
    for i, p in enumerate(_files("positive")):
        if not commands:
            break
        c, t = commands[i % len(commands)]
        gap = np.zeros(int(rng.uniform(0.1, 0.3) * SR), np.float32)
        silence = np.zeros(int(0.2 * SR), np.float32)
        breath.append((np.concatenate([silence, _trim(load_wav(p)), gap, _trim(c), silence, silence]), "하루야 " + t))
    sets["한숨"] = breath
    noise = []
    for p in _files("ambient"):
        x = load_wav(p)
        for _ in range(2):
            if len(x) > 3 * SR:
                s = int(rng.integers(0, len(x) - 3 * SR))
                noise.append((x[s : s + 3 * SR], ""))
    sets["잡음"] = noise
    from .phrases import BENCH_PHRASES

    bench: dict[str, list] = {"short": [], "command": [], "breath": []}
    for n, phrase in enumerate(BENCH_PHRASES, 1):
        path = os.path.join(DATA, "bench", f"{n:03d}.wav")
        if os.path.exists(path):
            bench[bench_kind(phrase)].append((load_wav(path), phrase))
    sets["세트 짧은 대답"] = bench["short"]
    sets["세트 명령"] = bench["command"]
    sets["세트 한숨"] = bench["breath"]
    if clips_dir:
        rows = []
        index = os.path.join(clips_dir, "index.jsonl")
        if os.path.exists(index):
            with open(index, encoding="utf-8") as f:
                for line in f:
                    r = json.loads(line)
                    path = os.path.join(clips_dir, r["file"])
                    if os.path.exists(path):
                        rows.append((load_wav(path), r.get("truth")))
        sets["모은 녹음"] = rows
    return sets


# --- 실행 ---


def score(sets: dict[str, list], transcribe: Callable[[np.ndarray], str]) -> str:
    parts, times = [], []

    def run(x: np.ndarray) -> str:
        t = time.perf_counter()
        h = transcribe(x)
        times.append(time.perf_counter() - t)
        return h

    for kind, items in sets.items():
        if not items:
            continue
        hyps = [(run(x), ref) for x, ref in items]
        if kind == "잡음":
            parts.append(f"잡음 환각 {sum(1 for h, _ in hyps if normalize(h))}/{len(hyps)}")
        elif kind == "세트 짧은 대답":
            exact = sum(1 for h, r in hyps if normalize(h) in _refs(r))
            empty = sum(1 for h, _ in hyps if not normalize(h))
            parts.append(f"{kind} 정답 {exact}/{len(hyps)} (빈 {empty})")
        elif kind in ("한숨", "세트 한숨"):
            heard = sum(wake_heard(h) for h, _ in hyps)
            c = np.mean([cer(strip_wake(h), strip_wake(r)) for h, r in hyps])
            parts.append(f"{kind}: 하루야 {heard}/{len(hyps)} 명령 CER {c:.1%}")
        else:
            labeled = [(h, r) for h, r in hyps if r]
            empty = sum(1 for h, _ in hyps if not normalize(h))
            c = f"CER {np.mean([cer(h, r) for h, r in labeled]):.1%}" if labeled else "정답 없음"
            parts.append(f"{kind} {c} (빈 {empty}/{len(hyps)})")
    parts.append(f"{1000 * float(np.mean(times)) if times else 0:.0f}ms")
    return " | ".join(parts)


def main(argv: list[str] | None = None) -> int:
    from ..transcriber import DEFAULT_HINTS, TRANSCRIBE_OPTIONS, _add_nvidia_dll_dirs

    ap = argparse.ArgumentParser(description="받아쓰기 설정 비교")
    ap.add_argument("--clips", help="HARU_VOICE_CLIPS로 모은 폴더(index.jsonl의 truth가 정답)")
    ap.add_argument("--hints", help='공백으로 나눈 힌트 단어(없으면 기본 힌트)')
    args = ap.parse_args(argv)
    hints = args.hints.split() if args.hints else DEFAULT_HINTS

    _add_nvidia_dll_dirs()
    from faster_whisper import WhisperModel

    model = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16")
    sets = build_sets(args.clips)
    print(", ".join(f"{k} {len(v)}" for k, v in sets.items()), flush=True)

    def make(opts: dict) -> Callable[[np.ndarray], str]:
        return lambda x: "".join(s.text for s in model.transcribe(x, **opts)[0]).strip()

    configs = {
        "이전": dict(language="ko", vad_filter=True, beam_size=1),
        "지금": dict(TRANSCRIBE_OPTIONS, hotwords=" ".join(hints) or None),
    }
    for name, opts in configs.items():
        print(f"{name}: {score(sets, make(opts))}", flush=True)
    # 앱과 같은 길(Transcriber): 힌트 단어뿐이면 힌트 없이 다시 받아쓴다
    from ..transcriber import Transcriber

    t = Transcriber(model, "cuda")
    t.set_hints(hints)
    print(f"지금+다시: {score(sets, t.transcribe)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
