# 하루 구조: Claude Code 알림

[목차](README.md)

**Claude Code 알림** (`app/src/main/claude/`): 트레이 "Claude Code 알림"을 켜면 `~\.claude\settings.json`의 `Stop`·`Notification` 훅에 `curl.exe` 명령을 넣는다(`hookSettings.ts`, 표식 `haru-notify`, 그 표식이 있는 훅만 넣고 뺀다, 고치기 전 `settings.json.haru-bak` 백업, 깨진 파일은 손대지 않음). 훅은 하루의 `127.0.0.1` 수신 창구(`notifyServer.ts`, 기본 포트 47615, 바쁘면 다음 번호로 열고 훅도 고침)에 POST한다. 토큰(`memory.json`의 `claudeNotify`)이 틀리거나 `Origin` 헤더가 있으면 거절한다. `events.ts`가 작업 끝·권한 확인만 골라 "〈폴더〉: Claude Code 작업 끝났어요" 말풍선으로 바꾸고, Claude 앱이 앞에 있으면 띄우지 않는다. 말풍선을 누르거나 "클로드 보여줘"라고 하면 `window.ts`가 Claude 창을 앞으로 가져온다(안 되면 작업표시줄 깜빡임). 테스트는 가짜 파일·포트 0만 쓰고 실제 `settings.json`은 건드리지 않는다.
