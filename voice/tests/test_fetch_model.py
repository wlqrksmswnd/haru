import hashlib

import pytest

from haru_voice import fetch_model as F


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


@pytest.fixture
def files(monkeypatch):
    content = {"a.onnx": b"aaa", "tokens.txt": b"tok"}
    monkeypatch.setattr(F, "MODEL_FILES", {k: sha(v) for k, v in content.items()})
    return content


def fake_download(content, calls):
    def download(url, path):
        calls.append(url)
        path.write_bytes(content[url.rsplit("/", 1)[1]])

    return download


def test_file_url_pins_revision():
    url = F.file_url("tokens.txt")
    assert url == f"https://huggingface.co/{F.MODEL_REPO}/resolve/{F.MODEL_REVISION}/tokens.txt"


def test_missing_files_checks_hash(tmp_path, files):
    (tmp_path / "a.onnx").write_bytes(b"aaa")
    (tmp_path / "tokens.txt").write_bytes(b"broken")
    assert F.missing_files(tmp_path) == ["tokens.txt"]


def test_fetch_downloads_missing_only(tmp_path, files):
    (tmp_path / "a.onnx").write_bytes(b"aaa")
    calls = []
    F.fetch(tmp_path, fake_download(files, calls))
    assert [c.rsplit("/", 1)[1] for c in calls] == ["tokens.txt"]
    assert (tmp_path / "tokens.txt").read_bytes() == b"tok"
    assert F.missing_files(tmp_path) == []


def test_fetch_rejects_bad_hash(tmp_path, files):
    bad = dict(files, **{"tokens.txt": b"evil"})
    with pytest.raises(ValueError):
        F.fetch(tmp_path, fake_download(bad, []))
    assert not (tmp_path / "tokens.txt").exists()
    assert not list(tmp_path.glob("*.part"))


def test_main_skips_when_present(tmp_path, files, monkeypatch):
    for k, v in files.items():
        (tmp_path / k).write_bytes(v)
    calls = []
    assert F.main([], dest=tmp_path, download=fake_download(files, calls)) == 0
    assert calls == []


def test_main_reports_bad_hash(tmp_path, files):
    bad = {k: b"evil" for k in files}
    assert F.main([], dest=tmp_path, download=fake_download(bad, [])) == 1
