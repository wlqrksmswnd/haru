import numpy as np
import onnxruntime

from haru_voice.train.export import export_mlp, mlp_forward


def _random_weights(rng):
    return [
        (rng.normal(size=(16 * 96, 32)).astype("float32"), np.zeros(32, "float32")),
        (rng.normal(size=(32, 1)).astype("float32"), np.zeros(1, "float32")),
    ]


def test_exported_onnx_matches_numpy(tmp_path):
    rng = np.random.default_rng(0)
    w = _random_weights(rng)
    p = tmp_path / "m.onnx"
    export_mlp(w, frames=16, path=str(p))
    x = rng.normal(size=(1, 16, 96)).astype("float32")
    sess = onnxruntime.InferenceSession(str(p))
    assert sess.get_inputs()[0].shape == [1, 16, 96]
    assert sess.get_outputs()[0].shape == [1, 1]
    np.testing.assert_allclose(sess.run(None, {"x": x})[0], mlp_forward(w, x), rtol=1e-4, atol=1e-6)


def test_openwakeword_model_loads_exported_onnx(tmp_path):
    from openwakeword.model import Model

    rng = np.random.default_rng(1)
    p = tmp_path / "m.onnx"
    export_mlp(_random_weights(rng), frames=16, path=str(p))
    model = Model(wakeword_models=[str(p)], inference_framework="onnx")
    scores = model.predict(np.zeros(1280, np.int16))
    assert list(scores.keys()) == ["m"]
    assert isinstance(scores["m"], float)
    assert 0.0 <= scores["m"] <= 1.0
