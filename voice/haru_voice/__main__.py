import sys

from .recorder import Recorder
from .server import run_server
from .transcriber import load_transcriber


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    run_server(sys.stdin, sys.stdout, Recorder(), load_transcriber())


if __name__ == "__main__":
    main()
