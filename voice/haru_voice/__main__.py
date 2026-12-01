import sys

from .recorder import Recorder
from .server import run_server
from .transcriber import load_transcriber


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    transcriber = load_transcriber()
    recorder = Recorder()
    recorder.start()  # 계속 열어 두어 단축키 직후 말이 잘리지 않게 한다
    try:
        run_server(sys.stdin, sys.stdout, recorder, transcriber)
    finally:
        recorder.close()


if __name__ == "__main__":
    main()
