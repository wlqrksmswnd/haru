# 하루 구조: 안전

[목차](README.md)

**안전** (`app/src/main/safety/`, 3.5단계 1번, 계획 `plans/done/2026-12-06-haru-safety.md`): `policy.ts` `classifyCommand(file, args)`가 명령을 read / ask / block으로 나눈다. 셸(`powershell -Command`, `cmd /c`)이면 `;`·`&&`·`|` 등으로 나눈 각 명령의 **첫 낱말**로 판정해서 `-Format`이나 따옴표 안의 낱말은 읽기로 남는다. block은 포맷·디스크·종료·재시작·`bcdedit`과 **휴지통을 거치지 않는 지우기 전부**(`Remove-Item`·`del`·`rm`·`rd` 등), ask는 프로세스 종료(`taskkill` 포함)·파일 바꾸기·레지스트리·서비스. `index.ts`가 도구에 넘기는 `exec`·`spawner`를 `guard.ts`의 `guardExec`·`guardSpawner`로 감싸서 block은 실행하지 않고(code 126, "막힌 명령이라 실행하지 않았어요"), ask와 띄운 명령은 모두 `%APPDATA%\Haru\actions.jsonl`(`ActionLog`, 최근 2,000줄, 트레이 "실행 기록 열기")에 정확한 명령으로 남긴다. read(5초마다 도는 조회)는 기록하지 않고, 기록이 실패해도 명령은 실행된다. 새 기능이 "먼저 묻기"가 필요하면 `askOrRun(risk, config.safeMode, prompt, run)`으로 확인 카드를 만든다(안전 모드를 끄면 바로 실행). 3단계까지의 확인 카드는 이걸 거치지 않고 그대로다. 지우기는 `recycle.ts`(Electron `shell.trashItem`)로만.
