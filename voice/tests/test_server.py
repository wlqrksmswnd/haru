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


# --- 계속 듣기: session 명령 (3.6단계 ①-2) ---

from haru_voice.segmenter import END_FRAMES
from haru_voice.session import SessionLoop
from haru_voice.transcriber import Transcriber
from test_session import FakeRec, FakeVad, loud, quiet
from test_transcriber import SegModel, seg


def utt():
    return [loud()] * 10 + [quiet()] * END_FRAMES


class SessRec(FakeRec):
    """세션용 마이크(FakeRec) + record(). record가 불릴 때 세션이 큐를 놓았는지 기록한다."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.audio = np.ones(16000, "float32")
        self.held_during_record = []
        self.entered = threading.Event()
        self.release = threading.Event()
        self.release.set()

    def record(self, preroll_frames=HOTKEY_PREROLL_FRAMES, wake=False, followup=False, dictation=False, on_frame=None):
        self.held_during_record.append(self.held)
        self.entered.set()
        assert self.release.wait(TIMEOUT)
        return self.audio


class SessTranscriber:
    """log_text를 받는 받아쓰기. 세션 말은 "말1", "말2"…(들어온 순서). block이면 release까지 막힌다."""

    device = "cpu"

    def __init__(self, block=False, error_on=(), last_empty=None):
        self.calls = []  # (use_hints, log_text)
        self.error_on = set(error_on)
        self.last_empty = last_empty
        self.entered = threading.Event()
        self.release = threading.Event()
        if not block:
            self.release.set()
        self._n = 0

    def set_hints(self, words):
        pass

    def transcribe(self, audio, use_hints=True, log_text=True):
        self.calls.append((use_hints, log_text))
        self._n += 1
        n = self._n
        self.entered.set()
        assert self.release.wait(TIMEOUT)
        if n in self.error_on:
            raise RuntimeError("boom 비밀문장")
        return f"말{n}"


def session_server(rec=None, transcriber=None, wake=None, vad_factory=FakeVad, **kw):
    rec = rec or SessRec()
    made = []

    def factory(emit, on_audio):
        loop = SessionLoop(rec, emit, on_audio, vad_factory=vad_factory, retry_wait=0.0)
        made.append(loop)
        return loop

    s = Server(recorder=rec, transcriber=transcriber or SessTranscriber(), wake=wake, session_factory=factory, **kw)
    s.rec, s.made = rec, made
    return s


def statuses(lines):
    return [l for l in lines if l["type"] == "sessionStatus"]


def transcripts(lines, source="session"):
    return [l for l in lines if l["type"] == "transcript" and l.get("source") == source]


def test_session_on_reports_status_and_rests_wake():
    wake = make_wake(FakeDetector())
    s = session_server(wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    assert wake._paused is True
    assert s.rec.held is True
    assert s.rec.opens == [False]  # carry가 없으면 false
    lines = s.shutdown()
    assert statuses(lines) == [{"type": "sessionStatus", "on": True}]
    assert s.rec.held is False  # 종료할 때 마이크를 놓는다


def test_session_carry_is_passed_on():
    s = session_server()
    s.send({"cmd": "session", "on": True, "carry": True})
    s.wait_type("sessionStatus", on=True)
    s.shutdown()
    assert s.rec.opens == [True]


def test_session_on_twice_replies_again_without_restart():
    s = session_server()
    s.send({"cmd": "session", "on": True})
    s.send({"cmd": "session", "on": True})
    s.stdin.wait_reads(3)
    lines = s.shutdown()
    assert statuses(lines) == [{"type": "sessionStatus", "on": True}] * 2
    assert s.rec.opens == [False]
    assert len(s.made) == 1


def test_session_off_wakes_the_detector_again():
    wake = make_wake(FakeDetector())
    s = session_server(wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.send({"cmd": "session", "on": False})
    s.wait_type("sessionStatus", on=False)
    assert wake._paused is False
    assert s.rec.held is False
    s.send({"cmd": "session", "on": False})  # 이미 꺼진 것을 또 끄기
    s.stdin.wait_reads(4)
    lines = s.shutdown()
    assert statuses(lines) == [
        {"type": "sessionStatus", "on": True},
        {"type": "sessionStatus", "on": False},
        {"type": "sessionStatus", "on": False},
    ]


def test_session_without_a_factory_is_unavailable():
    lines = run(
        ['{"cmd":"session","on":true}\n', '{"cmd":"session","on":false}\n', '{"cmd":"shutdown"}\n'], FakeTranscriber()
    )
    unavailable = {"type": "sessionStatus", "on": False, "reason": "unavailable"}
    assert lines[2:] == [unavailable, unavailable]


def test_session_on_must_be_a_boolean():
    s = session_server()
    s.send({"cmd": "session", "on": "yes"})
    s.wait_type("error")
    lines = s.shutdown()
    assert statuses(lines) == []
    assert s.rec.opens == []


def test_wake_recording_end_does_not_resume_wake_during_session():
    wake = make_wake(FakeDetector())
    s = session_server(wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    assert wake._on_wake(0.9) is True  # 세션 직전에 날아온 프레임이 늦게 발동한 경우
    s.wait_type("transcript", source="wake")
    s.send({"cmd": "wake", "enabled": True})  # 이 줄까지 처리되면 위 녹음의 뒷정리도 끝났다
    s.wait_type("wakeStatus", state="on")
    assert wake._paused is True
    assert s.rec.held_during_record == [False]
    assert s.rec.held is True  # 세션은 마이크를 되찾았다
    s.shutdown()


def test_session_command_waits_for_the_recording_under_way():
    wake = make_wake(FakeDetector())
    rec = SessRec()
    rec.release.clear()
    s = session_server(rec=rec, wake=wake)
    end = time.monotonic() + TIMEOUT
    while wake._on_wake is None:  # 서버가 시작하며 거는 것을 기다린다
        assert time.monotonic() < end
        time.sleep(0.005)
    assert wake._on_wake(0.9) is True
    assert rec.entered.wait(TIMEOUT)
    s.send({"cmd": "session", "on": True})
    s.stdin.wait_reads(2)
    time.sleep(0.1)
    assert statuses(s.stdout.lines) == []
    rec.release.set()
    s.wait_type("sessionStatus", on=True)
    lines = s.shutdown()
    kinds = [(l["type"], l.get("source")) for l in lines]
    assert kinds.index(("transcript", "wake")) < kinds.index(("sessionStatus", None))


def test_utterances_are_transcribed_in_order_with_seq():
    t = SessTranscriber()
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt(), *utt(), *utt())
    s.wait_type("transcript", seq=3, source="session")
    lines = s.shutdown()
    assert transcripts(lines) == [
        {"type": "transcript", "text": f"말{i}", "source": "session", "seq": i} for i in (1, 2, 3)
    ]
    assert t.calls == [(True, False)] * 3  # 힌트는 평소대로, 글은 로그에 안 남긴다
    # 말마다 speechStart → speechEnd → transcript 순서
    for i in (1, 2, 3):
        kinds = [l["type"] for l in lines if l.get("seq") == i]
        assert kinds[0] == "speechStart" and kinds[-1] == "transcript" and "speechEnd" in kinds


def test_empty_session_transcript_says_why():
    t = SessTranscriber(last_empty="hallucination")
    t.transcribe = lambda audio, use_hints=True, log_text=True: ""  # noqa: E731
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    s.wait_type("transcript", seq=1)
    lines = s.shutdown()
    assert transcripts(lines) == [
        {"type": "transcript", "text": "", "source": "session", "seq": 1, "empty": "hallucination"}
    ]
    t2 = SessTranscriber()
    t2.transcribe = lambda audio, use_hints=True, log_text=True: ""  # noqa: E731
    s = session_server(transcriber=t2)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    s.wait_type("transcript", seq=1)
    assert transcripts(s.shutdown())[0]["empty"] == "whisper_empty"


def test_sixth_waiting_utterance_drops_oldest():
    t = SessTranscriber(block=True)
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    assert t.entered.wait(TIMEOUT)  # 1번은 처리 중
    s.rec.feed(*(utt() * 6))  # 2~7번: 대기 5개가 꽉 차고 7번이 2번을 밀어낸다
    s.wait_type("transcript", seq=2, empty="dropped")
    t.release.set()
    s.wait_type("transcript", seq=7, text="말6")
    lines = s.shutdown()
    assert {"type": "transcript", "text": "", "source": "session", "seq": 2, "empty": "dropped"} in lines
    assert [(l["seq"], l["text"]) for l in transcripts(lines) if not l.get("empty")] == [
        (1, "말1"), (3, "말2"), (4, "말3"), (5, "말4"), (6, "말5"), (7, "말6"),
    ]
    assert len(t.calls) == 6  # 버린 말은 받아쓰지 않는다


def test_whisper_error_in_session_closes_the_seq(capsys):
    t = SessTranscriber(error_on={1})
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt(), *utt())
    s.wait_type("transcript", seq=2, source="session")
    lines = s.shutdown()
    assert not any(l["type"] == "error" for l in lines)
    assert transcripts(lines) == [
        {"type": "transcript", "text": "", "source": "session", "seq": 1, "empty": "whisper_empty"},
        {"type": "transcript", "text": "말2", "source": "session", "seq": 2},
    ]
    err = capsys.readouterr().err
    assert "RuntimeError" in err
    assert "비밀문장" not in err  # 예외 글은 남기지 않고 종류만


def test_session_off_forgets_waiting_utterances():
    t = SessTranscriber(block=True)
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    assert t.entered.wait(TIMEOUT)
    s.rec.feed(*utt(), *utt())
    s.wait_type("speechEnd", seq=3)  # 2·3번은 대기 중
    s.send({"cmd": "session", "on": False})
    s.stdin.wait_reads(3)
    t.release.set()
    s.wait_type("sessionStatus", on=False)
    lines = s.shutdown()
    assert [l["seq"] for l in transcripts(lines)] == [1]  # 처리 중이던 것만 나온다
    assert len(t.calls) == 1
    assert lines[-1] == {"type": "sessionStatus", "on": False}


@pytest.mark.parametrize(
    "extra, source",
    [({}, "hotkey"), ({"followup": True}, "followup"), ({"dictation": True}, "dictation")],
)
def test_any_listen_pauses_and_resumes_the_session(extra, source):
    wake = make_wake(FakeDetector())
    s = session_server(wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.send({"cmd": "listen", **extra})
    s.wait_type("transcript", source=source)
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    assert s.rec.held_during_record == [False]  # 녹음하는 동안 세션은 마이크 큐를 놓았다
    assert s.rec.held is True  # 끝나면 되찾았다
    assert wake._paused is True  # 세션 중에는 호출어를 깨우지 않는다
    s.rec.feed(*utt())
    s.wait_type("transcript", seq=1, source="session")
    s.shutdown()


class StubSession:
    """pause/resume 호출을 기록하는 세션. pause가 False를 돌려주거나 pause 중에 스스로 끝나게 할 수 있다."""

    def __init__(self, pause_result=True, ends_on_pause=False):
        self.active = False
        self.pause_result = pause_result
        self.ends_on_pause = ends_on_pause
        self.pauses = 0
        self.resumes = 0

    def start(self, carry):
        self.active = True

    def stop(self):
        self.active = False
        return True

    def pause(self):
        self.pauses += 1
        if self.ends_on_pause:
            self.active = False
        return self.pause_result

    def resume(self):
        self.resumes += 1


def stub_server(stub, **kw):
    rec = SessRec()
    s = Server(recorder=rec, transcriber=SessTranscriber(), session_factory=lambda emit, on_audio: stub, **kw)
    s.rec = rec
    return s


def test_listen_when_the_mic_cannot_be_released_answers_with_an_error():
    stub = StubSession(pause_result=False)
    wake = make_wake(FakeDetector())
    s = stub_server(stub, wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.send({"cmd": "listen"})
    s.wait_type("error")
    s.send({"cmd": "listen"})  # 녹음 중 표시가 풀렸으면 이 listen은 버려지지 않는다
    s.wait_type("error")
    lines = s.shutdown()
    assert [l["message"] for l in lines if l["type"] == "error"] == ["마이크 입력이 멈췄어요"] * 2
    assert s.rec.held_during_record == []  # 녹음하지 않았다
    assert not any(l["type"] == "listening" for l in lines)
    assert stub.resumes == 2  # 그래도 resume은 부른다


def test_session_that_ended_while_paused_leaves_the_wake_awake():
    stub = StubSession(ends_on_pause=True)
    wake = make_wake(FakeDetector())
    s = stub_server(stub, wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    assert wake._paused is True
    s.send({"cmd": "listen"})
    s.wait_type("transcript", source="hotkey")
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    assert wake._paused is False
    s.shutdown()


def test_session_ending_by_itself_wakes_the_detector_and_stays_off():
    rec = SessRec(open_fails=99)  # 마이크가 안 열린다 → 다시 열어 보다가 포기
    wake = make_wake(FakeDetector())
    s = session_server(rec=rec, wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=False, reason="mic")
    s.send({"cmd": "wake", "enabled": True})  # 앞 일(세션 끝 뒷정리)까지 처리된 뒤에 답한다
    s.wait_type("wakeStatus", state="on")
    assert wake._paused is False
    lines = s.shutdown()
    assert statuses(lines)[-1] == {"type": "sessionStatus", "on": False, "reason": "mic"}


def test_start_that_ends_at_once_does_not_claim_on():
    def broken_vad():
        raise RuntimeError("no vad")

    wake = make_wake(FakeDetector())
    s = session_server(wake=wake, vad_factory=broken_vad)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=False, reason="error")
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    lines = s.shutdown()
    assert statuses(lines) == [{"type": "sessionStatus", "on": False, "reason": "error"}]  # on:true는 없다
    assert wake._paused is False


def test_session_recordings_are_never_saved_as_clips():
    class Sink:
        def __init__(self):
            self.saved = []

        def save(self, audio, text, source, now):
            self.saved.append(source)

    sink = Sink()
    s = session_server(clips=sink)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    s.wait_type("transcript", seq=1, source="session")
    s.send({"cmd": "listen"})
    s.wait_type("transcript", source="hotkey")
    s.shutdown()
    assert sink.saved == ["hotkey"]  # 세션 말은 저장하지 않는다


def test_session_text_never_reaches_stderr(capsys):
    t = Transcriber(SegModel([seg(" 다음 영상에서 만나요.")]), "cpu")
    s = session_server(transcriber=t)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.rec.feed(*utt())
    s.wait_type("transcript", seq=1, source="session")
    lines = s.shutdown()
    assert transcripts(lines) == [
        {"type": "transcript", "text": "", "source": "session", "seq": 1, "empty": "hallucination"}
    ]
    err = capsys.readouterr().err
    assert "만나요" not in err and "영상" not in err
    assert "whisper dropped hallucination" in err  # 이유만 남는다


class EndsWhenRead(StubSession):
    """armed 뒤 active를 처음 읽는 순간 다른 스레드가 스스로 끝났다는 줄을 내보낸다(그 스레드가 끝나길 잠깐 기다린다)."""

    def __init__(self, emit):
        super().__init__()
        self.emit = emit
        self.armed = False
        self._active = False

    @property
    def active(self):
        was = self._active
        if self.armed and was:
            self.armed = False
            self._active = False
            t = threading.Thread(
                target=self.emit, args=({"type": "sessionStatus", "on": False, "reason": "mic", "source": "session"},)
            )
            t.start()
            t.join(0.3)  # 락이 잡혀 있으면 이 스레드는 기다린다(join이 시간 초과)
        return was

    @active.setter
    def active(self, v):
        self._active = v


def test_repeated_on_never_follows_a_self_end_with_on_true():
    made = []

    def factory(emit, on_audio):
        made.append(EndsWhenRead(emit))
        return made[0]

    rec = SessRec()
    s = Server(recorder=rec, transcriber=SessTranscriber(), session_factory=factory)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    made[0].armed = True
    s.send({"cmd": "session", "on": True})
    s.stdin.wait_reads(3)
    s.wait_type("sessionStatus", on=False)  # 락을 기다리던 스레드가 쓰기 전에 서버를 끄지 않게
    lines = statuses(s.shutdown())
    assert lines[-1] == {"type": "sessionStatus", "on": False, "reason": "mic"}  # 앱이 마지막으로 듣는 말은 사실이다


def test_session_ended_does_not_clear_a_new_sessions_utterances():
    wake = make_wake(FakeDetector())
    s = session_server(wake=wake)
    s.send({"cmd": "session", "on": True})
    s.wait_type("sessionStatus", on=True)
    s.made[0]._emit({"type": "sessionStatus", "on": False, "reason": "mic"})  # 옛 세션의 끝 소식이 늦게 처리되는 경우
    s.made[0]._on_audio(9, np.ones(480, "float32"))  # 새 세션의 말이 대기 중
    s.send({"cmd": "wake", "enabled": True})
    s.wait_type("wakeStatus", state="on")
    lines = s.shutdown()
    assert transcripts(lines) and transcripts(lines)[0]["seq"] == 9
    assert wake._paused is True


def test_listen_pauses_the_session_object_even_when_inactive():
    stub = StubSession(pause_result=False)  # 끈 뒤 스레드가 아직 마이크를 쥔 상태
    s = stub_server(stub)
    s.send({"cmd": "listen"})  # 세션을 켠 적 없다(active False)
    s.wait_type("error")
    lines = s.shutdown()
    assert stub.pauses == 1 and stub.resumes == 1
    assert s.rec.held_during_record == []
    assert not any(l["type"] == "listening" for l in lines)
