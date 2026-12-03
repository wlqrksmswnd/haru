"""작은 MLP 호출어 분류기를 openWakeWord가 읽는 ONNX로 내보낸다.

가중치 모양은 sklearn MLPClassifier의 coefs_/intercepts_와 같다:
(in, out) 행렬과 (out,) 편향의 목록. 은닉층은 ReLU, 마지막은 sigmoid.
"""

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

EMBED_DIM = 96  # openWakeWord 임베딩 한 프레임의 차원


def mlp_forward(weights, x: np.ndarray) -> np.ndarray:
    """export_mlp가 만드는 그래프와 같은 계산(numpy). x: (N, frames, 96) -> (N, 1)."""
    h = x.reshape(x.shape[0], -1).astype("float32")
    last = len(weights) - 1
    for i, (w, b) in enumerate(weights):
        h = h @ w + b
        h = 1.0 / (1.0 + np.exp(-np.clip(h, -60.0, 60.0))) if i == last else np.maximum(h, 0.0)
    return h.astype("float32")


def export_mlp(weights, frames: int, path: str) -> None:
    """입력 "x" (1, frames, 96) -> 출력 "score" (1, 1). 차원은 모두 고정값이다."""
    if weights[0][0].shape[0] != frames * EMBED_DIM:
        raise ValueError("첫 층의 입력 크기가 frames * 96과 다릅니다")
    if weights[-1][0].shape[1] != 1:
        raise ValueError("마지막 층의 출력은 1개여야 합니다")

    nodes = [helper.make_node("Flatten", ["x"], ["h0"], axis=1)]
    inits = []
    prev = "h0"
    last = len(weights) - 1
    for i, (w, b) in enumerate(weights):
        wn, bn = f"w{i}", f"b{i}"
        inits.append(numpy_helper.from_array(np.asarray(w, "float32"), wn))
        inits.append(numpy_helper.from_array(np.asarray(b, "float32"), bn))
        out = "score" if i == last else f"g{i}"
        if i == last:
            nodes.append(helper.make_node("Gemm", [prev, wn, bn], ["logit"]))
            nodes.append(helper.make_node("Sigmoid", ["logit"], [out]))
        else:
            nodes.append(helper.make_node("Gemm", [prev, wn, bn], [out]))
            relu = f"h{i + 1}"
            nodes.append(helper.make_node("Relu", [out], [relu]))
            prev = relu

    graph = helper.make_graph(
        nodes,
        "haru_wake",
        [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, frames, EMBED_DIM])],
        [helper.make_tensor_value_info("score", TensorProto.FLOAT, [1, 1])],
        initializer=inits,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)])
    model.ir_version = 8  # onnxruntime 호환을 위해 낮게 고정
    onnx.checker.check_model(model)
    onnx.save(model, path)
