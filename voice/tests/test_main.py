import time

import pytest

from haru_voice.__main__ import load_both


def test_load_both_runs_in_parallel():
    def slow_t():
        time.sleep(0.3)
        return "t"

    def slow_w():
        time.sleep(0.3)
        return "w", None

    start = time.monotonic()
    assert load_both(slow_t, slow_w) == ("t", "w", None)
    assert time.monotonic() - start < 0.5


def test_load_both_wake_exception_becomes_reason():
    def bad_w():
        raise RuntimeError("boom")

    assert load_both(lambda: "t", bad_w) == ("t", None, "RuntimeError: boom")


def test_load_both_passes_wake_unavailable_reason():
    assert load_both(lambda: "t", lambda: (None, "no model")) == ("t", None, "no model")


def test_load_both_transcriber_exception_propagates():
    def bad_t():
        raise ValueError("cuda")

    with pytest.raises(ValueError):
        load_both(bad_t, lambda: ("w", None))
