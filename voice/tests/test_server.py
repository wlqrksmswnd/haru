import io
import json
import queue
import threading
import time
import wave

import numpy as np
import pytest

from haru_voice.recorder import HOTKEY_PREROLL_FRAMES, WAKE_PREROLL_FRAMES
from haru_voice.server import WAKE_QUEUE_FRAMES, WakeLoop, run_server
from haru_voice.wake import WakeGate

TIMEOUT = 5


class FakeRecorder:
    """record()가 불린 preroll을 기록한다. block=True면 release가 set될 때까지 막힌다."""

    def __init__(self, audio=None, block=False):
        self.audio = np.ones(16000, "float32") if audio is None else audio
        self.prerolls = []
        self.wakes = []  # record(wake=...) 값
        self.followups = []  # record(followup=...) 값
        self.dictations = []  # record(dictation=...) 값
        self.entered = threading.Event()
        self.release = threading.Event()
        if not block:
            self.release.set()

    def record(self, preroll_frames=HOTKEY_PREROLL_FRAMES, wake=False, followup=False, dictation=False):
        self.prerolls.append(preroll_frames)
        self.wakes.append(wake)
        self.followups.append(followup)
        self.dictations.append(dictation)
        self.entered.set()
        assert self.release.wait(TIMEOUT)
        return self.audio


class FakeTranscriber:
    def __init__(self, text="", device="cpu", error=None):
        self.text = text
        self.device = device
        self.error = error
        self.calls = 0
        self.use_hints = []  # transcribe(use_hints=...) 값

    def transcribe(self, audio, use_hints=True):
        self.calls += 1
        self.use_hints.append(use_hints)
        if self.error and self.calls == 1:
            raise self.error
        return self.text


class FakeDetector:
    def __init__(self, score=0.0):
        self.score = score
        self.fed = 0
        self.resets = 0
        self.reset_event = threading.Event()

    def feed(self, chunk):
        assert chunk.dtype == np.int16 and chunk.size == 1280
        self.fed += 1
        return self.score

    def reset(self):
        self.resets += 1
        self.reset_event.set()


class LineStdin:
    """테스트가 한 줄씩 보내는 stdin. readline이 몇 번 불렸는지로 앞 줄 처리가 끝났는지 안다."""

    def __init__(self):
        self._q: queue.Queue[str] = queue.Queue()
        self._cond = threading.Condition()
        self.reads = 0

    def send(self, obj):
        self._q.put(json.dumps(obj) + "\n")

    def close(self):
        self._q.put("")

    def readline(self):
        with self._cond:
            self.reads += 1
            self._cond.notify_all()
        return self._q.get()

    def wait_reads(self, n):
        with self._cond:
            assert self._cond.wait_for(lambda: self.reads >= n, TIMEOUT)


class LineStdout:
    def __init__(self):
        self._buf = ""
        self._cond = threading.Condition()
        self.lines = []

    def write(self, s):
        with self._cond:
            self._buf += s
            while "\n" in self._buf:
                line, self._buf = self._buf.split("\n", 1)
                self.lines.append(json.loads(line))
            self._cond.notify_all()

    def flush(self):
        pass

    def wait_for(self, pred):
        with self._cond:
            assert self._cond.wait_for(lambda: any(pred(l) for l in self.lines), TIMEOUT), self.lines


class Server:
    def __init__(self, recorder=None, transcriber=None, wake=None, **kw):
        self.stdin = LineStdin()
        self.stdout = LineStdout()
        self.recorder = recorder or FakeRecorder()
        self.transcriber = transcriber or FakeTranscriber("서버 켜줘")
        self.thread = threading.Thread(
            target=run_server,
            args=(self.stdin, self.stdout, self.recorder, self.transcriber),
            kwargs={"wake": wake, **kw},
            daemon=True,
        )
        self.thread.start()

    def send(self, obj):
        self.stdin.send(obj)

    def wait_type(self, t, **fields):
        self.stdout.wait_for(lambda l: l["type"] == t and all(l.get(k) == v for k, v in fields.items()))

    def shutdown(self):
        self.send({"cmd": "shutdown"})
        self.thread.join(TIMEOUT)
        assert not self.thread.is_alive()
        return self.stdout.lines


def run(commands, transcriber, **kw):
    """StringIO로 한꺼번에 넣는 단순한 경우."""
    stdin = io.StringIO("".join(commands))
    stdout = io.StringIO()
    run_server(stdin, stdout, FakeRecorder(), transcriber, **kw)
    return [json.loads(l) for l in stdout.getvalue().splitlines()]


def make_wake(detector, **kw):
    return WakeLoop(detector, WakeGate(0.5), clock=lambda: 0.0, **kw)


def chunk_frame():
    return np.zeros(1280, "float32")


UNAVAILABLE = {"type": "wakeStatus", "state": "unavailable", "reason": "wake word model not loaded"}


# --- 기존 동작 (새 프로토콜에 맞춤) ---


def test_listen_emits_listening_then_transcript():
    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber("서버 켜줘", device="cuda"))
    assert lines == [
        {"type": "ready", "device": "cuda"},
        UNAVAILABLE,
        {"type": "listening"},
        {"type": "transcript", "text": "서버 켜줘", "source": "hotkey"},
    ]


def test_transcriber_exception_becomes_error_line_and_server_continues():
    s = Server(transcriber=FakeTranscriber("두번째", error=RuntimeError("boom")))
    s.send({"cmd": "listen"})
    s.wait_type("error")
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    assert s.shutdown() == [
        {"type": "ready", "device": "cpu"},
        UNAVAILABLE,
        {"type": "listening"},
        {"type": "error", "message": "boom"},
        {"type": "listening"},
        {"type": "transcript", "text": "두번째", "source": "hotkey"},
    ]


def test_unknown_cmd_emits_error():
    lines = run(['{"cmd":"dance"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber())
    assert lines == [
        {"type": "ready", "device": "cpu"},
        UNAVAILABLE,
        {"type": "error", "message": "unknown cmd: dance"},
    ]


def test_invalid_json_emits_error_and_continues():
    lines = run(["not json\n", "\n", "[1]\n", '{"cmd":"shutdown"}\n'], FakeTranscriber())
    assert lines[:2] == [{"type": "ready", "device": "cpu"}, UNAVAILABLE]
    assert [l["type"] for l in lines[2:]] == ["error", "error"]


def test_stdin_eof_ends_server():
    lines = run(['{"cmd":"listen"}\n'], FakeTranscriber("끝"))
    assert lines[-1] == {"type": "transcript", "text": "끝", "source": "hotkey"}


# --- 호출어 상태 ---


def test_wake_status_after_ready_and_on_wake_cmd():
    wake = make_wake(FakeDetector())
    lines = run(
        ['{"cmd":"wake","enabled":true,"threshold":0.6}\n', '{"cmd":"wake","enabled":false}\n', '{"cmd":"shutdown"}\n'],
        FakeTranscriber(),
        wake=wake,
    )
    assert lines == [
        {"type": "ready", "device": "cpu"},
        {"type": "wakeStatus", "state": "off"},
        {"type": "wakeStatus", "state": "on"},
        {"type": "wakeStatus", "state": "off"},
    ]


def test_wake_cmd_without_detector_is_unavailable():
    lines = run(
        ['{"cmd":"wake","enabled":true,"threshold":0.6}\n', '{"cmd":"wake","enabled":false}\n'],
        FakeTranscriber(),
        wake_unavailable_reason="model not found: x.onnx",
    )
    reason = {"type": "wakeStatus", "state": "unavailable", "reason": "model not found: x.onnx"}
    assert lines == [{"type": "ready", "device": "cpu"}, reason, reason, reason]


def test_wake_cmd_threshold_applied_and_bad_threshold_keeps_previous():
    det = FakeDetector(score=0.7)
    wake = make_wake(det)
    s = Server(wake=wake)
    s.send({"cmd": "wake", "enabled": True, "threshold": 0.8})
    s.wait_type("wakeStatus", state="on")
    wake.feed(chunk_frame())  # 0.7 < 0.8 → 발동 안 함
    s.send({"cmd": "wake", "enabled": True, "threshold": "high"})
    s.send({"cmd": "wake", "enabled": True})
    s.stdin.wait_reads(4)
    lines = s.shutdown()
    assert det.fed == 1
    assert [l for l in lines if l["type"] == "wake"] == []
    assert [l for l in lines if l["type"] == "wakeStatus"] == [
        {"type": "wakeStatus", "state": "off"},
        {"type": "wakeStatus", "state": "on"},
        {"type": "wakeStatus", "state": "on"},
        {"type": "wakeStatus", "state": "on"},
    ]


# --- 호출어로 듣기 ---


def test_wake_triggers_listen_with_wake_source_and_preroll():
    wake = make_wake(FakeDetector(score=0.9))
    s = Server(transcriber=FakeTranscriber("하루야 포트 확인해줘"), wake=wake)
    s.send({"cmd": "wake", "enabled": True, "threshold": 0.5})
    s.wait_type("wakeStatus", state="on")
    wake.feed(chunk_frame())
    s.wait_type("transcript")
    lines = s.shutdown()
    assert lines[3:] == [
        {"type": "wake", "score": 0.9},
        {"type": "listening"},
        {"type": "transcript", "text": "하루야 포트 확인해줘", "source": "wake"},
    ]
    assert s.recorder.prerolls == [WAKE_PREROLL_FRAMES]
    assert s.recorder.wakes == [True]  # 호출어 녹음 방식(직전 소리 다듬기, 최소 말 길이)


def test_hotkey_listen_has_hotkey_source():
    s = Server(wake=make_wake(FakeDetector()))
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    lines = s.shutdown()
    assert lines[-1] == {"type": "transcript", "text": "서버 켜줘", "source": "hotkey"}
    assert s.recorder.prerolls == [HOTKEY_PREROLL_FRAMES]
    assert s.recorder.wakes == [False]


def test_dictation_listen_has_dictation_source_and_no_hints():
    s = Server(wake=make_wake(FakeDetector()))
    s.send({"cmd": "listen", "dictation": True})
    s.wait_type("transcript")
    lines = s.shutdown()
    assert lines[-1] == {"type": "transcript", "text": "서버 켜줘", "source": "dictation"}
    assert s.recorder.dictations == [True]
    assert s.recorder.followups == [False]
    assert s.transcriber.use_hints == [False]


def test_followup_listen_has_followup_source():
    s = Server(wake=make_wake(FakeDetector()))
    s.send({"cmd": "listen", "followup": True})
    s.wait_type("transcript")
    lines = s.shutdown()
    assert lines[-1] == {"type": "transcript", "text": "서버 켜줘", "source": "followup"}
    assert s.recorder.prerolls == [HOTKEY_PREROLL_FRAMES]
    assert s.recorder.wakes == [False]
    assert s.recorder.followups == [True]


def test_listen_during_recording_is_dropped():
    rec = FakeRecorder(block=True)
    s = Server(recorder=rec)
    s.send({"cmd": "listen"})
    assert rec.entered.wait(TIMEOUT)
    s.send({"cmd": "listen"})
    s.stdin.wait_reads(3)  # 두 번째 listen 처리가 끝나고 다음 줄을 기다리는 중
    rec.release.set()
    s.wait_type("transcript")
    lines = s.shutdown()
    assert [l["type"] for l in lines].count("listening") == 1
    assert [l["type"] for l in lines].count("transcript") == 1
    assert rec.prerolls == [HOTKEY_PREROLL_FRAMES]


def test_listen_during_wake_recording_is_dropped():
    rec = FakeRecorder(block=True)
    wake = make_wake(FakeDetector(score=0.9))
    s = Server(recorder=rec, wake=wake)
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    wake.feed(chunk_frame())
    assert rec.entered.wait(TIMEOUT)
    s.send({"cmd": "listen"})
    s.stdin.wait_reads(3)
    rec.release.set()
    s.wait_type("transcript")
    lines = s.shutdown()
    assert [l for l in lines if l["type"] == "transcript"] == [
        {"type": "transcript", "text": "서버 켜줘", "source": "wake"}
    ]
    assert rec.prerolls == [WAKE_PREROLL_FRAMES]


def test_listen_right_after_transcript_is_accepted():
    # transcript를 받자마자 보낸 listen은 버려지면 안 된다(출력과 녹음 끝 표시가 한 번에 바뀜)
    s = Server()
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.send({"cmd": "listen"})
    s.stdout.wait_for(lambda l: [x["type"] for x in s.stdout.lines].count("transcript") == 2)
    s.shutdown()


def test_detection_paused_while_recording_and_reset_after():
    det = FakeDetector(score=0.0)
    rec = FakeRecorder(block=True)
    wake = make_wake(det)
    s = Server(recorder=rec, wake=wake)
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    det.resets = 0
    det.reset_event.clear()
    s.send({"cmd": "listen"})
    assert rec.entered.wait(TIMEOUT)
    for _ in range(3):
        wake.feed(chunk_frame())
    assert det.fed == 0  # 녹음 중에는 감지기로 안 간다
    rec.release.set()
    assert det.reset_event.wait(TIMEOUT)  # 녹음이 끝나면 reset 후 재개
    wake.feed(chunk_frame())
    assert det.fed == 1
    s.shutdown()


def test_disabled_wake_ignores_high_scores():
    det = FakeDetector(score=1.0)
    wake = make_wake(det)
    s = Server(wake=wake)
    for _ in range(5):
        wake.feed(chunk_frame())
    s.send({"cmd": "wake", "enabled": True})
    s.send({"cmd": "wake", "enabled": False})
    s.stdin.wait_reads(3)
    s.wait_type("wakeStatus", state="on")
    s.stdout.wait_for(lambda l: len([x for x in s.stdout.lines if x["type"] == "wakeStatus"]) == 3)
    for _ in range(5):
        wake.feed(chunk_frame())
    lines = s.shutdown()
    assert [l["type"] for l in lines] == ["ready", "wakeStatus", "wakeStatus", "wakeStatus"]
    assert det.fed == 0


def test_wake_cooldown_prevents_refire_after_recording():
    det = FakeDetector(score=0.9)
    now = [0.0]
    wake = WakeLoop(det, WakeGate(0.5, cooldown_s=2.0), clock=lambda: now[0])
    s = Server(wake=wake)
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    det.reset_event.clear()  # set_enabled(True)의 reset이 아니라 녹음 뒤 resume()의 reset을 기다린다
    wake.feed(chunk_frame())
    s.wait_type("transcript")
    assert det.reset_event.wait(TIMEOUT)
    now[0] = 1.0
    wake.feed(chunk_frame())  # 쿨다운 안 → 발동 안 함
    now[0] = 3.0
    wake.feed(chunk_frame())
    s.stdout.wait_for(lambda l: [x["type"] for x in s.stdout.lines].count("transcript") == 2)
    lines = s.shutdown()
    assert [l for l in lines if l["type"] == "wake"] == [{"type": "wake", "score": 0.9}] * 2


# --- WakeLoop 단독 ---


def test_wake_loop_rechunks_frames_before_detector():
    det = FakeDetector()
    wake = make_wake(det)
    wake.set_enabled(True)
    for _ in range(5):
        wake.feed(np.zeros(480, "float32"))  # 2400 샘플 → 1280 덩어리 1개
    assert det.fed == 1


def test_wake_loop_sink_drops_oldest_when_full():
    wake = make_wake(FakeDetector())
    for i in range(WAKE_QUEUE_FRAMES + 5):
        wake.sink(np.full(10, i, "float32"))
    got = wake.drain_for_test()
    assert len(got) == WAKE_QUEUE_FRAMES
    assert got[0][0] == 5 and got[-1][0] == WAKE_QUEUE_FRAMES + 4


def test_wake_loop_thread_feeds_from_sink_and_stops():
    det = FakeDetector(score=0.9)
    fired = queue.Queue()
    wake = WakeLoop(det, WakeGate(0.5), on_wake=lambda s: fired.put(s) or True, clock=lambda: 0.0)
    wake.set_enabled(True)
    wake.start()
    wake.sink(chunk_frame())
    assert fired.get(timeout=TIMEOUT) == 0.9
    wake.stop()
    assert not wake.thread_alive()


def test_wake_loop_detector_error_does_not_kill_thread(capsys):
    class Boom(FakeDetector):
        def feed(self, chunk):
            self.fed += 1
            if self.fed == 1:
                raise RuntimeError("boom")
            return 0.9

    fired = queue.Queue()
    wake = WakeLoop(Boom(), WakeGate(0.5), on_wake=lambda s: fired.put(s) or True, clock=lambda: 0.0)
    wake.set_enabled(True)
    wake.start()
    wake.sink(chunk_frame())
    wake.sink(chunk_frame())
    assert fired.get(timeout=TIMEOUT) == 0.9
    wake.stop()


def test_rejected_wake_does_not_pause_detection():
    det = FakeDetector(score=0.9)
    now = [0.0]
    wake = WakeLoop(det, WakeGate(0.5, cooldown_s=2.0), on_wake=lambda s: False, clock=lambda: now[0])
    wake.set_enabled(True)
    wake.feed(chunk_frame())
    now[0] = 5.0
    wake.feed(chunk_frame())
    assert det.fed == 2


def test_wake_clip_saved_on_fire(tmp_path):
    det = FakeDetector(score=0.9)
    wake = WakeLoop(det, WakeGate(0.5), on_wake=lambda s: True, clock=lambda: 0.0, clip_dir=str(tmp_path))
    wake.set_enabled(True)
    det.score = 0.0
    for _ in range(40):  # 문턱 아래로 3.2초를 먼저 넣어 링이 2초로 잘리는지 본다
        wake.feed(chunk_frame())
    det.score = 0.9
    wake.feed(chunk_frame())
    files = list(tmp_path.glob("wake-*.wav"))
    assert len(files) == 1
    with wave.open(str(files[0])) as w:
        assert w.getframerate() == 16000
        assert w.getnframes() == 32000


def test_wake_clip_save_failure_does_not_break_detection(tmp_path, capsys):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    det = FakeDetector(score=0.9)
    fired = []
    wake = WakeLoop(
        det, WakeGate(0.5), on_wake=lambda s: fired.append(s) or True, clock=lambda: 0.0, clip_dir=str(blocker)
    )
    wake.set_enabled(True)
    wake.feed(chunk_frame())
    assert fired == [0.9]
    assert "clip" in capsys.readouterr().err


class ResetFailDetector(FakeDetector):
    def reset(self):
        super().reset()
        raise RuntimeError("reset boom")


def test_detector_reset_error_is_logged_once_and_server_keeps_going(capsys):
    det = ResetFailDetector(score=0.9)
    wake = make_wake(det)
    s = Server(transcriber=FakeTranscriber("하루야 서버 켜줘"), wake=wake)
    s.send({"cmd": "wake", "enabled": True})  # set_enabled → reset 실패
    s.wait_type("wakeStatus", state="on")
    wake.feed(chunk_frame())  # 발동 → 녹음 → resume → reset 실패
    s.wait_type("transcript", source="wake")
    s.send({"cmd": "listen"})  # 메인 루프가 살아 있다
    s.stdout.wait_for(lambda l: l["type"] == "transcript" and l["source"] == "hotkey")
    lines = s.shutdown()
    assert [l["type"] for l in lines if l["type"] in ("transcript", "error")] == ["transcript", "transcript"]
    assert det.resets >= 2
    err = capsys.readouterr().err
    assert err.count("wake detector reset error: RuntimeError: reset boom") == 1
    wake.feed(chunk_frame())  # 감지도 계속 된다(reset 실패해도 일시정지가 풀렸다)
    assert det.fed == 2


# --- 녹음 모으기 (HARU_VOICE_CLIPS) ---


class FakeClips:
    def __init__(self):
        self.saved = []

    def save(self, audio, text, source, now):
        self.saved.append((text, source, audio.size))
        return "x.wav"


def test_server_saves_clip_then_emits_transcript():
    clips = FakeClips()
    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber("서버 켜줘"), clips=clips)
    assert clips.saved == [("서버 켜줘", "hotkey", 16000)]
    assert {"type": "transcript", "text": "서버 켜줘", "source": "hotkey"} in lines


def test_server_skips_clip_for_empty_audio():
    clips = FakeClips()
    stdin = io.StringIO('{"cmd":"listen"}\n{"cmd":"shutdown"}\n')
    stdout = io.StringIO()
    run_server(stdin, stdout, FakeRecorder(audio=np.zeros(0, "float32")), FakeTranscriber(""), clips=clips)
    assert clips.saved == []


# --- 단어 힌트 ---


class HintTranscriber(FakeTranscriber):
    def __init__(self, text=""):
        super().__init__(text)
        self.hints = None

    def set_hints(self, words):
        self.hints = words


def test_hints_cmd_sanitizes_and_server_continues():
    t = HintTranscriber("디코 열어줘")
    lines = run(['{"cmd":"hints","words":[" 디코 ", 7]}\n', '{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], t)
    assert t.hints == ["디코"]
    assert {"type": "transcript", "text": "디코 열어줘", "source": "hotkey"} in lines

    t2 = HintTranscriber()
    lines = run(['{"cmd":"hints","words":"nope"}\n', '{"cmd":"shutdown"}\n'], t2)
    assert t2.hints == []
    assert not any(l["type"] == "error" for l in lines)


# --- 녹음 중 실시간 글 (partial) ---


class FrameRecorder(FakeRecorder):
    """record()가 on_frame으로 프레임 3개를 넘긴다."""

    def __init__(self):
        super().__init__()
        self.on_frames = []

    def record(self, preroll_frames=HOTKEY_PREROLL_FRAMES, wake=False, followup=False, on_frame=None):
        self.on_frames.append(on_frame)
        if on_frame is not None:
            for _ in range(3):
                on_frame(np.zeros(480, "float32"))
        return super().record(preroll_frames, wake, followup)


class ScriptReader:
    def __init__(self, texts):
        self.texts = list(texts)
        self.fed = threading.Event()

    def feed(self, f):
        t = self.texts.pop(0) if self.texts else None
        if not self.texts:
            self.fed.set()
        return t

    def close(self):
        pass


def test_partial_lines_come_between_listening_and_transcript():
    reader = ScriptReader(["하", "하루", None])

    class WaitingRecorder(FrameRecorder):
        def record(self, *a, **kw):
            audio = super().record(*a, **kw)
            assert reader.fed.wait(TIMEOUT)  # 녹음이 끝나기 전에 펌프가 세 프레임을 다 읽음
            time.sleep(0.05)
            return audio

    s = Server(recorder=WaitingRecorder(), partial_factory=lambda: reader)
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.shutdown()
    kinds = [(l["type"], l.get("text")) for l in s.stdout.lines if l["type"] in ("listening", "partial", "transcript")]
    assert kinds == [("listening", None), ("partial", "하"), ("partial", "하루"), ("transcript", "서버 켜줘")]


def test_a_partial_late_from_the_reader_is_dropped_after_transcript():
    release = threading.Event()

    class LateReader(ScriptReader):
        def feed(self, f):
            release.wait(TIMEOUT)  # 녹음이 끝난 뒤에야 글이 나옴
            return "늦은 글"

    s = Server(recorder=FrameRecorder(), partial_factory=lambda: LateReader([]))
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    release.set()
    time.sleep(0.2)
    s.shutdown()
    assert not any(l["type"] == "partial" for l in s.stdout.lines)


def test_no_partial_factory_is_as_before():
    rec = FrameRecorder()
    s = Server(recorder=rec)
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.shutdown()
    assert rec.on_frames == [None]
    assert not any(l["type"] == "partial" for l in s.stdout.lines)


def test_wake_feed_while_not_listening_makes_no_partial():
    made = []
    wake = make_wake(FakeDetector(score=0.0))
    wake.set_enabled(True)
    s = Server(wake=wake, partial_factory=lambda: made.append(1) or ScriptReader(["x"]))
    s.wait_type("wakeStatus")
    for _ in range(5):
        wake.feed(chunk_frame())
    s.shutdown()
    assert made == []
    assert not any(l["type"] == "partial" for l in s.stdout.lines)


# --- 빈 받아쓰기 이유 (3.6단계 ①) ---


class EmptyReasonTranscriber(FakeTranscriber):
    def __init__(self, text="", last_empty=None):
        super().__init__(text)
        self.last_empty = last_empty


def test_server_transcript_empty_reason():
    stdin = io.StringIO('{"cmd":"listen"}\n{"cmd":"shutdown"}\n')
    stdout = io.StringIO()
    run_server(stdin, stdout, FakeRecorder(audio=np.zeros(0, "float32")), EmptyReasonTranscriber(""))
    lines = [json.loads(l) for l in stdout.getvalue().splitlines()]
    assert {"type": "transcript", "text": "", "source": "hotkey", "empty": "no_speech_start"} in lines

    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], EmptyReasonTranscriber("", "hallucination"))
    assert {"type": "transcript", "text": "", "source": "hotkey", "empty": "hallucination"} in lines

    # last_empty가 없는 받아쓰기(지금 가짜들)는 whisper_empty
    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber(""))
    assert {"type": "transcript", "text": "", "source": "hotkey", "empty": "whisper_empty"} in lines

    lines = run(['{"cmd":"listen"}\n', '{"cmd":"shutdown"}\n'], EmptyReasonTranscriber("크롬 켜줘", None))
    t = next(l for l in lines if l["type"] == "transcript")
    assert t == {"type": "transcript", "text": "크롬 켜줘", "source": "hotkey"}


# --- 녹음이 끝나면 sherpa 마지막 글 (speechEnd, 3.6단계 ①) ---


class FinishReader(ScriptReader):
    def __init__(self, texts, final):
        super().__init__(texts)
        self.final = final

    def finish(self):
        return self.final


class AnyFrameRecorder(FrameRecorder):
    def __init__(self, audio=None):
        super().__init__()
        if audio is not None:
            self.audio = audio

    def record(self, preroll_frames=HOTKEY_PREROLL_FRAMES, wake=False, followup=False, on_frame=None, dictation=False):
        self.dictations.append(dictation)
        return super().record(preroll_frames, wake, followup, on_frame)


def test_server_emits_speech_end_before_transcript():
    s = Server(recorder=AnyFrameRecorder(), partial_factory=lambda: FinishReader(["크롬"], "크롬 켜줘"))
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.shutdown()
    kinds = [l["type"] for l in s.stdout.lines if l["type"] in ("listening", "partial", "speechEnd", "transcript")]
    assert kinds[0] == "listening" and kinds[-2:] == ["speechEnd", "transcript"]
    end = next(l for l in s.stdout.lines if l["type"] == "speechEnd")
    assert end == {"type": "speechEnd", "partial": "크롬 켜줘", "source": "hotkey"}


def test_server_speech_end_has_wake_source():
    wake = make_wake(FakeDetector(score=0.9))
    wake.set_enabled(True)
    s = Server(recorder=AnyFrameRecorder(), wake=wake, partial_factory=lambda: FinishReader([], "하루야 크롬 켜줘"))
    s.wait_type("wakeStatus")
    wake.feed(chunk_frame())
    s.wait_type("transcript")
    s.shutdown()
    end = next(l for l in s.stdout.lines if l["type"] == "speechEnd")
    assert end == {"type": "speechEnd", "partial": "하루야 크롬 켜줘", "source": "wake"}


def test_server_no_speech_end_for_dictation_or_empty():
    s = Server(recorder=AnyFrameRecorder(), partial_factory=lambda: FinishReader([], "긴 글"))
    s.send({"cmd": "listen", "dictation": True})
    s.wait_type("transcript")
    s.shutdown()
    assert not any(l["type"] == "speechEnd" for l in s.stdout.lines)

    s = Server(recorder=AnyFrameRecorder(audio=np.zeros(0, "float32")), partial_factory=lambda: FinishReader([], "x"))
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.shutdown()
    assert not any(l["type"] == "speechEnd" for l in s.stdout.lines)


def test_no_speech_end_without_partial_factory():
    s = Server(recorder=AnyFrameRecorder())
    s.send({"cmd": "listen"})
    s.wait_type("transcript")
    s.shutdown()
    assert not any(l["type"] == "speechEnd" for l in s.stdout.lines)
