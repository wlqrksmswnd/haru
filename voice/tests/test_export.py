import numpy as np
import onnxruntime
import pytest

from haru_voice.train.export import export_mlp, mlp_forward

FRAMES = 16


def _weights(rng, hidden):
    """로짓이 대략 +-3 안에 들어오도록 가중치 크기를 줄인 무작위 MLP."""
    sizes = [FRAMES * 96, *hidden, 1]
    scales = [0.02] + [0.4] * (len(sizes) - 2)
    return [
        (
            rng.normal(scale=s, size=(a, b)).astype("float32"),
            rng.normal(scale=0.1, size=b).astype("float32"),
        )
        for a, b, s in zip(sizes, sizes[1:], scales)
    ]


@pytest.mark.parametrize("hidden", [[32], [32, 16]], ids=["one-hidden", "two-hidden"])
@pytest.mark.parametrize("seed", [0, 1, 2])
def test_exported_onnx_matches_numpy(tmp_path, hidden, seed):
    rng = np.random.default_rng(seed)
    w = _weights(rng, hidden)
    p = tmp_path / "m.onnx"
    export_mlp(w, frames=FRAMES, path=str(p))
    sess = onnxruntime.InferenceSession(str(p))
    assert sess.get_inputs()[0].shape == [1, FRAMES, 96]
    assert sess.get_outputs()[0].shape == [1, 1]
    ys = []
    for _ in range(4):
        x = rng.normal(size=(1, FRAMES, 96)).astype("float32")
        got = sess.run(None, {"x": x})[0]
        want = mlp_forward(w, x)
        np.testing.assert_allclose(got, want, rtol=1e-4, atol=0)
        ys.append(float(got[0, 0]))
    # 포화된 출력은 그래프가 틀려도 통과하므로, 값이 0/1에서 떨어져 있어야 한다
    assert all(0.01 < y < 0.99 for y in ys), ys
    assert len({round(y, 4) for y in ys}) > 1  # 입력에 따라 출력이 달라야 한다


def test_openwakeword_model_loads_exported_onnx(tmp_path):
    from openwakeword.model import Model

    rng = np.random.default_rng(1)
    p = tmp_path / "m.onnx"
    export_mlp(_weights(rng, [32]), frames=FRAMES, path=str(p))
    model = Model(wakeword_models=[str(p)], inference_framework="onnx")
    scores = model.predict(np.zeros(1280, np.int16))
    assert list(scores.keys()) == ["m"]
    assert isinstance(scores["m"], float)
    assert 0.0 <= scores["m"] <= 1.0
