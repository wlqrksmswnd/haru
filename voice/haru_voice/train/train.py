"""호출어 "하루야" 분류기 학습.

python -m haru_voice.train.train [--out models/haru_ya.onnx]

voice/data/{positive,negative,command,ambient}의 녹음으로 작은 MLP를 학습해 ONNX로 내보낸다.
"""
from __future__ import annotations

import argparse
import glob
import os
import sys
import wave
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from haru_voice.train.export import export_mlp, mlp_forward
from haru_voice.wake import WakeGate

SAMPLE_RATE = 16000
WINDOW = 32000  # 2초
FRAMES = 16
SEED = 1234
DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
VOICE_DIR = Path(__file__).resolve().parent.parent.parent

OWW_DIR = DATA_DIR / "oww"  # fetch_negatives가 받은 공개 음성 특징
PUBLIC_NEG = 80000  # 학습에 쓸 공개 음성 창 수 (약 28시간 분량)
NEG_WEIGHT = 100.0  # 음성 창 하나의 학습 가중치 (양성은 1)
EPOCHS = 30  # early stopping은 정확도 기준이라 오작동을 못 보므로 끄고 고정 횟수로 학습한다
AUG_PER_CLIP = 40  # 양성 원본 1개당 증강 개수 (복제하지 않고 새로 만든다)
NEG_STEP = 8000  # 음성 학습 창 간격 (0.5초)
EVAL_STEP = 1280  # 평가 훑기 간격 (0.08초)
EVAL_STEP_S = EVAL_STEP / SAMPLE_RATE
AMBIENT_PIECE = 30 * SAMPLE_RATE  # 긴 ambient 녹음은 30초 조각으로 나눠서 80/20 분할 단위로 쓴다
ONE_BREATH_FRACTION = 0.3  # 양성 중 "하루야" 뒤에 명령이 바로 이어지는 창의 비율
MAX_POS = 4000  # 양성 개수 상한 (임베딩 계산 시간 제한)
THRESHOLDS = [0.3, 0.5, 0.7, 0.8, 0.9]


def public_negatives(oww_dir: Path, n: int, rng: np.random.Generator) -> np.ndarray | None:
    """공개 ACAV 음성 특징에서 겹치지 않게 n행(모자라면 전부)을 뽑는다. (n, 16, 96) float32. 파일이 없으면 None."""
    path = Path(oww_dir) / "acav_slice.npy"
    if not path.exists():
        return None
    data = np.load(path, mmap_mode="r")
    idx = np.sort(rng.choice(len(data), min(n, len(data)), replace=False))
    return np.asarray(data[idx], dtype=np.float32)


def public_validation_windows(oww_dir: Path) -> np.ndarray | None:
    """공개 오작동 검증 세트(약 11시간, 80ms 프레임 연속열)를 16프레임 창으로. 한 창씩 0.08초 간격. 없으면 None."""
    path = Path(oww_dir) / "validation_set_features.npy"
    if not path.exists():
        return None
    frames = np.load(path).astype(np.float32)
    return np.lib.stride_tricks.sliding_window_view(frames, FRAMES, axis=0).transpose(0, 2, 1)


def train_weights(y: np.ndarray) -> np.ndarray:
    """양성 1, 음성 NEG_WEIGHT인 학습 가중치. 시간당 오작동 1회는 창 수만 개 중 1개 꼴이라
    클래스를 반반으로 맞추면 오작동이 너무 많다. 음성을 크게 무겁게 둔다(2026-12-02 스윕에서 고름)."""
    return np.where(np.asarray(y) == 1, 1.0, NEG_WEIGHT)


@dataclass
class TrainReport:
    recall: dict[float, float] = field(default_factory=dict)
    false_per_hour: dict[float, float] = field(default_factory=dict)


def evaluate(
    scores_pos: np.ndarray,
    scores_neg_stream: np.ndarray,
    step_s: float,
    thresholds: list[float],
) -> TrainReport:
    """감지율(양성 점수 >= t 비율)과 시간당 오작동(스트림을 순서대로 훑을 때 쿨다운 2초 적용)."""
    rep = TrainReport()
    hours = len(scores_neg_stream) * step_s / 3600.0
    for t in thresholds:
        rep.recall[t] = float(np.mean(np.asarray(scores_pos) >= t)) if len(scores_pos) else 0.0
        gate = WakeGate(t, cooldown_s=2.0)  # 런타임과 같은 쿨다운 규칙
        fires = sum(1 for i, s in enumerate(scores_neg_stream) if gate.check(float(s), i * step_s))
        rep.false_per_hour[t] = fires / hours if hours > 0 else 0.0
    return rep


SPEECH_FRAME = 480  # 30ms
SPEECH_MIN_PEAK = 0.004  # 가장 큰 프레임 RMS가 이보다 작으면 말소리가 없다고 본다(방 소음 수준)
SPEECH_REL = 0.3  # 말소리 프레임 = 가장 큰 프레임 RMS의 30% 이상
SPEECH_FLOOR = 0.003  # 단, 이 RMS 아래는 말소리로 치지 않는다
SPEECH_MAX_GAP = 6  # 이 프레임 수(180ms)까지의 끊김은 같은 말로 본다("하루 / 야")


REGION_PAD = int(0.1 * SAMPLE_RATE)  # Silero 구간 앞뒤 여유


def speech_region(clip: np.ndarray) -> tuple[int, int] | None:
    """Silero VAD(faster-whisper 동봉)로 찾은 말소리 구간 (첫 시작, 마지막 끝) 샘플. 없으면 None.
    딸깍·쿵 같은 짧은 잡음은 말로 치지 않는다. 경계는 거칠어서 speech_span이 에너지로 다듬는다."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    opts = VadOptions(threshold=0.3, min_silence_duration_ms=150, speech_pad_ms=0, min_speech_duration_ms=100)
    ts = get_speech_timestamps(np.asarray(clip, dtype=np.float32), opts)
    if not ts:
        return None
    return int(ts[0]["start"]), int(ts[-1]["end"])


def speech_span(clip: np.ndarray) -> tuple[int, int] | None:
    """말소리 구간 (시작, 끝) 샘플. speech_region(Silero) 구간 밖은 무시하고, 그 안에서 에너지 VAD로
    가장 큰 프레임부터 짧은 끊김만 건너며 앞뒤로 넓힌다. 기준을 녹음의 가장 큰 소리에 맞춰 작은 목소리도 잡는다."""
    clip = np.asarray(clip, dtype=np.float32)
    region = speech_region(clip)
    if region is None:
        return None
    lo, hi = max(0, region[0] - REGION_PAD), min(len(clip), region[1] + REGION_PAD)
    masked = np.zeros_like(clip)
    masked[lo:hi] = clip[lo:hi]
    clip = masked
    n = len(clip) // SPEECH_FRAME
    if n == 0:
        return None
    rms = np.sqrt(np.mean(clip[: n * SPEECH_FRAME].reshape(n, SPEECH_FRAME) ** 2, axis=1))
    peak_i = int(np.argmax(rms))
    if rms[peak_i] < SPEECH_MIN_PEAK:
        return None
    voiced = rms >= max(SPEECH_FLOOR, SPEECH_REL * float(rms[peak_i]))

    def reach(step: int) -> int:
        last, i, gap = peak_i, peak_i + step, 0
        while 0 <= i < n and gap <= SPEECH_MAX_GAP:
            if voiced[i]:
                last, gap = i, 0
            else:
                gap += 1
            i += step
        return last

    return reach(-1) * SPEECH_FRAME, (reach(1) + 1) * SPEECH_FRAME


def speech_end(clip: np.ndarray) -> int | None:
    """말소리 구간의 끝 샘플("야"가 끝나는 곳). 없으면 None."""
    span = speech_span(clip)
    return span[1] if span else None


def speech_start(clip: np.ndarray) -> int | None:
    """말소리 구간의 시작 샘플. 없으면 None."""
    span = speech_span(clip)
    return span[0] if span else None


def _place_wake(clip: np.ndarray, rng: np.random.Generator) -> tuple[np.ndarray, int]:
    """말 끝("야")이 창 끝 0.1~0.4초 전에 오도록 놓은 2초 창과 그 말 끝 위치."""
    clip = np.asarray(clip, dtype=np.float32)
    se = speech_end(clip)
    if se is not None:
        clip = clip[:se]
    out = np.zeros(WINDOW, dtype=np.float32)
    end = WINDOW - int(rng.uniform(0.1, 0.4) * SAMPLE_RATE)
    if len(clip) >= end:  # 창보다 길면 꼬리(말의 끝쪽)만 남긴다
        out[:end] = clip[len(clip) - end :]
    else:
        out[end - len(clip) : end] = clip
    return out, end


def _mix_ambient_and_gain(out: np.ndarray, ambient: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """ambient 조각을 SNR 5~20dB로 섞고 음량을 0.5~1.5배로 바꾼 뒤 [-1, 1]로 자른다."""
    if len(ambient) > 0:
        if len(ambient) >= WINDOW:
            start = int(rng.integers(0, len(ambient) - WINDOW + 1))
            seg = ambient[start : start + WINDOW].astype(np.float32)
        else:
            seg = np.resize(ambient.astype(np.float32), WINDOW)
        snr_db = rng.uniform(5.0, 20.0)
        p_sig = float(np.mean(out**2))
        p_amb = float(np.mean(seg**2))
        if p_sig > 0 and p_amb > 0:
            scale = np.sqrt(p_sig / (p_amb * 10 ** (snr_db / 10)))
            out = out + seg * np.float32(scale)

    out = out * np.float32(rng.uniform(0.5, 1.5))
    return np.clip(out, -1.0, 1.0).astype(np.float32)


def augment_positive(clip: np.ndarray, ambient: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """양성 녹음 하나를 2초 창으로 만든다.

    녹음에서 에너지 VAD(speech_span)로 말이 끝나는 지점("야")을 찾아 그 뒤 무음을 잘라 내고,
    말의 끝이 창 끝 0.1~0.4초 전에 오도록 놓는다(말이 창보다 길면 끝쪽만 남긴다).
    그 다음 ambient 조각을 SNR 5~20dB로 섞고, 음량을 0.5~1.5배로 바꾼 뒤 [-1, 1]로 자른다.
    말이 감지되지 않는 클립은 녹음 전체를 쓴다(학습에서는 미리 걸러 낸다).
    """
    out, _ = _place_wake(clip, rng)
    return _mix_ambient_and_gain(out, ambient, rng)


def augment_one_breath(
    clip: np.ndarray, command: np.ndarray, ambient: np.ndarray, rng: np.random.Generator
) -> np.ndarray:
    """"하루야, 서버 켜줘"를 한숨에 말한 경우를 흉내 낸 2초 창.

    augment_positive처럼 "야"를 창 끝 0.1~0.4초 전에 놓고, 그 뒤(창 끝까지)를 명령 녹음의 앞부분으로
    채운다. 명령 녹음은 앞 무음을 잘라 "야" 바로 뒤(0~50ms 틈)에서 시작한다. 창은 "야" 뒤
    0.1~0.4초에서 끝나므로 감지기가 실제로 발동해야 하는 순간(명령을 막 시작한 때)과 같다.
    """
    out, end = _place_wake(clip, rng)
    command = np.asarray(command, dtype=np.float32)
    cs = speech_start(command)
    cmd = command[cs:] if cs is not None else command
    gap = int(rng.uniform(0.0, 0.05) * SAMPLE_RATE)
    seg = cmd[: max(0, WINDOW - end - gap)]
    out[end + gap : end + gap + len(seg)] = seg
    return _mix_ambient_and_gain(out, ambient, rng)


def one_breath_count(n_pos: int, n_commands: int) -> int:
    """양성 중 한숨 양성의 개수. 명령 녹음이 없으면 0."""
    return int(round(n_pos * ONE_BREATH_FRACTION)) if n_commands > 0 else 0


def sliding_windows(x: np.ndarray, window: int, step: int) -> np.ndarray:
    """x를 window 길이, step 간격으로 자른다. (N, window). 짧으면 (0, window)."""
    if len(x) < window:
        return np.zeros((0, window), dtype=np.float32)
    n = (len(x) - window) // step + 1
    idx = np.arange(window)[None, :] + step * np.arange(n)[:, None]
    return x[idx].astype(np.float32)


def read_wav(path: str) -> np.ndarray:
    with wave.open(path, "rb") as w:
        if w.getframerate() != SAMPLE_RATE or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError(f"16kHz mono 16비트 WAV가 아닙니다: {path}")
        raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32767.0


def _load_dir(dir: Path) -> list[np.ndarray]:
    out = []
    for p in sorted(glob.glob(str(dir / "*.wav"))):
        try:
            out.append(read_wav(p))
        except (ValueError, wave.Error, EOFError) as e:
            raise ValueError(f"{p}: {e}") from e
    return out


def _split_items(items: list, rng: np.random.Generator) -> tuple[list, list]:
    """항목(파일/조각) 단위로 80/20. 항목이 2개 이상이면 평가 쪽에 최소 1개를 둔다."""
    order = rng.permutation(len(items))
    n_test = max(1, round(len(items) * 0.2)) if len(items) >= 2 else 0
    test = [items[i] for i in order[:n_test]]
    train = [items[i] for i in order[n_test:]]
    return train, test


def _pieces(audio: np.ndarray) -> list[np.ndarray]:
    return [audio[i : i + AMBIENT_PIECE] for i in range(0, len(audio), AMBIENT_PIECE) if len(audio[i : i + AMBIENT_PIECE]) >= WINDOW]


def _ambient_pieces(files: list[np.ndarray]) -> list[np.ndarray]:
    """ambient 파일 여러 개(record는 1분마다 한 파일)를 파일마다 30초 조각으로 나눈다.
    조각이 두 파일에 걸치지 않으므로 조각 단위 80/20 분할에서 학습·평가가 겹치지 않는다."""
    return [p for a in files for p in _pieces(a)]


_features = None


def embed(windows: np.ndarray) -> np.ndarray:
    """float32 (N, 32000) -> 임베딩 (N, 16, 96)."""
    global _features
    if len(windows) == 0:
        return np.zeros((0, FRAMES, 96), dtype=np.float32)
    if _features is None:
        from openwakeword.utils import AudioFeatures

        _features = AudioFeatures(inference_framework="onnx")
    x = (np.clip(windows, -1.0, 1.0) * 32767).astype(np.int16)
    return _features.embed_clips(x, batch_size=64).astype(np.float32)


def _stream_scores(weights, audios: list[np.ndarray]) -> np.ndarray:
    """각 녹음을 0.08초 간격으로 훑은 점수를 이어 붙인다."""
    parts = []
    for a in audios:
        w = sliding_windows(a, WINDOW, EVAL_STEP)
        if len(w):
            parts.append(mlp_forward(weights, embed(w))[:, 0])
    return np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)


def _neg_windows(audios: list[np.ndarray]) -> np.ndarray:
    """음성 학습용: 2초 창을 0.5초 간격으로. 2초보다 짧으면 0으로 채워 한 개."""
    out = []
    for a in audios:
        if len(a) < WINDOW:
            a = np.concatenate([a, np.zeros(WINDOW - len(a), dtype=np.float32)])
        w = sliding_windows(a, WINDOW, NEG_STEP)
        if len(w):
            out.append(w)
    return np.concatenate(out) if out else np.zeros((0, WINDOW), dtype=np.float32)


def format_table(rep: TrainReport, public: TrainReport | None = None) -> str:
    """감지율과 시간당 오작동 표. public(공개 검증 세트 평가)이 있으면 열을 하나 더 붙인다."""
    head = "임계값  감지율   시간당 오작동"
    lines = [head + ("(내 소음)  시간당 오작동(공개 검증)" if public else "")]
    for t in sorted(rep.recall):
        row = f"{t:<6.1f}  {rep.recall[t] * 100:5.1f}%  {rep.false_per_hour[t]:8.1f}"
        if public:
            row += f"           {public.false_per_hour[t]:8.1f}"
        lines.append(row)
    return "\n".join(lines)


def _fail(msg: str) -> int:
    print(f"오류: {msg}", file=sys.stderr)
    return 1


def run(out: str) -> int:
    from sklearn.neural_network import MLPClassifier

    for kind in ("positive", "negative", "ambient"):
        if not glob.glob(str(DATA_DIR / kind / "*.wav")):
            return _fail(
                f"녹음 데이터가 없습니다: {DATA_DIR / kind}\n"
                f"먼저 `python -m haru_voice.train.record {kind}` 로 녹음해 주세요."
            )

    rng = np.random.default_rng(SEED)
    try:
        positives = _load_dir(DATA_DIR / "positive")
        negatives = _load_dir(DATA_DIR / "negative")
        commands = _load_dir(DATA_DIR / "command")  # 없어도 된다(한숨 양성만 빠진다)
        ambient_pieces = _ambient_pieces(_load_dir(DATA_DIR / "ambient"))
        false_clips = _load_dir(DATA_DIR / "clips" / "false")
    except ValueError as e:
        return _fail(f"녹음 파일을 읽을 수 없습니다 (16kHz mono 16비트 WAV만 지원): {e}")
    pos_names = [os.path.basename(p) for p in sorted(glob.glob(str(DATA_DIR / "positive" / "*.wav")))]
    keep = [speech_end(c) is not None for c in positives]
    if not all(keep):
        dropped = [n for n, k in zip(pos_names, keep) if not k]
        print(f"주의: 말소리가 감지되지 않은 양성 녹음 {len(dropped)}개를 제외했습니다: {', '.join(dropped)}")
    positives = [c for c, k in zip(positives, keep) if k]
    if len(positives) < 2 or len(ambient_pieces) < 2:
        return _fail("양성 녹음은 2개 이상, ambient는 1분 이상 필요합니다.")

    pos_tr, pos_te = _split_items(positives, rng)
    neg_tr, neg_te = _split_items(negatives, rng)
    cmd_tr, cmd_te = _split_items(commands, rng)
    amb_tr, amb_te = _split_items(ambient_pieces, rng)
    amb_tr_cat = np.concatenate(amb_tr)
    amb_te_cat = np.concatenate(amb_te)
    print(f"양성 {len(pos_tr)}/{len(pos_te)}, 음성 {len(neg_tr)}/{len(neg_te)}, 명령 {len(cmd_tr)}/{len(cmd_te)}, "
          f"ambient 조각 {len(amb_tr)}/{len(amb_te)} (학습/평가)")

    # 음성: negative + 명령 + ambient 창 전부 + 오인식 클립 + 공개 음성 특징(있으면)
    neg_x = embed(
        np.concatenate([_neg_windows(neg_tr), _neg_windows(cmd_tr), _neg_windows(amb_tr), _neg_windows(false_clips)])
    )
    public = public_negatives(OWW_DIR, PUBLIC_NEG, rng)
    if public is None:
        print("주의: 공개 음성 특징이 없어 내 녹음만으로 학습합니다. 오작동이 많을 수 있습니다.\n"
              "  받기: python -m haru_voice.train.fetch_negatives")
    else:
        neg_x = np.concatenate([neg_x, public])

    # 양성: 원본당 AUG_PER_CLIP개를 새로 증강한다(같은 창을 복제하지 않는다). 음성 쪽을 train_weights로 무겁게 둔다.
    n_pos = min(MAX_POS, AUG_PER_CLIP * len(pos_tr))
    # 그중 ONE_BREATH_FRACTION만큼은 "하루야" 뒤에 학습용 명령 녹음을 이어 붙인 한숨 양성
    n_breath = one_breath_count(n_pos, len(cmd_tr))
    if not cmd_tr:
        print("주의: data/command 녹음이 없어 한숨 양성(\"하루야, 명령\")을 만들지 않습니다.")
    pos_windows = np.stack(
        [augment_positive(pos_tr[i % len(pos_tr)], amb_tr_cat, rng) for i in range(n_pos - n_breath)]
        + [
            augment_one_breath(pos_tr[i % len(pos_tr)], cmd_tr[int(rng.integers(len(cmd_tr)))], amb_tr_cat, rng)
            for i in range(n_breath)
        ]
    )
    pos_x = embed(pos_windows)
    print(f"학습 샘플: 양성 {len(pos_x)}, 음성 {len(neg_x)}")

    x = np.concatenate([pos_x, neg_x]).reshape(len(pos_x) + len(neg_x), -1)
    y = np.concatenate([np.ones(len(pos_x)), np.zeros(len(neg_x))])
    clf = MLPClassifier(hidden_layer_sizes=(64,), alpha=1e-3, early_stopping=False, max_iter=EPOCHS, random_state=SEED)
    clf.fit(x, y, sample_weight=train_weights(y))
    weights = list(zip(clf.coefs_, clf.intercepts_))

    # 평가: 떼어 둔 양성(증강 5개씩)의 감지율, 떼어 둔 ambient·negative 훑기, 공개 검증 세트(있으면)
    eval_pos = np.stack([augment_positive(c, amb_te_cat, rng) for c in pos_te for _ in range(5)])
    scores_pos = mlp_forward(weights, embed(eval_pos))[:, 0]
    scores_neg = _stream_scores(weights, amb_te + neg_te + cmd_te)
    rep = evaluate(scores_pos, scores_neg, EVAL_STEP_S, THRESHOLDS)
    val = public_validation_windows(OWW_DIR)
    pub = None
    if val is not None:
        val_scores = np.concatenate([mlp_forward(weights, np.ascontiguousarray(val[i : i + 20000]))[:, 0]
                                     for i in range(0, len(val), 20000)])
        pub = evaluate(scores_pos, val_scores, EVAL_STEP_S, THRESHOLDS)
    print(format_table(rep, pub))
    minutes = len(scores_neg) * EVAL_STEP_S / 60
    print(f"(내 평가 음성 {minutes:.1f}분" + (f", 공개 검증 {len(val) * EVAL_STEP_S / 3600:.1f}시간)" if val is not None else ")"))
    if minutes < 30 and pub is None:
        per_fire = 60.0 / minutes if minutes > 0 else float("inf")
        print(
            f"경고: 평가용 음성이 {minutes:.1f}분뿐이라 시간당 오작동 수치는 거칠다. "
            f"오작동 1회가 시간당 {per_fire:.0f}회로 계산된다. "
            "ambient를 더 길게(20분 이상) 녹음하면 더 믿을 만하다."
        )

    out_path = out if os.path.isabs(out) else str(VOICE_DIR / out)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    export_mlp(weights, frames=FRAMES, path=out_path)
    print(f"저장: {out_path}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="호출어 분류기 학습")
    ap.add_argument("--out", default="models/haru_ya.onnx", help="voice/ 기준 상대 경로 또는 절대 경로")
    args = ap.parse_args(argv)
    return run(args.out)


if __name__ == "__main__":
    sys.exit(main())
