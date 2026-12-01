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

AUG_PER_CLIP = 10  # 양성 원본 1개당 기본 증강 개수
NEG_STEP = 8000  # 음성 학습 창 간격 (0.5초)
EVAL_STEP = 1280  # 평가 훑기 간격 (0.08초)
EVAL_STEP_S = EVAL_STEP / SAMPLE_RATE
AMBIENT_PIECE = 30 * SAMPLE_RATE  # 긴 ambient 녹음은 30초 조각으로 나눠서 80/20 분할 단위로 쓴다
ONE_BREATH_FRACTION = 0.3  # 양성 중 "하루야" 뒤에 명령이 바로 이어지는 창의 비율
MAX_POS = 4000  # 양성 개수 상한 (임베딩 계산 시간 제한)
THRESHOLDS = [0.3, 0.5, 0.7]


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


def speech_end(clip: np.ndarray, threshold: float = 0.01, frame: int = 480) -> int | None:
    """간단한 에너지 VAD. 30ms 프레임 RMS가 threshold 이상인 마지막 프레임의 끝 샘플. 없으면 None."""
    clip = np.asarray(clip, dtype=np.float32)
    last = None
    for i in range(0, len(clip), frame):
        seg = clip[i : i + frame]
        if len(seg) and float(np.sqrt(np.mean(seg**2))) >= threshold:
            last = i + len(seg)
    return last


def speech_start(clip: np.ndarray, threshold: float = 0.01, frame: int = 480) -> int | None:
    """speech_end의 반대: 30ms 프레임 RMS가 threshold 이상인 첫 프레임의 시작 샘플. 없으면 None."""
    clip = np.asarray(clip, dtype=np.float32)
    for i in range(0, len(clip), frame):
        seg = clip[i : i + frame]
        if len(seg) and float(np.sqrt(np.mean(seg**2))) >= threshold:
            return i
    return None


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

    녹음에서 에너지 VAD(30ms RMS >= 0.01)로 말이 끝나는 지점("야")을 찾아 그 뒤 무음을 잘라 내고,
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


def format_table(rep: TrainReport) -> str:
    lines = ["임계값  감지율   시간당 오작동"]
    for t in sorted(rep.recall):
        lines.append(f"{t:<6.1f}  {rep.recall[t] * 100:5.1f}%  {rep.false_per_hour[t]:8.1f}")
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
    voiced = [c for c in positives if speech_end(c) is not None]
    if len(voiced) < len(positives):
        print(f"주의: 말소리가 감지되지 않은 양성 녹음 {len(positives) - len(voiced)}개를 제외했습니다.")
    positives = voiced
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

    # 음성: negative + 명령 + ambient 창 전부 + 오인식 클립
    neg_x = embed(
        np.concatenate([_neg_windows(neg_tr), _neg_windows(cmd_tr), _neg_windows(amb_tr), _neg_windows(false_clips)])
    )

    # 양성: 원본당 10개. 음성보다 적으면 클래스 비율을 맞추려고 증강을 더 만든다.
    # (MLPClassifier.fit은 sample_weight가 없어 가중치 대신 양성 오버샘플링으로 균형을 맞춘다.)
    n_pos = min(MAX_POS, max(AUG_PER_CLIP * len(pos_tr), len(neg_x)))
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
    clf = MLPClassifier(hidden_layer_sizes=(64,), early_stopping=True, max_iter=300, random_state=SEED)
    clf.fit(x, y)
    weights = list(zip(clf.coefs_, clf.intercepts_))

    # 평가: 떼어 둔 양성(증강 5개씩)의 감지율, 떼어 둔 ambient·negative 훑기
    eval_pos = np.stack([augment_positive(c, amb_te_cat, rng) for c in pos_te for _ in range(5)])
    scores_pos = mlp_forward(weights, embed(eval_pos))[:, 0]
    scores_neg = _stream_scores(weights, amb_te + neg_te + cmd_te)
    rep = evaluate(scores_pos, scores_neg, EVAL_STEP_S, THRESHOLDS)
    print(format_table(rep))
    minutes = len(scores_neg) * EVAL_STEP_S / 60
    print(f"(평가 음성 길이 {minutes:.1f}분)")
    if minutes < 30:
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
